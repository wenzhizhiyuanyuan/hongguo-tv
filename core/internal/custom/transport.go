package custom

// transport.go — http.RoundTripper 包装：自动模式下 A/B 签名失败即切换重试。
//
// 行为：
//   - 非白名单请求逐字节透传（不读 body、不缓冲响应）；
//   - 白名单请求缓冲请求体（≤8MiB）与响应体（≤8MiB）用于判定响应是否有效；
//   - 自动模式：按该接口偏好先发一次；只要没拿到有效响应（200 空正文、非 200、
//     超时或连接错误）就换另一种签名重发一次；成功后记住生效签名方；
//   - 单次尝试 10s 超时，避免一次挂起拖死整个请求；两种签名都失败且 B 失败过时，
//     按 60s 限频刷新 mssdk 令牌后再给 B 一次机会；
//   - 按剧强制指定内置/外置时只发指定签名，失败不回退到另一种签名；
//   - panic 兜底：回退 next.RoundTrip，签名层不得成为新的崩溃源。

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
)

const (
	maxBufferedBody = 8 << 20
	attemptTimeout  = 10 * time.Second
)

type multiReadCloser struct {
	io.Reader
	io.Closer
}

type transport struct {
	next http.RoundTripper
}

type outcome struct {
	requested byte
	used      byte
	resp      *http.Response
	empty     bool
	status    int
	err       error
	ok        bool
}

func (t *transport) RoundTrip(req *http.Request) (*http.Response, error) {
	if req == nil || req.URL == nil {
		return t.next.RoundTrip(req)
	}
	if !whitelistedHostPath(req.URL.Hostname(), req.URL.Path) {
		return t.next.RoundTrip(req)
	}
	return t.roundTripWhitelisted(req)
}

func (t *transport) roundTripWhitelisted(req *http.Request) (resp *http.Response, err error) {
	fallbackReq := req
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[customsign] recovered panic=%T; passthrough", r)
			if resp != nil && resp.Body != nil {
				_ = resp.Body.Close()
			}
			resp, err = t.next.RoundTrip(fallbackReq)
		}
	}()

	body, hasBody, ok := bufferRequestBody(req)
	if !ok {
		return t.next.RoundTrip(req)
	}
	finalURL := req.URL.String()
	host := req.URL.Hostname()
	path := req.URL.Path
	// 按剧指定签名：只使用指定的 A 或 B，不参与自动偏好/试错/回退。
	if forced := requestOverride(req.Context(), req, body); forced != 0 {
		return t.roundTripForced(req, body, hasBody, finalURL, host, path, forced)
	}
	// 日志归并键增加接口维度，便于区分不同接口的尝试记录。
	key := path + "|" + trialKey(req, body)

	// allowNative：总开关与该接口开关都开启时才允许尝试外置签名 B；
	// 关闭时固定走内置 A，且不改动全局 prefer，避免影响其它接口。
	allowNative := state.pathEnabled(path)
	prefer := state.preferCharFor(path)
	if !allowNative {
		prefer = 'A'
	} else if prefer == 'B' && !nativeUsable() {
		state.setPreferFor(path, 'A')
		prefer = 'A'
	}
	logger := attemptLogger{host: host, path: path, key: key, preferFrom: prefer}

	// signHeaders 准备本次请求的 headers：A 用原 headers；B 调 SignURL 后仅替换 6 个头。
	signHeaders := func(requested byte) (http.Header, byte, string) {
		if requested != 'B' {
			return nil, 'A', ""
		}
		if !nativeUsable() {
			return nil, 'A', ""
		}
		hdrs, resignErr := nativeResign(finalURL, body)
		if resignErr != nil {
			state.resignErr.Add(1)
			return nil, 'A', "resign_err"
		}
		out := req.Header.Clone()
		for _, name := range signedHeaderNames {
			if v := hdrs[name]; v != "" {
				out.Set(name, v)
			} else {
				out.Del(name)
			}
		}
		return out, 'B', ""
	}

	do := func(requested byte) outcome {
		start := time.Now()
		headers, used, errEvent := signHeaders(requested)
		clone := cloneRequest(req, body, hasBody)
		ctx, cancel := context.WithTimeout(clone.Context(), attemptTimeout)
		clone = clone.WithContext(ctx)
		if headers != nil {
			clone.Header = headers
		}
		res, roundErr := t.next.RoundTrip(clone)
		if roundErr != nil {
			cancel()
			logger.line(requested, false, 0, elapsedMS(start), "transport_err")
			return outcome{requested: requested, used: used, err: roundErr}
		}
		// 响应体先完整缓冲进内存，再取消超时上下文，保证上层后续读取不受影响。
		bodyEmpty := readAndRestoreResponse(res)
		cancel()
		empty := res.StatusCode == http.StatusOK && bodyEmpty
		ok := res.StatusCode == http.StatusOK && !bodyEmpty
		ev := errEvent
		if ev == "" {
			switch {
			case empty:
				if used == 'A' {
					ev = "empty_builtin"
				} else {
					ev = "empty_native"
				}
			case ok:
				ev = "ok"
			default:
				ev = fmt.Sprintf("http_%d", res.StatusCode)
			}
		}
		if empty {
			if used == 'A' {
				state.emptyBuiltin.Add(1)
			} else {
				state.emptyNative.Add(1)
			}
		}
		logger.line(requested, empty, res.StatusCode, elapsedMS(start), ev)
		return outcome{requested: requested, used: used, resp: res, empty: empty,
			status: res.StatusCode, err: roundErr, ok: ok}
	}

	closeResp := func(r *http.Response) {
		if r != nil && r.Body != nil {
			_ = r.Body.Close()
		}
	}
	// result 从尝试记录里挑出可交给上层的响应，关闭其余响应；全是传输错误时返回最后一次错误。
	result := func(attempts ...outcome) (*http.Response, error) {
		var err error
		var chosen *http.Response
		for _, o := range attempts {
			if o.err != nil {
				err = o.err
			}
			if chosen == nil && o.resp != nil {
				chosen = o.resp
			} else {
				closeResp(o.resp)
			}
		}
		if chosen != nil {
			return chosen, nil
		}
		return nil, err
	}
	remember := func(o outcome) {
		if allowNative {
			state.setPreferFor(path, o.used)
		}
	}

	// ---- 首轮：按当前偏好发送 ----
	first := do(prefer)
	if first.ok {
		remember(first)
		return first.resp, nil
	}

	// ---- 失败：自动模式切换另一种签名重试一次 ----
	var other byte = 'A'
	if prefer == 'A' {
		other = 'B'
	}
	if other == 'B' && (!allowNative || !nativeUsable()) {
		if !allowNative {
			return result(first)
		}
		state.setPreferFor(path, 'A')
		return result(first)
	}
	second := do(other)
	if second.ok {
		closeResp(first.resp)
		remember(second)
		return second.resp, nil
	}

	// 两种签名都失败：B 曾尝试过且允许刷新令牌时，再给 B 一次机会。
	if allowNative && nativeUsable() && (first.used == 'B' || second.used == 'B') && state.canRefresh(time.Now()) {
		now := time.Now()
		state.markRefresh(now)
		start := time.Now()
		if refreshErr := nativeRefresh(); refreshErr != nil {
			logger.line('B', true, statusOf(second.resp), elapsedMS(start), "refresh_err")
		} else {
			logger.line('B', true, statusOf(second.resp), elapsedMS(start), "refresh")
			retry := do('B')
			if retry.ok {
				closeResp(first.resp)
				closeResp(second.resp)
				remember(retry)
				return retry.resp, nil
			}
			state.setPreferFor(path, other)
			return result(retry, second, first)
		}
	}
	// 两侧都失败：下次换另一侧优先，避免连续卡在同一签名上。
	if allowNative {
		state.setPreferFor(path, other)
	}
	return result(second, first)
}

// roundTripForced 处理按剧指定签名：只发送指定签名（A 或 B），失败不回退到另一种签名。
// 指定外置遇到 200 空正文时，允许刷新同一外置令牌后重试一次，仍空则原样返回。
func (t *transport) roundTripForced(req *http.Request, body []byte, hasBody bool, finalURL, host, path string, mode byte) (*http.Response, error) {
	key := path + "|" + trialKey(req, body)
	logger := attemptLogger{host: host, path: path, key: key, preferFrom: mode, forced: true}

	send := func() (res *http.Response, empty bool, err error) {
		start := time.Now()
		var headers http.Header
		if mode == 'B' {
			if !nativeUsable() {
				logger.line('B', false, 0, elapsedMS(start), "native_unavailable")
				return nil, false, fmt.Errorf("外置签名不可用")
			}
			hdrs, resignErr := nativeResign(finalURL, body)
			if resignErr != nil {
				state.resignErr.Add(1)
				logger.line('B', false, 0, elapsedMS(start), "resign_err")
				return nil, false, fmt.Errorf("外置签名失败: %s", clipError(resignErr))
			}
			headers = req.Header.Clone()
			for _, name := range signedHeaderNames {
				if v := hdrs[name]; v != "" {
					headers.Set(name, v)
				} else {
					headers.Del(name)
				}
			}
		}
		clone := cloneRequest(req, body, hasBody)
		ctx, cancel := context.WithTimeout(clone.Context(), attemptTimeout)
		clone = clone.WithContext(ctx)
		if headers != nil {
			clone.Header = headers
		}
		res, roundErr := t.next.RoundTrip(clone)
		if roundErr != nil {
			cancel()
			logger.line(mode, false, 0, elapsedMS(start), "transport_err")
			return nil, false, roundErr
		}
		bodyEmpty := readAndRestoreResponse(res)
		cancel()
		empty = res.StatusCode == http.StatusOK && bodyEmpty
		ev := "ok"
		if empty {
			if mode == 'A' {
				ev = "empty_builtin"
				state.emptyBuiltin.Add(1)
			} else {
				ev = "empty_native"
				state.emptyNative.Add(1)
			}
		}
		logger.line(mode, empty, res.StatusCode, elapsedMS(start), ev)
		return res, empty, nil
	}

	res, empty, err := send()
	if err != nil {
		return nil, err
	}
	if mode == 'A' || !empty {
		return res, nil
	}
	// 指定外置空正文：刷新同一外置令牌后重试一次，不回退内置。
	now := time.Now()
	if !state.canRefresh(now) {
		logger.line('B', true, statusOf(res), 0, "refresh_skip")
		return res, nil
	}
	state.markRefresh(now)
	start := time.Now()
	if refreshErr := nativeRefresh(); refreshErr != nil {
		logger.line('B', true, statusOf(res), elapsedMS(start), "refresh_err")
		return res, nil
	}
	logger.line('B', true, statusOf(res), elapsedMS(start), "refresh")
	retry, _, retryErr := send()
	if retryErr != nil {
		if res != nil && res.Body != nil {
			_ = res.Body.Close()
		}
		return nil, retryErr
	}
	if res != nil && res.Body != nil {
		_ = res.Body.Close()
	}
	return retry, nil
}

// ---- 请求/响应缓冲 ----

func bufferRequestBody(req *http.Request) (body []byte, hasBody bool, ok bool) {
	if req.Body == nil || req.Body == http.NoBody {
		return nil, false, true
	}
	hasBody = true
	buf, err := io.ReadAll(io.LimitReader(req.Body, maxBufferedBody+1))
	if err != nil {
		req.Body = &multiReadCloser{Reader: io.MultiReader(bytes.NewReader(buf), req.Body), Closer: req.Body}
		return nil, true, false
	}
	if len(buf) > maxBufferedBody {
		req.Body = &multiReadCloser{Reader: io.MultiReader(bytes.NewReader(buf), req.Body), Closer: req.Body}
		return nil, true, false
	}
	_ = req.Body.Close()
	body = buf
	req.Body = io.NopCloser(bytes.NewReader(buf))
	req.ContentLength = int64(len(buf))
	return body, hasBody, true
}

func cloneRequest(req *http.Request, body []byte, hasBody bool) *http.Request {
	clone := req.Clone(req.Context())
	if !hasBody {
		clone.Body = nil
		clone.GetBody = nil
		return clone
	}
	if len(body) == 0 {
		clone.Body = http.NoBody
	} else {
		clone.Body = io.NopCloser(bytes.NewReader(body))
	}
	clone.ContentLength = int64(len(body))
	clone.GetBody = func() (io.ReadCloser, error) {
		return io.NopCloser(bytes.NewReader(body)), nil
	}
	return clone
}

// readAndRestoreResponse 读取白名单请求响应体（≤8MiB）并还原，返回是否「空正文」。
func readAndRestoreResponse(resp *http.Response) bool {
	if resp == nil || resp.Body == nil {
		return false
	}
	orig := resp.Body
	buf, err := io.ReadAll(io.LimitReader(orig, maxBufferedBody+1))
	if err != nil {
		resp.Body = &multiReadCloser{Reader: io.MultiReader(bytes.NewReader(buf), orig), Closer: orig}
		return false
	}
	if len(buf) > maxBufferedBody {
		resp.Body = &multiReadCloser{Reader: io.MultiReader(bytes.NewReader(buf), orig), Closer: orig}
		return false
	}
	_ = orig.Close()
	resp.Body = io.NopCloser(bytes.NewReader(buf))
	resp.ContentLength = int64(len(buf))
	return len(bytes.TrimSpace(buf)) == 0
}

// ---- 日志 ----

type attemptLogger struct {
	host       string
	path       string
	key        string
	preferFrom byte
	forced     bool
}

func elapsedMS(start time.Time) int64 {
	ms := time.Since(start).Milliseconds()
	if ms < 0 {
		return 0
	}
	return ms
}

func statusOf(resp *http.Response) int {
	if resp == nil {
		return 0
	}
	return resp.StatusCode
}

func (l attemptLogger) line(attempt byte, empty bool, status int, ms int64, ev string) {
	if attempt != 'B' {
		attempt = 'A'
	}
	to := state.preferCharFor(l.path)
	forced := ""
	if l.forced {
		forced = " forced=1"
		to = l.preferFrom
	}
	line := fmt.Sprintf("[customsign] host=%s path=%s attempt=%c empty=%t status=%d ms=%d token=%t prefer=%c->%c key=%s ev=%s%s",
		sanitizeLog(l.host, 80), sanitizeLog(l.path, 160), attempt, empty, status, ms,
		state.tokenPresent.Load(), l.preferFrom, to, sanitizeLog(l.key, 48), ev, forced)
	log.Print(line)
	state.pushRecent(line)
}

func sanitizeLog(v string, limit int) string {
	var b strings.Builder
	for _, r := range v {
		if r < 0x21 || r == 0x7f {
			b.WriteByte('_')
			continue
		}
		if r > 0x7e {
			b.WriteByte('_')
			continue
		}
		b.WriteRune(r)
		if b.Len() >= limit {
			break
		}
	}
	if b.Len() == 0 {
		return "-"
	}
	return b.String()
}

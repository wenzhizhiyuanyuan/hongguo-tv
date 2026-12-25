package custom

// transport.go — http.RoundTripper 包装：白名单请求按 A/B 偏好重签 + 200 空响应恢复链。
//
// 行为（实现说明 §3.3 / §9 L3）：
//   - 非白名单请求逐字节透传（不读 body、不缓冲响应）；
//   - 白名单请求缓冲请求体（≤8MiB）与响应体（≤8MiB）用于判定「200 空正文」；
//   - 默认偏好 A（内置 Go 签名，原 headers 原样发送）；A 空则切 B（SignURL 真签名）；
//   - B 空则按 60s 限频刷新 mssdk 令牌后重签重发一次；仍空且本次未试过 A 则回退 A 一次；
//   - 每次外层请求最多 1 次 B 尝试 + 1 次刷新 + 1 次 A 回退，额外预算 4s；
//   - 偏好只在成功后写入本轮成功签名方，失败路径按最后一次失败的对侧翻转；
//   - panic 兜底：回退 next.RoundTrip，签名层不得成为新的崩溃源。

import (
	"bytes"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
)

const maxBufferedBody = 8 << 20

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
	// trial key 增加接口维度：不同接口的试错记录与预算互不影响。
	key := path + "|" + trialKey(req, body)
	trial := state.trial(key)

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

	do := func(requested byte) (outcome, error) {
		start := time.Now()
		headers, used, errEvent := signHeaders(requested)
		clone := cloneRequest(req, body, hasBody)
		if headers != nil {
			clone.Header = headers
		}
		res, roundErr := t.next.RoundTrip(clone)
		if roundErr != nil {
			logger.line(requested, false, 0, elapsedMS(start), "transport_err")
			return outcome{requested: requested, used: used}, roundErr
		}
		bodyEmpty := readAndRestoreResponse(res)
		empty := res.StatusCode == http.StatusOK && bodyEmpty
		ev := errEvent
		if ev == "" {
			if empty {
				if used == 'A' {
					ev = "empty_builtin"
				} else {
					ev = "empty_native"
				}
			} else {
				ev = "ok"
			}
		}
		if empty {
			trial.markTried(used)
			if requested == 'B' {
				trial.markTried('B')
			}
			if used == 'A' {
				state.emptyBuiltin.Add(1)
			} else {
				state.emptyNative.Add(1)
			}
		} else if errEvent != "" {
			trial.markTried(requested)
		}
		logger.line(requested, empty, res.StatusCode, elapsedMS(start), ev)
		return outcome{requested: requested, used: used, resp: res, empty: empty, status: res.StatusCode}, nil
	}

	var lastResp *http.Response
	lastFailed := byte(0)

	closeResp := func(r *http.Response) {
		if r != nil && r.Body != nil {
			_ = r.Body.Close()
		}
	}
	takeLast := func() *http.Response {
		r := lastResp
		lastResp = nil
		return r
	}
	finish := func() *http.Response {
		if lastFailed == 'A' {
			state.setPreferFor(path, 'B')
		} else if lastFailed == 'B' {
			state.setPreferFor(path, 'A')
		}
		return takeLast()
	}

	// ---- 首轮：按当前偏好发送 ----
	first, firstErr := do(prefer)
	if firstErr != nil {
		if first.resp != nil {
			closeResp(first.resp)
		}
		return nil, firstErr
	}
	lastResp = first.resp
	lastFailed = prefer
	if !first.empty {
		if allowNative {
			state.setPreferFor(path, first.used)
		}
		r := takeLast()
		return r, nil
	}

	refreshed := false

	// handleBEmpty 处理「B 签名请求得到 200 空正文」：
	// 刷新令牌（60s 限频、共用 4s 预算）→ 重签重发 B 一次 → 仍空且 A 未试则回退 A 一次。
	handleBEmpty := func() (*http.Response, error) {
		lastFailed = 'B'
		now := time.Now()
		if !refreshed && state.canRefresh(now) {
			if trial.budgetExceeded() {
				logger.line('B', true, statusOf(lastResp), 0, "budget")
			} else {
				refreshed = true
				state.markRefresh(now)
				start := time.Now()
				refreshErr := nativeRefresh()
				elapsed := time.Since(start)
				trial.addSpent(elapsed)
				if refreshErr != nil {
					logger.line('B', true, statusOf(lastResp), elapsedMS(start), "refresh_err")
				} else {
					logger.line('B', true, statusOf(lastResp), elapsedMS(start), "refresh")
					if trial.budgetExceeded() {
						logger.line('B', true, statusOf(lastResp), 0, "budget")
					} else {
						state.setPreferFor(path, 'B')
						startRetry := time.Now()
						retry, retryErr := do('B')
						trial.addSpent(time.Since(startRetry))
						if retryErr != nil {
							closeResp(lastResp)
							lastResp = nil
							if retry.resp != nil {
								closeResp(retry.resp)
							}
							return nil, retryErr
						}
						closeResp(lastResp)
						lastResp = retry.resp
						lastFailed = 'B'
						if !retry.empty {
							state.setPreferFor(path, retry.used)
							r := takeLast()
							return r, nil
						}
						if retry.used != 'B' {
							// 重签失败退化到 A 且仍空：A 已试过。
							return finish(), nil
						}
					}
				}
			}
		}

		// 仍空：本次未试过 A 则回退 A 一次。
		if !trial.alreadyTried('A') {
			if trial.budgetExceeded() {
				logger.line('A', true, statusOf(lastResp), 0, "budget")
			} else {
				state.setPreferFor(path, 'A')
				start := time.Now()
				fallback, fallbackErr := do('A')
				trial.addSpent(time.Since(start))
				if fallbackErr != nil {
					closeResp(lastResp)
					lastResp = nil
					if fallback.resp != nil {
						closeResp(fallback.resp)
					}
					return nil, fallbackErr
				}
				closeResp(lastResp)
				lastResp = fallback.resp
				lastFailed = 'A'
				if !fallback.empty {
					state.setPreferFor(path, 'A')
					r := takeLast()
					return r, nil
				}
			}
		}
		return finish(), nil
	}

	if prefer == 'A' {
		// 该接口未启用外置签名：只用内置 A，不尝试 B，也不改 prefer。
		if !allowNative {
			return takeLast(), nil
		}
		// A 空：native 可用且本集未试过 B → 切 B 重发一次。
		if nativeUsable() && !trial.alreadyTried('B') {
			if trial.budgetExceeded() {
				logger.line('B', true, statusOf(lastResp), 0, "budget")
				return takeLast(), nil
			}
			state.setPreferFor(path, 'B')
			start := time.Now()
			bout, bErr := do('B')
			trial.addSpent(time.Since(start))
			if bErr != nil {
				closeResp(lastResp)
				lastResp = nil
				if bout.resp != nil {
					closeResp(bout.resp)
				}
				return nil, bErr
			}
			closeResp(lastResp)
			lastResp = bout.resp
			lastFailed = 'B'
			if !bout.empty {
				state.setPreferFor(path, bout.used)
				r := takeLast()
				return r, nil
			}
			if bout.used != 'B' {
				// 重签失败已按 A 发送且仍空；A 本轮已试过。
				return finish(), nil
			}
			return handleBEmpty()
		}
		if nativeUsable() && trial.alreadyTried('B') {
			// 本集此前已试过 A、B；按失败路径翻转偏好。
			return finish(), nil
		}
		// B 不可用/未启用：不回退也不翻转，保持 A。
		return takeLast(), nil
	}

	// prefer == 'B'
	if first.used != 'B' {
		// 首轮 B 重签失败退化到 A 且仍空；B 已试、A 也已试。
		return finish(), nil
	}
	return handleBEmpty()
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
		if headers != nil {
			clone.Header = headers
		}
		res, roundErr := t.next.RoundTrip(clone)
		if roundErr != nil {
			logger.line(mode, false, 0, elapsedMS(start), "transport_err")
			return nil, false, roundErr
		}
		bodyEmpty := readAndRestoreResponse(res)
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

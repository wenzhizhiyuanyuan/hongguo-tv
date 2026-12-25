package custom

// series_override.go — 按剧（series_id）+ 用途（detail / playback）的进程内签名覆盖。
//
// 约定：
//   - 覆盖只保存在当前进程内存中，按 series_id 与 scope 隔离，重启后回落全局默认；
//   - mode = auto：跟随全局设置与自动回退链；builtin：强制内置 A；external：强制外置 B；
//   - 指定 A/B 只使用指定签名，失败不回退到另一种签名（外置可刷新同一令牌后重试一次）；
//   - 详情与播放两处覆盖互相独立。

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
)

const (
	ScopeDetail   = "detail"
	ScopePlayback = "playback"

	ModeAuto     = "auto"
	ModeBuiltin  = "builtin"
	ModeExternal = "external"

	seriesScopeQueryParam = "signer_scope"
)

var seriesOverrideModes = []string{ModeAuto, ModeBuiltin, ModeExternal}

type seriesOverrideKey struct {
	seriesID string
	scope    string
}

var seriesOverrides = struct {
	sync.RWMutex
	entries map[seriesOverrideKey]string
}{entries: map[seriesOverrideKey]string{}}

func validSeriesID(id string) bool {
	if id == "" || len(id) > 32 {
		return false
	}
	for i := 0; i < len(id); i++ {
		if id[i] < '0' || id[i] > '9' {
			return false
		}
	}
	return true
}

func validSeriesScope(scope string) bool {
	return scope == ScopeDetail || scope == ScopePlayback
}

func validSeriesMode(mode string) bool {
	return mode == ModeAuto || mode == ModeBuiltin || mode == ModeExternal
}

// SetSeriesOverride 保存或清除（mode=auto）某部剧某用途的指定签名。
func SetSeriesOverride(seriesID, scope, mode string) error {
	seriesID = strings.TrimSpace(seriesID)
	scope = strings.TrimSpace(scope)
	mode = strings.TrimSpace(mode)
	if !validSeriesID(seriesID) {
		return errors.New("series_id 无效")
	}
	if !validSeriesScope(scope) {
		return errors.New("scope 无效")
	}
	if !validSeriesMode(mode) {
		return errors.New("mode 无效")
	}
	seriesOverrides.Lock()
	defer seriesOverrides.Unlock()
	key := seriesOverrideKey{seriesID: seriesID, scope: scope}
	if mode == ModeAuto {
		delete(seriesOverrides.entries, key)
	} else {
		seriesOverrides.entries[key] = mode
	}
	return nil
}

// SeriesOverrideFor 返回指定剧/用途的签名模式，未设置时为 auto。
func SeriesOverrideFor(seriesID, scope string) string {
	seriesOverrides.RLock()
	mode := seriesOverrides.entries[seriesOverrideKey{seriesID: seriesID, scope: scope}]
	seriesOverrides.RUnlock()
	if mode == "" {
		return ModeAuto
	}
	return mode
}

// SeriesOverrideTag 返回用于缓存隔离的覆盖标签；auto 返回空串以保持默认缓存键不变。
func SeriesOverrideTag(seriesID, scope string) string {
	mode := SeriesOverrideFor(seriesID, scope)
	if mode == ModeAuto {
		return ""
	}
	return mode
}

func seriesOverridesSnapshot() map[string]map[string]string {
	seriesOverrides.RLock()
	defer seriesOverrides.RUnlock()
	out := map[string]map[string]string{}
	for key, mode := range seriesOverrides.entries {
		row, ok := out[key.seriesID]
		if !ok {
			row = map[string]string{ScopeDetail: ModeAuto, ScopePlayback: ModeAuto}
			out[key.seriesID] = row
		}
		row[key.scope] = mode
	}
	return out
}

// ---- 请求上下文携带的剧/用途 ----

type seriesScopeCtxKey struct{}

type seriesScopeValue struct {
	seriesID string
	scope    string
}

// WithSeriesScope 把（series_id, scope）写入请求上下文，供签名 transport 读取。
func WithSeriesScope(ctx context.Context, seriesID, scope string) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	if !validSeriesID(seriesID) || !validSeriesScope(scope) {
		return ctx
	}
	return context.WithValue(ctx, seriesScopeCtxKey{}, seriesScopeValue{seriesID: seriesID, scope: scope})
}

func seriesScopeFromContext(ctx context.Context) (seriesID, scope string, ok bool) {
	if ctx == nil {
		return "", "", false
	}
	value, ok := ctx.Value(seriesScopeCtxKey{}).(seriesScopeValue)
	if !ok || value.seriesID == "" || !validSeriesScope(value.scope) {
		return "", "", false
	}
	return value.seriesID, value.scope, true
}

// ---- 本地 API 路由 → 用途映射与中间件 ----

func scopeForLocalPath(path string) (string, bool) {
	switch path {
	case "/api/v1/series/detail", "/api/v1/SeriesDetail":
		return ScopeDetail, true
	case "/api/v1/play/info", "/api/v1/PlayInfo",
		"/api/v1/player/stats", "/api/v1/player/action",
		"/minireel-proxy/resolve":
		return ScopePlayback, true
	}
	return "", false
}

// ScopeMiddleware 为本地 API 请求识别当前剧与用途，并挂到请求上下文。
// 剧详情相关接口走 detail 作用域，播放相关接口走 playback 作用域；
// 可用查询参数 signer_scope=detail|playback 强制指定。
func ScopeMiddleware(next http.Handler) http.Handler {
	if next == nil {
		return http.NotFoundHandler()
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r == nil || r.URL == nil || r.Method == http.MethodOptions {
			next.ServeHTTP(w, r)
			return
		}
		scope, ok := scopeForLocalPath(r.URL.Path)
		if explicit := strings.TrimSpace(r.URL.Query().Get(seriesScopeQueryParam)); explicit != "" {
			if explicit == ScopeDetail || explicit == ScopePlayback {
				scope, ok = explicit, true
			}
		}
		if !ok {
			next.ServeHTTP(w, r)
			return
		}
		seriesID := strings.TrimSpace(r.URL.Query().Get("series_id"))
		if seriesID == "" && r.Body != nil && r.Body != http.NoBody &&
			(r.Method == http.MethodPost || r.Method == http.MethodPut || r.Method == http.MethodPatch) {
			seriesID = peekJSONSeriesID(r)
		}
		if validSeriesID(seriesID) {
			r = r.WithContext(WithSeriesScope(r.Context(), seriesID, scope))
		}
		next.ServeHTTP(w, r)
	})
}

// peekJSONSeriesID 读取请求体前 64KB 尝试提取 series_id，并原样还原请求体。
func peekJSONSeriesID(r *http.Request) string {
	const limit = 64 << 10
	original := r.Body
	if original == nil {
		return ""
	}
	buf, err := io.ReadAll(io.LimitReader(original, limit))
	if err != nil && len(buf) == 0 {
		_ = original.Close()
		r.Body = io.NopCloser(bytes.NewReader(nil))
		return ""
	}
	r.Body = &multiReadCloser{Reader: io.MultiReader(bytes.NewReader(buf), original), Closer: original}
	if !json.Valid(bytes.TrimSpace(buf)) {
		return ""
	}
	var doc map[string]json.RawMessage
	if json.Unmarshal(buf, &doc) != nil {
		return ""
	}
	raw, ok := doc["series_id"]
	if !ok {
		return ""
	}
	return jsonValueString(raw, 0)
}

// requestOverride 判断该上游请求是否被当前剧的覆盖强制为 A 或 B。
// 若请求自身携带 series_id 且与上下文中的剧不一致，则不施加覆盖。
func requestOverride(ctx context.Context, req *http.Request, body []byte) byte {
	seriesID, scope, ok := seriesScopeFromContext(ctx)
	if !ok {
		return 0
	}
	if upstream := upstreamRequestSeriesID(req, body); upstream != "" && upstream != seriesID {
		return 0
	}
	switch SeriesOverrideFor(seriesID, scope) {
	case ModeBuiltin:
		return 'A'
	case ModeExternal:
		return 'B'
	}
	return 0
}

func upstreamRequestSeriesID(req *http.Request, body []byte) string {
	if req != nil && req.URL != nil {
		if value := strings.TrimSpace(req.URL.Query().Get("series_id")); value != "" {
			return value
		}
	}
	if len(body) == 0 || len(body) > keyBodyLimit {
		return ""
	}
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return ""
	}
	var doc map[string]json.RawMessage
	if json.Unmarshal(trimmed, &doc) != nil {
		return ""
	}
	raw, ok := doc["series_id"]
	if !ok {
		return ""
	}
	return jsonValueString(raw, 0)
}

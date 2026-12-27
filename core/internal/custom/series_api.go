package custom

// series_api.go — 按剧指定签名接口 /api/v1/signer/series（进程内，不持久化）。
//
//	GET  ?series_id=<id> : 返回该剧 detail / playback 两处当前模式（默认 auto）
//	                       以及 playback 实际生效的签名方式 effective_playback（builtin / external）
//	POST {series_id, scope:"detail"|"playback", mode:"auto"|"builtin"|"external"}
//
// 与全局设置接口 /api/v1/debug/signer 相互独立：这里只影响指定剧的指定用途。

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
)

type seriesSignerResponse struct {
	OK                bool     `json:"ok"`
	SeriesID          string   `json:"series_id,omitempty"`
	Scope             string   `json:"scope,omitempty"`
	Mode              string   `json:"mode,omitempty"`
	Detail            string   `json:"detail"`
	Playback          string   `json:"playback"`
	EffectivePlayback string   `json:"effective_playback,omitempty"`
	Modes             []string `json:"modes"`
	Error             string   `json:"error,omitempty"`
}

type seriesSignerRequest struct {
	SeriesID string `json:"series_id"`
	Scope    string `json:"scope"`
	Mode     string `json:"mode"`
}

func newSeriesSignerResponse(seriesID string) seriesSignerResponse {
	return seriesSignerResponse{
		OK:                true,
		SeriesID:          seriesID,
		Detail:            SeriesOverrideFor(seriesID, ScopeDetail),
		Playback:          SeriesOverrideFor(seriesID, ScopePlayback),
		EffectivePlayback: effectivePlaybackFor(seriesID),
		Modes:             append([]string(nil), seriesOverrideModes...),
	}
}

// effectivePlaybackFor 返回该剧 playback 作用域当前实际生效的签名方式（builtin / external）。
// 判定与 transport.roundTripWhitelisted 一致：按剧强制优先，否则看播放核心接口的
// 全局开关、native 可用性与当前偏好；auto 只是策略，这里只输出真正生效的一方。
func effectivePlaybackFor(seriesID string) string {
	switch SeriesOverrideFor(seriesID, ScopePlayback) {
	case ModeBuiltin:
		return ModeBuiltin
	case ModeExternal:
		return ModeExternal
	}
	const playbackPath = "/novel/player/video_detail/v1/"
	if state.pathEnabled(playbackPath) && nativeUsable() && state.preferCharFor(playbackPath) == 'B' {
		return ModeExternal
	}
	return ModeBuiltin
}

// RegisterSeriesSigner 注册按剧签名覆盖接口。
func RegisterSeriesSigner(mux *http.ServeMux) {
	if mux == nil {
		return
	}
	mux.HandleFunc("/api/v1/signer/series", handleSeriesSigner)
}

func handleSeriesSigner(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	switch r.Method {
	case http.MethodGet:
		seriesID := strings.TrimSpace(r.URL.Query().Get("series_id"))
		if !validSeriesID(seriesID) {
			writeSeriesSignerError(w, http.StatusBadRequest, "series_id 无效")
			return
		}
		writeSeriesSignerJSON(w, http.StatusOK, newSeriesSignerResponse(seriesID))
	case http.MethodPost:
		var req seriesSignerRequest
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048))
		if err := dec.Decode(&req); err != nil {
			if err != io.EOF {
				writeSeriesSignerError(w, http.StatusBadRequest, "invalid json")
				return
			}
			writeSeriesSignerError(w, http.StatusBadRequest, "empty request")
			return
		}
		seriesID := strings.TrimSpace(req.SeriesID)
		scope := strings.TrimSpace(req.Scope)
		mode := strings.TrimSpace(req.Mode)
		if err := SetSeriesOverride(seriesID, scope, mode); err != nil {
			writeSeriesSignerError(w, http.StatusBadRequest, err.Error())
			return
		}
		resp := newSeriesSignerResponse(seriesID)
		resp.Scope = scope
		resp.Mode = mode
		writeSeriesSignerJSON(w, http.StatusOK, resp)
	default:
		w.Header().Set("Allow", "GET, POST")
		writeSeriesSignerError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func writeSeriesSignerError(w http.ResponseWriter, status int, message string) {
	writeSeriesSignerJSON(w, status, seriesSignerResponse{OK: false, Error: message})
}

func writeSeriesSignerJSON(w http.ResponseWriter, status int, payload seriesSignerResponse) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

package custom

// debug.go — 签名诊断与开关接口 /api/v1/debug/signer（无 token / 签名值 / 指纹）。
//
//	GET  : 返回当前模式、计数、最近日志与外置签名总开关（白名单接口统一跟随）。
//	POST : 修改外置签名总开关，JSON 形如 {"nativeEnabled": true}
//	       开关持久化到 <core data-dir>/custom-signer.json。

import (
	"encoding/json"
	"io"
	"net/http"
)

type debugSignerResponse struct {
	OK                 bool                         `json:"ok"`
	Enabled            bool                         `json:"enabled"`
	NativeEnabled      bool                         `json:"nativeEnabled"`
	Prefer             string                       `json:"prefer"`
	Prefers            map[string]string            `json:"prefers"`
	SeriesOverrides    map[string]map[string]string `json:"seriesOverrides"`
	NativeReady        bool                         `json:"nativeReady"`
	TokenPresent       bool                         `json:"tokenPresent"`
	LastSessionRefresh string                       `json:"lastSessionRefreshAt"`
	EmptyBuiltin       int64                        `json:"emptyBuiltin"`
	EmptyNative        int64                        `json:"emptyNative"`
	ResignErrors       int64                        `json:"resignErrors"`
	Version            string                       `json:"version"`
	Recent             []string                     `json:"recent"`
}

type debugConfigRequest struct {
	NativeEnabled *bool `json:"nativeEnabled"`
}

func buildDebugResponse() debugSignerResponse {
	cfg := state.configSnapshot()
	prefers := state.prefersSnapshot()
	prefer := summarizePrefer(prefers)
	if !cfg.NativeEnabled {
		prefer = "A"
		for path := range prefers {
			prefers[path] = "A"
		}
	}
	recent := state.recentLogs()
	if recent == nil {
		recent = []string{}
	}
	return debugSignerResponse{
		OK:                 true,
		Enabled:            state.enabled.Load(),
		NativeEnabled:      cfg.NativeEnabled,
		Prefer:             prefer,
		Prefers:            prefers,
		SeriesOverrides:    seriesOverridesSnapshot(),
		NativeReady:        state.nativeReady.Load(),
		TokenPresent:       state.tokenPresent.Load(),
		LastSessionRefresh: state.refreshAt(),
		EmptyBuiltin:       state.emptyBuiltin.Load(),
		EmptyNative:        state.emptyNative.Load(),
		ResignErrors:       state.resignErr.Load(),
		Version:            signerVersion,
		Recent:             recent,
	}
}

func summarizePrefer(prefers map[string]string) string {
	hasB, hasA := false, false
	for _, value := range prefers {
		if value == "B" {
			hasB = true
		} else {
			hasA = true
		}
	}
	switch {
	case hasB && hasA:
		return "mixed"
	case hasB:
		return "B"
	default:
		return "A"
	}
}

func handleDebugSigner(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeDebugJSON(w, http.StatusOK, buildDebugResponse())
	case http.MethodPost:
		var req debugConfigRequest
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		if err := dec.Decode(&req); err != nil {
			if err != io.EOF {
				http.Error(w, "invalid json", http.StatusBadRequest)
				return
			}
		}
		if req.NativeEnabled == nil {
			http.Error(w, "empty config", http.StatusBadRequest)
			return
		}
		if _, err := state.updateSignerConfig(req.NativeEnabled); err != nil {
			http.Error(w, clipError(err), http.StatusInternalServerError)
			return
		}
		if state.nativeEnabled() {
			go warmNative()
		}
		writeDebugJSON(w, http.StatusOK, buildDebugResponse())
	default:
		w.Header().Set("Allow", "GET, POST")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func writeDebugJSON(w http.ResponseWriter, status int, payload debugSignerResponse) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

package custom

// debug.go — 只读诊断接口 GET /api/v1/debug/signer（无 token / 签名值 / 指纹）。

import (
	"encoding/json"
	"net/http"
)

type debugSignerResponse struct {
	OK                 bool     `json:"ok"`
	Enabled            bool     `json:"enabled"`
	Prefer             string   `json:"prefer"`
	NativeReady        bool     `json:"nativeReady"`
	TokenPresent       bool     `json:"tokenPresent"`
	LastSessionRefresh string   `json:"lastSessionRefreshAt"`
	EmptyBuiltin       int64    `json:"emptyBuiltin"`
	EmptyNative        int64    `json:"emptyNative"`
	ResignErrors       int64    `json:"resignErrors"`
	Version            string   `json:"version"`
	Recent             []string `json:"recent"`
}

func handleDebugSigner(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	recent := state.recentLogs()
	if recent == nil {
		recent = []string{}
	}
	payload := debugSignerResponse{
		OK:                 true,
		Enabled:            state.enabled.Load(),
		Prefer:             string(state.preferChar()),
		NativeReady:        state.nativeReady.Load(),
		TokenPresent:       state.tokenPresent.Load(),
		LastSessionRefresh: state.refreshAt(),
		EmptyBuiltin:       state.emptyBuiltin.Load(),
		EmptyNative:        state.emptyNative.Load(),
		ResignErrors:       state.resignErr.Load(),
		Version:            signerVersion,
		Recent:             recent,
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(payload)
}

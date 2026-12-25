package custom

// debug.go — 签名诊断与开关接口 /api/v1/debug/signer（无 token / 签名值 / 指纹）。
//
//	GET  : 返回当前模式、计数、最近日志与外置签名开关（全局 + 按接口）。
//	POST : 修改外置签名开关，JSON 形如
//	       {"nativeEnabled": true, "interfaces": {"/novel/player/video_detail/v1/": false}}
//	       未出现的字段保持不变；开关持久化到 <core data-dir>/custom-signer.json。

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
)

type debugInterface struct {
	Path    string `json:"path"`
	Enabled bool   `json:"enabled"`
}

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
	Interfaces         []debugInterface             `json:"interfaces"`
	Recent             []string                     `json:"recent"`
}

type debugConfigRequest struct {
	NativeEnabled *bool           `json:"nativeEnabled"`
	Interfaces    map[string]bool `json:"interfaces"`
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
	interfaces := make([]debugInterface, 0, len(whitelistEntries))
	for _, entry := range whitelistEntries {
		interfaces = append(interfaces, debugInterface{Path: entry.Path, Enabled: cfg.Interfaces[entry.Path]})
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
		Interfaces:         interfaces,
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
		if req.NativeEnabled == nil && len(req.Interfaces) == 0 {
			http.Error(w, "empty config", http.StatusBadRequest)
			return
		}
		if _, err := state.updateSignerConfig(req.NativeEnabled, req.Interfaces); err != nil {
			status := http.StatusInternalServerError
			if strings.Contains(err.Error(), "unknown interface") {
				status = http.StatusBadRequest
			}
			http.Error(w, clipError(err), status)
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

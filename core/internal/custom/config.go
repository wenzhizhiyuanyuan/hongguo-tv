package custom

// config.go — 安装点与开关。
//
// Configure 在 core main 的 flag.Parse() 之后调用：
//   - HONGGUO_CUSTOM_SIGNER=0：完全不安装包装，行为与改前一致；
//   - HONGGUO_V5_NATIVE=0：不初始化 native 签名器，只保留内置签名与日志；
//   - 其它情况：把 http.DefaultTransport 包一层，按白名单做 A/B 签名与重签。
//
// Configure 可重复调用；安装动作由 sync.Once 保护。

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// SignerVersion 与 build-core.sh 写入 hongguo-core.json 的 patch 标识一致。
const SignerVersion = signerVersion

var (
	installOnce sync.Once
	state       = newRuntimeState()
)

// Configure 记录核心数据目录、安装 transport 包装并启动 native 签名器后台预热。
// 预热只做设备注册与 mssdk 令牌交换，不请求任何业务接口，也不阻塞启动。
func Configure(dataDir string) {
	state.setDataDir(dataDir)
	state.ensureConfigLoaded()
	installOnce.Do(func() {
		if os.Getenv("HONGGUO_CUSTOM_SIGNER") == "0" {
			state.enabled.Store(false)
			log.Printf("[customsign] disabled by HONGGUO_CUSTOM_SIGNER=0")
			return
		}
		base := http.DefaultTransport
		if base == nil {
			base = &http.Transport{Proxy: http.ProxyFromEnvironment}
		}
		if _, installed := base.(*transport); !installed {
			http.DefaultTransport = &transport{next: base}
		}
		state.enabled.Store(true)
		if state.nativeEnabled() {
			go warmNative()
		} else {
			log.Printf("[customsign] native signer disabled by config")
		}
	})
}

// warmNative 后台初始化 native 签名器并记录结果（不阻塞请求）。
func warmNative() {
	dir := nativeDataDir()
	if dir == "" {
		log.Printf("[customsign] data dir empty; native signer unavailable")
		return
	}
	if err := ensureNative(dir); err != nil {
		log.Printf("[customsign] native signer unavailable: %s", clipError(err))
		return
	}
	log.Printf("[customsign] native signer ready token=%t", state.tokenPresent.Load())
}

// RegisterDebug 注册只读诊断接口 GET /api/v1/debug/signer（无敏感字段）。
func RegisterDebug(mux *http.ServeMux) {
	if mux == nil {
		return
	}
	mux.HandleFunc("/api/v1/debug/signer", handleDebugSigner)
}

func configuredDataDir() string {
	state.configMu.RLock()
	defer state.configMu.RUnlock()
	return state.dataDir
}

// nativeDataDir 是 native 签名器状态目录：<core -data-dir>/hongguo-v5/
// （设备档案与 mssdk 会话令牌存于此，避免与 core 自身配置混放）。
func nativeDataDir() string {
	dir := configuredDataDir()
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, "hongguo-v5")
}

func (s *runtimeState) setDataDir(dir string) {
	dir = strings.TrimSpace(dir)
	s.configMu.Lock()
	if s.dataDir == "" {
		s.dataDir = dir
	}
	s.configMu.Unlock()
}

// ---- 外置签名开关（全局 + 按接口），持久化到 <core data-dir>/custom-signer.json ----

const signerConfigFile = "custom-signer.json"

// signerConfig 是调试设置页可改的配置：总开关与各上游接口是否允许使用外置签名。
type signerConfig struct {
	NativeEnabled bool            `json:"nativeEnabled"`
	Interfaces    map[string]bool `json:"interfaces"`
}

func defaultSignerConfig() signerConfig {
	cfg := signerConfig{NativeEnabled: true, Interfaces: map[string]bool{}}
	for _, entry := range whitelistEntries {
		cfg.Interfaces[entry.Path] = entry.DefaultNative
	}
	return cfg
}

func copySignerConfig(cfg signerConfig) signerConfig {
	out := signerConfig{NativeEnabled: cfg.NativeEnabled, Interfaces: make(map[string]bool, len(cfg.Interfaces))}
	for path, enabled := range cfg.Interfaces {
		out.Interfaces[path] = enabled
	}
	return out
}

// ensureConfigLoaded 只加载一次配置；缺失或损坏时回落默认值。
func (s *runtimeState) ensureConfigLoaded() {
	s.cfgMu.Lock()
	defer s.cfgMu.Unlock()
	if s.cfgLoaded {
		return
	}
	s.cfgLoaded = true
	cfg := defaultSignerConfig()
	if dir := configuredDataDir(); dir != "" {
		data, err := os.ReadFile(filepath.Join(dir, signerConfigFile))
		if err == nil {
			var stored struct {
				NativeEnabled *bool           `json:"nativeEnabled"`
				Interfaces    map[string]bool `json:"interfaces"`
			}
			if json.Unmarshal(data, &stored) == nil {
				if stored.NativeEnabled != nil {
					cfg.NativeEnabled = *stored.NativeEnabled
				}
				for path, enabled := range stored.Interfaces {
					if knownWhitelistPath(path) {
						cfg.Interfaces[path] = enabled
					}
				}
			}
		} else if !os.IsNotExist(err) {
			log.Printf("[customsign] config read failed: %s", clipError(err))
		}
	}
	s.cfg = cfg
}

func (s *runtimeState) nativeEnabled() bool {
	s.ensureConfigLoaded()
	s.cfgMu.RLock()
	defer s.cfgMu.RUnlock()
	return s.cfg.NativeEnabled
}

// pathEnabled 报告该上游接口是否允许使用外置签名（总开关开启且接口开关开启）。
func (s *runtimeState) pathEnabled(path string) bool {
	if !knownWhitelistPath(path) {
		return false
	}
	s.ensureConfigLoaded()
	s.cfgMu.RLock()
	defer s.cfgMu.RUnlock()
	if !s.cfg.NativeEnabled {
		return false
	}
	return s.cfg.Interfaces[path]
}

func (s *runtimeState) configSnapshot() signerConfig {
	s.ensureConfigLoaded()
	s.cfgMu.RLock()
	defer s.cfgMu.RUnlock()
	return copySignerConfig(s.cfg)
}

func (s *runtimeState) updateSignerConfig(nativeEnabled *bool, interfaces map[string]bool) (signerConfig, error) {
	for path := range interfaces {
		if !knownWhitelistPath(path) {
			return signerConfig{}, fmt.Errorf("unknown interface path: %s", path)
		}
	}
	s.ensureConfigLoaded()
	s.cfgMu.Lock()
	defer s.cfgMu.Unlock()
	next := copySignerConfig(s.cfg)
	if nativeEnabled != nil {
		next.NativeEnabled = *nativeEnabled
	}
	for path, enabled := range interfaces {
		next.Interfaces[path] = enabled
	}
	if dir := configuredDataDir(); dir != "" {
		if err := persistSignerConfig(dir, next); err != nil {
			return signerConfig{}, fmt.Errorf("persist config: %w", err)
		}
	}
	s.cfg = next
	return copySignerConfig(next), nil
}

func persistSignerConfig(dir string, cfg signerConfig) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	tmp := filepath.Join(dir, signerConfigFile+".tmp")
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, signerConfigFile))
}

// clipError 去掉错误文本里的控制字符并限长，避免日志被污染。
func clipError(err error) string {
	if err == nil {
		return ""
	}
	text := strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return ' '
		}
		return r
	}, err.Error())
	if len(text) > 200 {
		text = text[:200]
	}
	return text
}

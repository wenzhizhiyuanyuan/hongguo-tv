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
		dir := nativeDataDir()
		if dir == "" {
			log.Printf("[customsign] data dir empty; native signer unavailable")
		}
		go func() {
			if err := ensureNative(dir); err != nil {
				log.Printf("[customsign] native signer unavailable: %s", clipError(err))
				return
			}
			log.Printf("[customsign] native signer ready token=%t", state.tokenPresent.Load())
		}()
	})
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

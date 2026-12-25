package main

// custom_sign.go — 接入进程内签名模块（customsign）。
// 所有挂钩都收在这个新文件里，main.go 只保留两行接入，便于上游同步时最小化冲突。

import (
	"net/http"

	custom "github.com/aston314/hongguo-tv/core/internal/custom"
)

// customConfigure 在解析完 flag 后立即安装 transport 包装并启动 native 预热。
// 必须早于任何 HTTP client 的构造，保证请求走包装后的 http.DefaultTransport。
func customConfigure(dataDir string) {
	custom.Configure(dataDir)
}

// customNewServeMux 创建主 mux 并注册只读诊断接口。
func customNewServeMux() *http.ServeMux {
	mux := http.NewServeMux()
	custom.RegisterDebug(mux)
	custom.RegisterSeriesSigner(mux)
	return mux
}

// customWrapHandler 为本地 API 请求挂上「当前剧 + 用途」上下文，供按剧指定签名使用。
func customWrapHandler(next http.Handler) http.Handler {
	return custom.ScopeMiddleware(next)
}

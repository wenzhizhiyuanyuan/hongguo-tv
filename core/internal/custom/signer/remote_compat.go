package signer

// remote_compat.go — 兼容桩：session.go 原调用 remote_signer.go 的 resignViaService，
// 本移植不引入 HTTP 远程签名服务（实现说明 §2.1 明确不拷贝 remote_signer.go），
// 保留同签名的空实现使 sendRequest 请求链逐字节不变。

import "context"

func resignViaService(ctx context.Context, rawURL string, body []byte, headers map[string]string) error {
	_ = ctx
	_ = rawURL
	_ = body
	_ = headers
	return nil
}

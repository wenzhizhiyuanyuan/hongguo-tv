package signer

// errors.go — 从 resolver.go 摘出的包级错误（移植时保留原语义）。

import "errors"

var (
	// ErrNativeUnavailable 表示原生摘要通道不可用（no-cgo 构建/引擎初始化失败）。
	ErrNativeUnavailable = errors.New("signer: native unavailable")
	// ErrProtocol 协议层被拒（注册/交换/签名参数缺失等）。
	ErrProtocol = errors.New("signer: protocol")
)

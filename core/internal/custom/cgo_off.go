//go:build !cgo

package custom

// cgo_off.go — 无 cgo 构建：native 不可用，仅保留内置签名 A + 日志。

import "errors"

var errNativeUnavailable = errors.New("customsign: native unavailable (no cgo)")

func ensureNative(string) error { return errNativeUnavailable }

func nativeUsable() bool { return false }

func nativeResign(string, []byte) (map[string]string, error) {
	return nil, errNativeUnavailable
}

func nativeRefresh() error { return errNativeUnavailable }

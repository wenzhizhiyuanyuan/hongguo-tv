//go:build cgo

package custom

// cgo_on.go — cgo 构建下的 native 签名器（Unicorn 跑官方 libmetasec_ml.so）。
//
// 进程级单例、懒初始化 + 后台预热；初始化失败缓存错误并永久降级为仅 A + 日志。

import (
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/aston314/hongguo-tv/core/internal/custom/signer"
)

var errNativeUnavailable = errors.New("customsign: native unavailable")

var native struct {
	once   sync.Once
	signer *signer.LocalSigner
	err    error
	status atomic.Int32 // 0 = 未完成/进行中, 1 = 就绪, 2 = 不可用
}

// ensureNative 初始化 native 签名器（只执行一次），返回初始化错误。
func ensureNative(dataDir string) error {
	native.once.Do(func() {
		defer func() {
			if r := recover(); r != nil {
				native.signer = nil
				native.err = fmt.Errorf("%w: panic during init", errNativeUnavailable)
			}
			if native.signer != nil {
				state.nativeReady.Store(true)
				state.tokenPresent.Store(native.signer.TokenPresent())
				native.status.Store(1)
			} else {
				state.nativeReady.Store(false)
				state.tokenPresent.Store(false)
				native.status.Store(2)
			}
		}()
		if os.Getenv("HONGGUO_V5_NATIVE") == "0" {
			native.err = signer.ErrNativeUnavailable
			return
		}
		if strings.TrimSpace(dataDir) == "" {
			native.err = fmt.Errorf("%w: datadir-missing", errNativeUnavailable)
			return
		}
		local, err := signer.NewLocalSigner(dataDir)
		if err != nil {
			native.err = err
			return
		}
		native.signer = local
	})
	return native.err
}

// nativeUsable 报告是否值得尝试 B：未失败即返回 true（进行中会等待初始化完成）；
// 已永久失败返回 false，避免无谓阻塞。
func nativeUsable() bool {
	return native.status.Load() != 2
}

func nativeResign(rawURL string, body []byte) (map[string]string, error) {
	if err := ensureNative(nativeDataDir()); err != nil {
		return nil, err
	}
	local := native.signer
	if local == nil {
		return nil, errNativeUnavailable
	}
	headers, err := local.SignURL(rawURL, body)
	state.tokenPresent.Store(local.TokenPresent())
	if err != nil {
		return nil, err
	}
	if len(headers) == 0 {
		return nil, fmt.Errorf("%w: empty-headers", errNativeUnavailable)
	}
	return headers, nil
}

func nativeRefresh() error {
	if err := ensureNative(nativeDataDir()); err != nil {
		return err
	}
	local := native.signer
	if local == nil {
		return errNativeUnavailable
	}
	err := local.RefreshSession()
	state.tokenPresent.Store(local.TokenPresent())
	return err
}

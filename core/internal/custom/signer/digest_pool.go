package signer

// digest_pool.go — 进程级摘要引擎缓存（从 resolver.go 手工摘出）。
//
// Unicorn 引擎不可并发模拟，所有 digest 调用经 coreMu 全局串行；
// acquireDigestCore 按镜像哈希复用同一实例，digestForResolver 在失败时丢弃实例。

import (
	"fmt"
	"sync"
)

var (
	coreMu       sync.Mutex
	coreInstance *sdkDigestCore
	coreImageSum string
)

func acquireDigestCore(image []byte) (*sdkDigestCore, error) {
	sum := sha256Hex(image)
	coreMu.Lock()
	defer coreMu.Unlock()
	if coreInstance != nil && coreImageSum == sum {
		return coreInstance, nil
	}
	if coreInstance != nil {
		coreInstance.Close()
		coreInstance = nil
	}
	core, err := newSDKDigestCore(image)
	if err != nil {
		return nil, err
	}
	coreInstance = core
	coreImageSum = sum
	return core, nil
}

// digestLocked 包装 digest 调用（引擎状态互斥：同一实例不允许并发模拟）。
func (c *sdkDigestCore) digestLocked(payload []byte, mode int, seconds uint32) ([]byte, error) {
	coreMu.Lock()
	defer coreMu.Unlock()
	return c.digest(payload, mode, seconds)
}

// digestForResolver 供 digestFunc 使用：加锁 + 失败时丢弃引擎。
func digestForResolver(c *sdkDigestCore) digestFunc {
	return func(payload []byte, mode int, seconds uint32) ([]byte, error) {
		out, err := c.digestLocked(payload[:len(payload):len(payload)], mode, seconds)
		if err != nil {
			coreMu.Lock()
			if coreInstance == c {
				c.Close()
				coreInstance = nil
				coreImageSum = ""
			}
			coreMu.Unlock()
			return nil, err
		}
		if len(out) != 20 {
			return nil, fmt.Errorf("%w: digest-size", ErrProtocol)
		}
		// python core() 取前 16 字节。
		return out[:16], nil
	}
}

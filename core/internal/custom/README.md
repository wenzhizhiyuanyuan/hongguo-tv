# custom — 进程内真 `.so` 签名兜底（customsign-1）

本目录是 `hongguo-tv` core 进程内的签名兜底模块（customsign），源码直接位于本仓库，
随 core 一起编译。与上游现有代码的接触面最小化：

- 全部能力集中在 `core/internal/custom/`（新目录）；
- `core/cmd/hongguotv/custom_sign.go`（新文件）承载两处接入；
- `core/cmd/hongguotv/main.go` 仅两行：`flag.Parse()` 后调用 `customConfigure(*dataDir)`，
  以及 `mux := customNewServeMux()`。

上游同步时只需保留这两行，不涉及 `go.mod` / `.gitignore` 改动。

## 行为概述

- 只处理详情「集列表」与「最近观看播放」两条链路对应的 6 个上游接口（见下方白名单），
  其它请求**原样透传**（不读 body、不缓冲响应）。
- **A（默认，内置 Go 签名）优先**：A 请求用原 headers 发送；仅当白名单请求返回
  HTTP 200 且正文为空时，才切到 **B（Unicorn 跑官方 `libmetasec_ml.so` 的真签名 +
  mssdk 令牌）** 重签重发。
- B 仍为空正文时：按 60s 限频刷新一次 mssdk 会话令牌并重签重发；仍空且本次未试过 A
  则回退 A 一次；同一集 A、B 各试过一次后返回最后一次空响应，交给 core 既有逻辑报错。
- 额外尝试共用 4s 子预算（超出记录 `ev=budget` 并停止），每次外层请求最多
  1 次 B 尝试 + 1 次令牌刷新 + 1 次 A 回退。
- 偏好 `prefer` 为进程内原子变量，初始 **A**；成功时写入本轮成功的签名方，
  失败耗尽时按最后一次失败签名方的对侧翻转，不持久化（重启回 A）。
- 任何 panic 在 transport 内 recover 并回退 `next.RoundTrip`，签名层不成为新的崩溃源。

## 模块结构

```
custom/
├── config.go      Configure(dataDir) / RegisterDebug(mux)：安装 http.DefaultTransport 包装、后台预热
├── state.go       偏好、计数、同集去重表（TTL 10min/容量 256）、4s 预算、白名单、同集 key 提取
├── transport.go   RoundTripper 包装：A/B 首轮 + 空正文恢复链 + 日志
├── debug.go       GET /api/v1/debug/signer
├── cgo_on.go      //go:build cgo：签名单例（懒初始化 + 后台预热，失败永久降级）
├── cgo_off.go     //go:build !cgo：native 不可用，仅 A + 日志
└── signer/        从 aquan 仓库只读移植的 L1 签名能力（stdlib + 自身 unicorn 子包）
    ├── assets/                go:embed：libmetasec_ml.so + sdk-app-config.encoded
    ├── unicorn/               libunicorn 的 cgo 绑定（unicorn.go / unicorn_bridge.c,h / unicorn_link_android.go）
    ├── third/unicorn/prebuilt/android-{arm64-v8a,armeabi-v7a,x86_64}/   libunicorn.a + include/
    ├── locsign.go             LocalSigner：SignURL / RefreshSession / TokenPresent
    ├── digest_pool.go         从 resolver.go 摘出的进程级摘要引擎缓存（coreMu 全局串行）
    ├── errors.go              ErrNativeUnavailable / ErrProtocol
    ├── remote_compat.go       resignViaService 兼容桩（不启用远程 signer）
    ├── session.go / device.go 设备注册、mssdk 令牌交换、v5 签名
    └── ...                    assets/compress/digestcore*/entropy/helpers/ladon/pb/rc4/sm3/tables/ttencrypt*/wire/xgorgon
```

Go 导入路径：`github.com/aston314/hongguo-tv/core/internal/custom` 与
`github.com/aston314/hongguo-tv/core/internal/custom/signer/unicorn`。

数据目录：`<core -data-dir>/hongguo-v5/`（`hongguo-device.json`、`hongguo-sdk-session.json`）。
首次初始化在后台 goroutine 中完成，不阻塞 core 启动，且不请求任何业务接口。

## 环境开关

| 变量 | 值 | 作用 |
|---|---|---|
| `HONGGUO_CUSTOM_SIGNER` | `0` | 完全不安装包装，行为与改前一致（整模块回滚开关） |
| `HONGGUO_V5_NATIVE` | `0` | 不初始化 native 签名器，只保留内置 A 与日志 |
| `HONGGUO_LOCAL_SIGNER_SESSION` | `0` | 签名不带 mssdk 令牌（仅排查用） |

无 cgo（`!cgo` 构建）时自动降级为仅 A + 日志，整个包仍可编译。

## 白名单（host + path 精确匹配，忽略 scheme）

| # | host | path |
|---|---|---|
| 1 | `api5-normal-sinfonlineb.fqnovel.com` | `/novel/player/multi_video_detail/preload/v1` |
| 2 | `api5-normal-sinfonlineb.fqnovel.com` | `/novel/player/video_detail/v1/` |
| 3 | `api5-normal-sinfonlineb.fqnovel.com` | `/novel/player/multi_video_detail/player/v1` |
| 4 | `api5-normal-lq.fqnovel.com` / `api5-normal-hl.fqnovel.com` / `api5-normal-sinfonlineb.fqnovel.com` | `/novel/player/multi_video_model/v1/` |
| 5 | `api5-normal-sinfonlineb.fqnovel.com` / `api5-normal-sinfonlinea.fqnovel.com` | `/novel/player/multi_video_model/player/v1` |
| 6 | `api5-normal-sinfonlineb.fqnovel.com` | `/reading/bookapi/video_tab/multi_video_model/v1/` |

## 日志字段

每行以 `[customsign] ` 开头（`adb logcat -s hongguotv | grep customsign`）：

```
[customsign] host=... path=... attempt=A|B empty=true|false status=200 ms=37 token=true prefer=A->B key=vid:... ev=empty_builtin|empty_native|ok|resign_err|refresh|refresh_err|budget|transport_err
```

- `token` 仅布尔值；不打印签名值、token、Cookie、设备指纹。
- `ev`：`ok` 成功；`empty_builtin`/`empty_native` 200 空正文；`resign_err` B 重签失败退化 A；
  `refresh`/`refresh_err` 令牌刷新；`budget` 4s 预算耗尽；`transport_err` 网络层错误。
- 同集 key 提取顺序：query `vid` → query `series_id` → body JSON（≤64KB）
  `mixed_video_id_map` 首值 / `series_id` / `video_id` → `path:<path>`。

## 诊断接口

`GET /api/v1/debug/signer`（只读、无敏感字段）：

```json
{"ok":true,"enabled":true,"prefer":"A","nativeReady":false,"tokenPresent":false,
 "lastSessionRefreshAt":"","emptyBuiltin":0,"emptyNative":0,"resignErrors":0,
 "version":"customsign-1","recent":["[customsign] ... 最近 50 条"]}
```

## 如何回滚

1. 运行时：设置 `HONGGUO_CUSTOM_SIGNER=0`（完全不安装包装）或 `HONGGUO_V5_NATIVE=0`（仅关 native）。
2. 代码级：删除 `core/internal/custom/` 与 `core/cmd/hongguotv/custom_sign.go`，
   并还原 `main.go` 的两行接入即可。

## 合规 / 来源

见仓库根 `THIRD_PARTY_NOTICES.md` 的「custom 进程内签名模块」一节：
`libmetasec_ml.so`、`sdk-app-config.encoded`、`medusa_wire_tables.json`、`libunicorn.a`
与 Go 源码均移植自 aquan 仓库（commit `a14b35e0aa019c08144ad86dc07ab24504383950`），
并登记了 SHA-256 哈希。

## 未验证项

本轮只验证了三个 ABI 的交叉编译与 APK 打包；`libmetasec_ml.so` 在 Unicorn 中的运行时
cgo 稳定性（长跑/并发/真机）需要在设备上实测（见 `[customsign]` 日志与 `/api/v1/debug/signer`）。

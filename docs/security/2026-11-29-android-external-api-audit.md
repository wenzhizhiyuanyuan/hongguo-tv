# Android TV 外部请求与安全核查

日期：2026-11-29。范围为 Android TV、android/custom、其运行时 Core/UI，以及本次 standardDebug 生成工程。未审查其他平台。采用源码追踪与模拟器只读验证；未做完整网络抓包、第三方依赖漏洞扫描或渗透测试，因此不能据此保证不存在其他漏洞。没有修改业务实现或红果接口。

## 结论

存在红果以外的运行时外部请求。关闭 APK 在线更新器并未关闭公告、原生播放规则更新、可选 JS 播放修复或推荐应用功能。没有在已审查路径发现向 GitHub/代理主动发送红果登录 Cookie、手机号、家长 PIN 或观看记录的实现；存在局域网明文传输和本机接口缺乏应用级鉴权的问题。

## 外部目的地与触发条件

| 能力 | 目的地 | 触发与数据 |
|---|---|---|
| 原生 JSON 播放规则 | raw.githubusercontent.com/aston314/hongguo-tv-releases/main/resolver-profile/ | Core 启动调用 profile.check；请求清单及规则文件 |
| 可选 JS 播放修复 | 同仓库 resolver-js/ | 默认关闭；启用并保存后启动检查，也可手动检查 |
| 更新下载代理 | gh-proxy.com、v4.gh-proxy.org、gh-proxy.org、ghfast.top | 规则下载按代理列表优先、最后 GitHub 直连；无 Cookie jar/Authorization，禁止重定向 |
| 系统公告 | 同仓库 announcements.json；ghfast.top | UI 启动约 1.2 秒后刷新，设置等入口也可刷新；短时缓存 |
| 排行榜雷达 | raw.githubusercontent.com/2252399314-cyber/hongguo-radar/main/data/derived；ghfast.top | 进入雷达榜/刷新时获取 ranks/growth 等 JSON |
| 推荐应用 | GitHub raw/API/releases、上述下载代理 | 推荐应用页可见时读取清单，点击安装后下载 APK。涉及 doudou-tv-releases、kafeizhibo-tv、yunying-tv-releases、my-music-release。定制主侧栏未提供该入口，但桥与实现仍打包 |
| 原 APK 在线更新 | hongguo-tv-releases 更新渠道 | 原源码存在；定制 prepare 删除初始化/start/JS桥，本次生成工程未启用 |

这些下载服务可获得请求 IP、时间、资源路径和 User-Agent（推荐应用请求包含应用版本）；不应将“未携带登录凭据”等同于“完全没有隐私影响”。部分重定向/CDN域名由服务返回，静态表不是运行时所有域名的穷举。

fqnovel.com、hongguoduanju.com、snssdk.com 的登录/设备注册与播放请求属于现有红果链路。byteimg.com 及媒体响应里的 CDN 用于封面/视频。log.snssdk.com 的命名本身不能证明是额外第三方统计：这里有明确设备注册调用。设备信息/视频标识等仍会按 A 的业务逻辑发送给服务方。

二维码由本地 ZXing 生成，没有调用在线二维码服务。检查的构建依赖和调用路径未见 Firebase、Sentry、友盟等遥测 SDK 集成；未对全部间接依赖作供应链安全保证。

## 风险与证据

### 高优先级：手机遥控明文 HTTP

CustomTvHost 在私有网卡启动 http://IP:port/随机令牌/。phone.js/phone-child.js 通过该连接传递登录手机号与验证码（用户选择手机登录时）、家长 PIN、新密码、恢复码、家长令牌及遥控命令；恢复码生成后也在该连接返回。密码输入框、JSON、随机路径、Origin 检查均不提供传输加密。

掌握恶意热点/路由器或具备局域网中间人能力的攻击者可能读取、篡改请求或替换遥控网页。不是“任何同 Wi-Fi 用户必然能被动解密”，但当前协议无法抵御上述攻击。

建议先使敏感验证只在电视完成并签发短期、最小权限手机会话；这仍不能解决明文令牌被劫持，完整方案需要可信 TLS/证书验证或具有可信密钥分发的认证加密客户端。仅在同一 HTTP 网页里加前端加密不足以防网页被替换。

### 高优先级：本机 Core 接口没有独立会话凭证

main.go privateLocalRequest 检查 loopback、Host，并在 Origin/Referer 存在时校验；这两个头缺省时通过。runtime.go 只绑定 127.0.0.1，但 Android 的 TCP loopback 不是按应用 UID 隔离的。

模拟器只读验证：由 adb shell 向当前 Core 发送 GET /api/v1/library，不带认证、Origin、Referer，得到 HTTP/1.1 200 OK，响应含 entries。测试只输出状态与是否包含 entries，没有打印观看记录内容。此证据验证了未鉴权的本地读取；没有实际安装恶意 APK，也没有尝试账户修改或提取真实登录 Cookie。

风险：同机具备网络权限且发现端口的应用可能读取观看记录、访问其他本地接口。不能把 CORS 当作原生应用鉴权。建议 Android 生成工程给 Core/API 与本地媒体通路建立启动随机凭证，并核对所有 WebView/播放器请求均携带它；保留红果客户端实现不动。

### 中优先级：账号凭据以未加密 JSON 存储

account.go 的 accountDisk 保存 accountSession；passport_client.go 包含 Token/Cookies。atomicPrivateJSON 使用 CreateTemp（私有文件权限）后 rename，没有内容加密。Android 私有目录和 allowBackup=false 是有效保护；不是普通应用可直接读取的公共文件。

root、已授权 ADB 的 debug run-as 或其他沙箱突破可能暴露登录凭据。当前交付为 standardDebug，合并 manifest 确认 debuggable=true。建议正式使用改签名 release，并评估 Android Keystore 包装的凭据存储；修改原账户存储前遵循项目确认要求。

### 中优先级：非红果服务的隐私与供应链依赖

原生规则会在启动检查，代理可看到使用时序。规则清单具有 Ed25519 签名、产物 SHA-256 与地址限制；JS 网络能力限定 HTTPS fqnovel.com/snssdk.com，不继承账号 Cookie jar，不可据“有热更新”直接推断可执行任意系统代码。

公告和雷达通过 HTTPS 获取，但未见独立内容签名；代理/源被控制可篡改公告或榜单。现有结构化解析、文本渲染与公告动作白名单减少了任意执行风险。建议按需求关闭推荐应用/公告/雷达，或改为明确的可选联网项；播放规则更新应单独权衡协议兼容性后处理。

## 已有防护

- 手机会话：192 位随机路径令牌、Host/Origin 校验、请求大小/超时/速率约束、静态资源白名单、CSP、no-store、no-referrer；前后台切换撤销配对。
- 家长认证：加盐 PBKDF2、失败锁定、恢复码仅存摘要、5 分钟空闲会话；不抵消 HTTP 传输风险。
- ZIP 更新：授权、单 APK、路径/解压大小限制、同包名/签名/更高版本/minSdk 校验和系统安装确认；公共 Downloads 放的是安装包，不是账号凭据。
- 账号 HTTP 客户端拒绝重定向；规则下载不携带账号凭据。诊断响应采用字段白名单，未发现自动上传诊断到外部统计服务的路径。

## 修复建议顺序

1. 手机敏感信息传输和会话保护。
2. 本地 Core 的应用级鉴权。
3. 正式签名 release 和凭据加密。
4. 可选外部功能开关/域名策略，保留必要红果/CDN链路。

这次只作审计，没有自行禁用或重写受保护的 API、签名、重试、登录和规则更新逻辑。

## 关键代码定位

- core/internal/jsupdate/download.go:13、main.go:74、playback_repair.go:57：外部规则下载及启用条件。
- core/cmd/hongguotv/announcements.go:16、radar.go:19：公告和雷达。
- android/app/src/main/java/rocks/aston/hongguotv/RecommendedAppPolicy.java:22：推荐应用列表。
- android/custom/remote/CustomTvHost.java:212 与 phone-ui/phone.js、phone-child.js：HTTP 与敏感数据路径。
- core/cmd/hongguotv/main.go:202、runtime.go:23：本机接口访问控制。
- core/cmd/hongguotv/account.go:89、passport_client.go:23：凭据存储。

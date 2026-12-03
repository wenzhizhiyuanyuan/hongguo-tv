# 红果短剧 TV · Android TV 定制正式版 v0.2.186 交付说明

> 对应 **2026-11-30 构建**，提交 `d017daa`，SHA256 `48657ba9…95fd0a32`。此前构建（`d0386ad1…`/adab560、`52bbc277…`/6823dc9、`591d2c21…`/f50964a、`ff37ec5e…`/92ce240）均已被取代。

## 一、本次代码来源

本地 `dev` 与 `origin/dev` 一致，HEAD `d017daa`。相比上次构建的 `92ce240` 新增 3 个 `bugfix` 提交：`f87bf9d`、`c98481f`、`d017daa`，共 16 个文件、497 行新增 / 138 行删除，全部落在 `android/custom/` 定制层：

| 文件 | 变更 |
| --- | --- |
| `tv-ui/custom-playback.js` | 176 行（定制播放层，本次重点） |
| `tv-ui/custom-shell.js` / `.css` | 60 / 14 行（外壳与首屏渲染） |
| `tv-ui/custom-tv.js` / `.css` | 66 / 25 行（播放菜单） |
| `tv-ui/child-ui.js` / `.css` | 76 / -4 行（儿童模式） |
| `phone-ui/phone-child.js` / `phone.js` / `phone.css` | 67 / 13 / 2 行（手机遥控） |
| `remote/CustomTvHost.java` | 28 行（遥控宿主） |
| `adapters/runtime.js` | 33 行（运行时适配） |
| `build/prepare.py` | 25 行 → **副本必须重建** |
| `build/playback_hooks.py` | 1 行 → 构建期注入逻辑 |
| `tests/runtime.test.cjs` | 5 行（测试用例扩充） |

上游 `core/`、`MainActivity.java`、`AndroidManifest.xml`、`app/build.gradle` 均未被这些提交改动，10 个接入点仍全部匹配，`contract = 3`。因两个构建期脚本有变，本次重新生成了 `.omx/android-custom` 副本。

## 二、构建方式

```
python3 android/custom/build/build.py --variant standardRelease
```

定制层不在任何云端流程覆盖范围内（15 个 workflow 无一引用 `android/custom`；fork 仓库 `wenzhizhiyuanyuan/hongguo-tv` Actions 运行数为 0，也用不到上游签名 Secrets），因此只能本地构建。

工具链：Go 1.26.11、Temurin JDK 17.0.21.1、NDK r27c（API 23 三 ABI 编译器）、Gradle 8.14.3、SDK platform 36 + build-tools 36.0.0。

## 三、产物与 release 判据

| 项目 | 值 |
| --- | --- |
| 文件 | `hongguo-tv-ui-0.2.186.apk`（30 MB） |
| SHA256 | `48657ba9ee0209923e6d2588ad6c099d8caab505c00de0130528ffcb95fd0a32` |
| 构建结果 | `BUILD SUCCESSFUL in 1m 27s`，49 项任务全部执行 |

**release（非 debug）逐条核验**：

| 判据 | debug 包应有 | 实测 |
| --- | --- | --- |
| Gradle 变体 | `standardDebug` | `standardRelease`，产物在 `outputs/apk/standard/release/` |
| 包名 | `…hongguotv.debug` | `rocks.aston.hongguotv`，无后缀 |
| versionName | `0.2.186-debug` | `0.2.186`，无后缀 |
| `android:debuggable` | `true` | manifest 中不存在该属性 |
| 签名 | debug 密钥 | v1 + v2 均校验通过 |

**正式签名核验**：`apksigner verify` 通过，v1（JAR）+ v2 生效，v3 未启用。

其余属性：versionCode `185`、minSdk `23`（Android 6.0）、targetSdk `35`、内核标识 `0.2.186-custom-dev`、内置 ABI arm64-v8a / armeabi-v7a / x86_64 三套 `libhongguotv.so`、不含 MPV 原生库（标准版预期为 0）。清单记录的 APK 哈希与实测逐字节一致。

## 四、签名身份（重要）

本次使用本机密钥 `~/.cache/hongguotv/signing/hongguotv-release.jks`（alias `hongguotv`，`CN=hongguoTV Release`，2026-11-27 自建），**不是官方发布密钥**：

| 来源 | 证书 SHA-256 |
| --- | --- |
| 官方 v0.2.186 | `117dc57341c638a6f416ef256e0d9893bcdf7961acfc4c1b270b79bea8b6785f`（`CN=aston`） |
| 本机密钥（本次） | `0379967cf3879eceb99fd9b8c3aeb39b5b87dfe6eda8882cf72a19839aace50a` |

影响：

1. 无法覆盖升级官方签名的红果 TV，需先卸载官方包。2026-11-29 已在你的 PGEM10 手机上执行过一次（官方版 0.2.180 / versionCode 179，官方证书），因官方版 `allowBackup=false` 且非 root 无法导出，本机账号与记录已随卸载清除，需重新登录（该项目支持云端同步，历史/收藏/点赞可在登录后同步回来）。
2. **与之前的定制包同签名**，所以装过任一旧定制版的设备可直接覆盖安装本包，无需卸载。
3. `versionCode` 仍为 185，与官方 0.2.186 相同，未递增；对外正式发布前建议递增。
4. 本包适合自测与内部验收，对外发布必须改用官方私钥。

## 五、验证结果

已完成：

- 定制层隔离测试 **4 项通过**。
- `node --test android/custom/tests/*.test.cjs` runtime 行为测试 **15 项全部通过**。
- 新代码确认打进三种 ABI：抽样 60 个本次新增标识，arm64-v8a / armeabi-v7a / x86_64 均命中 57 个；`HongguoCustomPlayback`、`HongguoCustomShell`、`HongguoCustomRuntime`、`HongguoCustomNavigation`、`HongguoNativePlaybackAdapter` 等全部存在。3 个未命中项已逐一定位，均非漏打包——`HongguoPhoneChild` 与 `cardAuthorization` 在 `assets/custom/phone/phone-child.js` 中（手机端脚本，不内嵌内核），`AlertDialog` 只出现在构建期脚本 `check_transport.py`（不随包分发）。
- 模拟器（Android 17 / x86_64）冷启动冒烟：安装 Success、启动 `Status: ok`、**无崩溃、无 JS 未捕获异常**、内核 `0.2.186-custom-dev` 正常监听 `127.0.0.1:36421`。
- **上一版的冷启动首屏空窗已修复并复验**：本次冷启动后不做任何交互、等待 35 秒直接截图，「为你推荐」已直接渲染 6 张真实剧集封面；定制左侧栏（观看记录 / 排行榜 / 我的 / 推荐 / 设置）正常。上一版同场景需切换页面才出内容。

未验证：

- **真机实际播放**：首页数据与封面链路已通（上游 JSON + 图片 CDN 均正常），但点进剧集取流、首帧、音画同步、切集未在模拟器或真机验证。此前模拟器曾报 `DEVICE_REGISTER_HTTP`（上游 200 空响应），本次未触发也未修复。
- 本次重点改动的定制播放层（`custom-playback.js` 176 行）与儿童模式、手机遥控片单的实际交互效果。
- Android 6 真机遥控方向键、返回键分层、登录与生命周期。
- 三台目标设备（小米盒子 3s / 海美迪 Q5 Plus / 索尼 KD-55X9000E）的实际运行。
- `check_transport.py` 仍未实际运行（需传入 org.json 与 ZXing jar 参数）。

## 六、安装

三台目标设备均为 64 位 ARM、系统 ≥ Android 6.0，满足 minSdk 23，本包可直接使用。

```
adb install -r release-apk/hongguo-tv-ui-0.2.186.apk
```

- 已装官方签名的设备：先卸载（签名不同）。
- 已装任一旧定制版的设备（含你的手机）：直接覆盖，数据保留。
- 盒子需允许「未知来源」安装。

截至本次交付，该包**尚未安装到你的手机**——上次安装的是 `ff37ec5e…`（92ce240），之后手机已断开连接。接上线后我可以直接覆盖装上。

## 七、MPV 版

按既有确认只产出标准版。`mpvRelease` 需要仓库内三种 ABI 的 `libmpv.so`，当前 `android/app/src/mpv/jniLibs` 缺失，构建脚本会直接中止。若索尼 X9000E 出现 HEVC 硬解失败需软解兜底，先补齐原生库再单独构建。

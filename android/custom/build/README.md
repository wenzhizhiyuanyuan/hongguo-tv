# Android 定制隔离构建

在仓库根目录执行：

```sh
bash android/custom/build/build.sh --prepare-only
bash android/custom/build/build.sh
```

默认生成 `.omx/android-custom`，默认打包 `standardDebug`（minSdk 23）。
使用 `--output /path/to/generated-workspace` 可选择其他输出目录；首次必须是不存在的路径，后续必须保留生成器的归属标记。不覆盖现有普通目录。
`--variant` 可选择 `standardDebug`、`standardRelease`、`mpvDebug`、`mpvRelease`。MPV 要求现有 Android MPV 三种 ABI 原生库齐备，脚本不下载或替换它们。

需要 Python 3.9+、Go 1.25+、JDK 17+、Gradle 8.13+、Android SDK platform 36 和 NDK（含 API 23 三种 ABI 编译器）。支持 `JAVA_HOME`、`ANDROID_HOME` / `ANDROID_SDK_ROOT`、`ANDROID_NDK_HOME` / `ANDROID_NDK_ROOT` / `ANDROID_NDK_TOOLCHAIN_DIR`。macOS 可发现默认 SDK 和已注册 JDK；优先复用 `~/.gradle/wrapper/dists` 中兼容的 Gradle 8 缓存，再使用 PATH 中的 Gradle。发布签名继续使用原工程四个 `ANDROID_KEYSTORE_*` / `ANDROID_KEY_*` 环境变量；`ANDROID_KEYSTORE_FILE` 请使用绝对路径。包名、签名规则与播放器依赖沿用原工程；Core 和 APK 构建标识统一使用 `<上游版本>-custom-dev`，可通过环境变量覆盖。仅在生成副本加入 `com.google.zxing:core:3.5.3` 用于本地配对二维码。

准备阶段仅复制 Go 模块、Core、Android 和现有 Android 二进制构建脚本，再在副本中接入定制资源。原仓库不覆盖、不清理。所有接入锚点验证成功后才生成工作区，原有输出在新副本准备成功前保留。上游锚点缺失或数量变化时直接失败，需要审查新上游实现后更新接入契约。

生成工作区内 `custom-build-manifest.json` 记录提交、契约、源接入文件哈希及全部准备产物哈希。APK 输出在生成工作区 `android/app/build/outputs/apk` 下。准备清单是编译前输入快照，APK 哈希由构建阶段追加到清单中。

精简校验：

```sh
python3 -m unittest discover -s android/custom/build -p 'test_*.py'
```

编译和脚本校验不能替代 Android 6 真机的遥控、登录、播放及生命周期验收。

## 定制版升级

在 B 的签名发布元数据与独立更新渠道配置完成前，使用手动 APK 升级。生成副本不会初始化上游 `AppUpdater`、暴露其 JS 安装桥或启动上游更新检查，避免 A 原版覆盖定制界面。原始 `AppUpdater.java`、包身份、签名及 APK 打包逻辑不变。原工程中已有空值保护的生命周期回调继续保留。

## 当前验证记录（2026-11-29）

完整真实资源准备和 4 项隔离测试通过。已在生成工程使用缓存 Gradle 8.14.3、JDK 21、Android SDK 36 成功执行 `:app:compileStandardDebugJavaWithJavac`。后续使用官方 NDK r27c 编译三种 ABI 的 Core，再以 `HONGGUO_CORE_VERSION=0.2.186-custom-dev` 完成 `:app:assembleStandardDebug`。已检查 APK 包含三种 ABI 的 `libhongguotv.so` 与完整手机 HTML/JS/CSS；APK 哈希写入生成清单。Android 6 真机验收仍需单独完成。

## 独立界面运行验证

2026-11-29：新增独立八项导航、首页精选区、历史/推荐横向片单和“我的”面板，重新完整构建并安装至 `emulator-5554`（API 35，1280×720）。真实接口返回的剧目、封面、历史记录可见，视频可播放；使用方向键进入“我的”面板验证通过。浏览器集成检查覆盖导航数量、主题、我的页面、返回侧栏焦点及选集分组，无脚本错误。12 项 runtime 行为检查及 4 项构建隔离检查通过。

当前找剧、搜索、排行榜及账户详情仍复用原页面结构与定制主题；没有宣称这些页面已逐一复刻参考项目。手机片单暂为文字卡片，不转发内容封面 URL。Android 6/TV 6 真机、原生视频在首页滚动时的裁剪及手机浏览器完整联调仍需进一步验收。

## 本轮缺口补齐

儿童模式、手机家长管理、ZIP 本地更新及 Android 专用解码/自动画质策略已接入。完整状态和未实现项见 `docs/superpowers/plans/2026-11-29-customization-gap-implementation.md`。APK 必须包含定制界面及其依赖的 A Core/原生播放器，并非只打包定制源码。`playback_hooks.py` 只转换生成副本，精确锚点不匹配时中止，不覆盖上游源码。

定制 APK 文件名为 `hongguo-tv-ui-a.b.c.apk`，例如 `hongguo-tv-ui-0.2.187.apk`。版本从 Gradle `output-metadata.json` 的 `versionName` 读取，文件名省略 `-debug` 等后缀；实际应用版本由生成副本决定，签名不变。standard/mpv、debug/release 继续放在各自输出目录，分发时请确认所在目录，避免同名覆盖。构建脚本同步更新输出元数据和构建清单；版本格式错误或目标重名时停止。

版本含义建议：a 为不兼容的大改版，b 为向后兼容的新功能，c 为修复。定制包版本由同目录 `release-version.json` 指定，准备阶段只覆盖生成副本中的 `appVersion` 与 `versionCode`，不修改上游 `android/app/build.gradle`，避免与主线同步冲突。Android 覆盖升级要求 `versionCode` 严格递增，升小版本时两者都要递增，不能只改文件名。

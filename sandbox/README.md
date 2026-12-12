# BlackBox 完整 App 改造基底

基底为 [Black’s BlackBox 4.7.1](https://github.com/Black00Z/Blacks-BlackBox/releases/tag/4.7.1)，固定提交 `40282a7bf4500948cfd598fc67e6e63114b26dd9`。完整源码包括原 App 界面、应用导入和启动、多开管理、设置、画廊及 Bcore 沙盒核心；保留 Apache-2.0 许可和上游署名。

`upstream.json` 固定源码归档、SHA256 和工具链。`wf-blackbox` 使用该归档直接构建 `:app:assembleDebug`，不应用旧 VirtualApp 补丁。产物 `blackbox-baseline` 包含 APK、包信息、签名检查、完整原版源码归档和许可。此构建使用上游调试签名，仅用于确定原版工程可构建。

上游已有 ARM64 发布，支持说明覆盖 Android 14+/16 和部分应用。Android 15 的 OPPO PHW110 运行结果仍需目标设备证据；上游明确暂不支持游戏，Android 14+ 的 VPN 转发功能未完成。

测试菜单位于原 App 右上角菜单 → 本机测试接口，默认关闭。开启一次有效期为一小时；关闭后拒绝新请求和未执行的输入。连接配置复制为 `AGENT_URL` 与 `AGENT_TOKEN` 环境变量，供现有 MCP 桥 `node bridge/src/server.mjs` 使用。令牌不写磁盘，也不进入日志。

App 管理复用 `BlackBoxCore` 的安装、查询、启动及停止接口；`BlackBoxLoader` 的应用回调注册真实客体的 Binder 控制器。视图和输入在客体主线程完成，要求当前客体窗口持有焦点且视图版本一致。密码框及安全窗口拒绝读写，窗口被对话框覆盖时明确报不可用。

当前接入环境信息、应用状态、启动与停止、视图树、节点查找、点击和文本输入。包查询与停止直接调用原引擎服务，服务不可用或 IPC 失败均明确报错。动作完成后页面或测试会话变化时，保留已返回的执行结果并标注 `contextChanged:true`、`verified:false`；无法确定结果时返回 `E_RESULT_UNKNOWN`，禁止自动重放。启动只返回请求已提交；滑动、截图、设备状态注入、完整用例执行等接口返回 `E_UNAVAILABLE`。测试日志仅包含适配器事件，不包含客体完整日志。原版构建记录：[48942770086](https://github.com/NekoMymaomao/android-test-mcp/actions/runs/48942770086)。

工具链为 JDK 21、Gradle 8.13、AGP 8.13.2、SDK 35、NDK 29.0.13846066。上游依赖配置同时包含 JitPack、阿里云 Maven 镜像及 Google/Maven Central 官方源。

权限修复更新版为 `4.7.1-test4-permissions`（versionCode 464）。默认资源、简体中文和中文回退资源均采用完整简体中文，主界面、设置、图库、安装及常用对话框均提供中文文案。资源占位符、品牌署名和上游许可保留。

权限修复覆盖 Android 15 的 `checkPermissionForDevice` 及旧版权限入口，系统查询使用真实宿主 UID，保留 PID、用户和设备参数。各项权限分别返回系统真实状态，不再将音频、媒体或通知的拒绝状态固定返回允许。标准权限请求由系统权限控制器处理并正常回调；本机测试页面显示音频、通知和所有文件访问三项宿主状态。

音频 MediaStore 仍沿用原媒体代理，音乐库数据访问不属于这次权限状态修复。

更新包沿用包名 `com.onebitmonochrome.blacksbbox`，签名由现有 CI Secrets 提供。证书 SHA256 固定为 `7996bdb5b546c7624a09a52aad8b34be89b2338b7bf30140b94b5082a87ba5b8`；产物必须只有一个签名者。可直接覆盖同证书旧版，安装无需卸载或清除数据。签名私钥不包含在源码归档中。

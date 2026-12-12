# BlackBox 完整 App 改造基底

基底为 [Black’s BlackBox 4.7.1](https://github.com/Black00Z/Blacks-BlackBox/releases/tag/4.7.1)，固定提交 `40282a7bf4500948cfd598fc67e6e63114b26dd9`。完整源码包括原 App 界面、应用导入和启动、多开管理、设置、画廊及 Bcore 沙盒核心；保留 Apache-2.0 许可和上游署名。

`upstream.json` 固定源码归档、SHA256 和工具链。`wf-blackbox` 使用该归档直接构建 `:app:assembleDebug`，不应用旧 VirtualApp 补丁。产物 `blackbox-original` 包含 APK、包信息、签名检查、完整原版源码归档和许可。此构建使用上游调试签名，仅用于确定原版工程可构建。

上游已有 ARM64 发布，并说明 Android 14+/16 适配及部分应用验证。Android 15 的 OPPO PHW110 运行结果仍需目标设备证据；上游明确暂不支持游戏，Android 14+ 的 VPN 转发功能未完成。

测试能力将接入原有 `BlackBoxLoader` 和 `AppLifecycleCallback`，沿用 `BlackBoxCore` 的安装、查询、启动接口。CI 原版构建成功后才接入，不改写虚拟化引擎。

工具链为 JDK 21、Gradle 8.13、AGP 8.13.2、SDK 35、NDK 29.0.13846066。上游依赖配置同时包含 JitPack、阿里云 Maven 镜像及 Google/Maven Central 官方源。

# 壳 App（进程内虚拟机）

壳 APK 由 GitHub Actions 构建，本机不编译 Android 工程。

引擎：[asLody/VirtualApp](https://github.com/asLody/VirtualApp)。CI 拉取上游 Gradle 工程，注入本目录的测试能力源码，构建 debug 签名 APK。

- 构建入口：`.github/workflows/wf-shell.yml`，手动触发 `wf-shell`。
- 工具链：SDK 26、build-tools 26.0.2、NDK r16b、Gradle 4.1；JDK 17 安装 SDK，JDK 8 编译。
- 产物位置：Actions 运行记录的 `shell-apk` artifact，包含 APK、SHA256、包信息及签名检查结果。
- 原生库架构：构建产物包含 `armeabi`、`armeabi-v7a`、`x86`，不含 `arm64-v8a`。
- 安装与运行兼容性须在目标设备单独检查，构建成功不代表支持当前 Android 版本。

`patch.sh` 将 `TestAgent.java`、`LogRing.java` 拷入上游工程，并在 `VApp.onCreate` 注入一次初始化调用。

`TestAgent` 提供应用安装/查询、视图树、点击、文本输入及日志接口；`LogRing` 提供进程内环形日志、崩溃钩子及本进程 logcat 读取。这些入口的设备端行为和与 Bridge 的通信仍需运行检查。

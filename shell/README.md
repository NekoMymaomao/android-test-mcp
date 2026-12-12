# 壳 App（进程内虚拟机）

壳 APK 由 GitHub Actions 构建，本机不编译 Android 工程。

引擎：[asLody/VirtualApp](https://github.com/asLody/VirtualApp)，固定提交 `a06b082db4902a98e989ec99f46a0a70d96a2967`。CI 拉取上游 Gradle 工程，注入本目录的测试能力和兼容补丁，构建 debug 签名 APK。

- 构建入口：`.github/workflows/wf-shell.yml`，手动触发 `wf-shell`。
- 工具链：SDK 26、build-tools 26.0.2、NDK r16b、Gradle 4.1；JDK 17 安装 SDK，JDK 8 编译。
- 原生目标：`arm64-v8a`、`armeabi-v7a`、`x86`。ARM64 使用固定版本的 And64InlineHook，32 位架构保留上游 Substrate。
- 原生产物检查：`verify_apk.py` 核验三种 ABI 的 ELF class、machine、JNI 入口，以及 ARM64 hook 后端的定义与链接。
- 产物位置：Actions 运行记录的 `shell-apk` artifact，包含 APK、SHA256、包信息、原生库检查及签名检查结果。
- 安装与运行兼容性须在目标设备检查。旧引擎对新 Android 的 ART、隐藏 API 和服务兼容性仍有约束。

`patch.sh` 调用 `patch_startup.py` 和 `patch_arm64.py`，注入 Java 入口与原生架构适配。补丁校验固定源码锚点；已安装的 ARM64 补丁使用 SHA256 清单核验。

启动页在后台加载原生引擎、启动 Provider，并检查应用管理和 Activity 管理服务的 Binder。超过 15 秒或发生异常时显示错误、重试与复制诊断入口。核心初始化失败需重新打开应用；重试不会创建叠加的阻塞线程。

`TestAgent` 提供应用安装/查询、视图树、点击、文本输入及日志接口；`LogRing` 提供进程内环形日志、崩溃钩子及本进程 logcat 读取。这些入口与 Bridge 的设备端通信、被测应用执行、ARM64 文件与动态库重定向，均需设备验证。

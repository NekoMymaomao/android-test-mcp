# 0006 轻量虚拟机 = 进程内虚拟化：不需要宿主无障碍

状态：accepted（修正 v1.1 的形态 C 定位——那只是宿主直连，不是用户要的虚拟机）

## 背景
用户两次纠正：①「如果真实现不了那虚拟机哪来的」——VMOS/光速虚拟机这类产品存在；②「我让你整的这个是虚拟机，哪来的宿主机的无障碍」——虚拟机内部自洽，不应依赖宿主无障碍。

本机取证（2026-11-20 21:4x）：

- `cmd package install`（应用域）：能进到 PackageManager，失败点是 system_server 读不了 fuse/app_data_file 上下文的文件；
- `cmd package install-create --user 0`：过了 user 检查后 NPE——非 shell uid 走不通流式安装；
- `/dev/kvm` 不存在、`/dev/binderfs` 应用域不可读——整机级虚拟化（AVF/QEMU）在本机不可用；
- 本机已有一个 Linux 虚拟机在跑：整个开发环境就是 proot 用户态（`$PREFIX`），proot 机制本身可用。

## 决策
「虚拟机」按 **VirtualApp/Parallel Space 一系（进程内虚拟化）** 落地，而不是 VMOS 的整机 ROM，也不是宿主直连：

- 壳 App 内嵌虚拟化引擎，**被测 app 跑在壳的进程里**；
- 视图树：同进程反射 `Activity.getWindow().getDecorView()`——**不需要无障碍**；
- 输入：同进程 `dispatchTouchEvent`——**不需要 INJECT_EVENTS**；
- 安装：引擎自己解析 APK 装进自己的数据目录——**不需要 pm/Shizuku**；
- 日志：读自己 pid 的 logcat（应用域已验证可读）；
- 画面：壳自己的 VirtualDisplay + SurfaceView。

参照轮子：VirtualApp（asLody）一系的开源实现；VMOS 的整机 ROM 路线记入 roadmap 作为 CI 长线项。

## 后果
- 收益：用户侧零开关——不用开无障碍、不用连 Shizuku；测试闭环全部发生在壳进程内。
- 代价：壳 App 必须编译——全部交给 GitHub Actions（`wf-shell.yml`：clone asLody/VirtualApp 现成 Gradle 工程 + 注入测试插件 + `./gradlew assembleRelease`），本机零编译；首次安装要用户点一次「安装」——这是唯一需要用户的动作。
- 边界：进程内虚拟化对带 native 强校验/多进程的 app 覆盖不全，roadmap 里如实列。

## 备选与否决
- VMOS 整机 ROM：能力最全，但要改 AOSP（binder 换用户态实现），是团队级 CI 项目，不是本机可验证的第一步——列为长线。
- 宿主直连（v1.1 形态 C）：已实现并全绿，但它依赖宿主通道，与用户要的「虚拟机」不符——降级为 fallback 适配层保留。
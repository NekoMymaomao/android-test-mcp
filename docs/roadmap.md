# 已声明未实现（诚实清单）

§12 工具面里，**已登记 53 个**（`schemas/tools.json`），本机 mock 层全部可跑（15 单测 + 45 端到端全绿）。
本表记的是**目标形态（进程内虚拟机壳，ADR-0006）尚未落地**的部分，以及真机 fallback 层因应用域权限拿不到的能力。
每条写清前置与下一步，不假装能调。

## 目标形态：进程内虚拟机壳（主线，未落地）

| 能力 | 目标做法（不需宿主权限） | 当前状态 |
|---|---|---|
| 壳 APK | 同进程虚拟化引擎（参照 VirtualApp 一系）；被测 app 装进壳数据目录 | GitHub Actions 编译（wf-shell.yml，clone 上游现成 Gradle 工程 + 注入插件），本机零编译；CI 骨架已就位，插件源码待补 |
| 视图树 | 同进程反射 `Activity.getWindow().getDecorView()` | 设计定，未实现；不需要无障碍 |
| 点击/输入 | 同进程 `dispatchTouchEvent` / `setText` | 设计定，未实现；不需要 INJECT_EVENTS |
| 安装被测 app | 壳引擎解析 APK 装进自己数据目录 | 设计定，未实现；不需要 pm/Shizuku |
| 画面预览 | 壳自己的 VirtualDisplay + SurfaceView | mock 层 SVG 叠框帧已通；真帧未实现 |
| 日志 | 读自己 pid 的 logcat（应用域已验证可读） | mock 层已通；壳内未接 |

用户侧唯一动作：装壳 APK 时点一次「安装」（应用域流式安装 `install-create` 在非 shell uid 处 NPE，实测）。

## 真机 fallback 层：应用域拿不到的能力（非主线，不影响目标形态）

| 工具 | 现状 | 前置 |
|---|---|---|
| `app_install` / `apk_push` | 语义表未登记；host 层 `cmd package install` 只到「打开文件」就断（system_server 读不了 fuse/app_data_file） | 目标形态里由壳引擎自己安装，绕开 pm |
| `app_grant_permission` / `app_component` | 未登记 | `pm grant` / `am start-activity` 需 shell 域；目标形态里在壳内自授 |
| `screenshot` 真帧 | mock 层通；host 层 `screencap` 返回 Status -1 | 目标形态里由壳 VirtualDisplay 提供 |
| `crash_list` / `crash_get` | 未登记 | 需 tombstone 目录读权限；目标形态里壳可收自己子进程的 crash |
| `trace_capture` / `coverage_report` | 未登记 | 需 perfetto 二进制 + 特权 |
| `net_record` / `net_mock` | 未登记 | 需 mitmproxy + 特权 |

## 已补齐（v0.4–v0.8，全部有断言）

- v0.4：`env_init`（通道自检）、`app_restart`、`storage_gc`、6 个虚拟设备工具。
- v0.5：`log_query`、`case_record`、`env_matrix_run`、`data_seed`、`popup_rules`。
- v0.6：协议层换官方 MCP SDK、YAML 换 js-yaml（ADR-0005）。
- v0.7：`preview_start`/`preview_stop`（SSE 叠框帧）+ 长任务 progress（§6.3）。
- v0.8：`report_get`、`env_reset`、`clock_control`、`feature_flags`、`ui_deeplink`、`ui_push`、`device_camera`、`ui_verify`——§12 可在本机验证的工具面已登记到 53。

## 里程碑（按 ADR-0006 重排）

| 阶段 | 判据 | 状态 |
|---|---|---|
| M0 | bridge/Agent/控制台/mock 闭环 + 工具面 53 + 15/45 全绿 | 完成 |
| M1 | GitHub Actions 编出壳 APK（wf-shell.yml，clone VirtualApp + 注入插件） | CI 骨架就位，插件源码待补 |
| M2 | 壳进程内装一个被测 app + 反射拿 DecorView 树 | 设计定，未实现 |
| M3 | 壳进程内 dispatchTouchEvent 点击 + 状态回读 | 设计定，未实现 |
| M4 | 壳内日志/画面接进 Bridge 控制台 | mock 已通，壳内未接 |
| M5 | 完整引擎（多进程/native 校验兼容）+ 用例 DSL 在壳内跑 | 长线 |

整机 Android 虚拟化（VMOS 类）需改 AOSP binder 为用户态实现，属团队级 CI 项目；本机取证 `/dev/kvm` 不存在、binderfs 应用域不可读，不作为第一步（见 ADR-0006 备选与否决）。
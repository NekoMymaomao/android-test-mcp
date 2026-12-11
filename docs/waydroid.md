# Waydroid 主体测试环境（GitHub Actions）

**全部构建与测试在 GitHub Actions 的 Linux runner 上完成，手机端零编译、零权限开关。**

入口：`.github/workflows/wf-waydroid.yml`（`workflow_dispatch` 或 `v*` tag 触发）。

## 为什么是 Waydroid（取证，非推测）

`wf-waydroid-probe` 在真实 runner（Ubuntu 26.04 / Azure 内核）上实测：

| 项 | 结果 |
|---|---|
| `CONFIG_ANDROID_BINDER_IPC` / `CONFIG_ANDROID_BINDERFS` | `=m`（内核模块形式） |
| `sudo modprobe binder_linux` | OK，`binder_linux 253952 0` |
| `mount -t binder binder /dev/binderfs` | OK，产出 `binder-control` + `features/` |
| `repo.waydro.id` | 可达 |

即 runner 具备 Waydroid 所需的全部内核条件——容器内有完整 binder，pm/am/input/uiautomator/logcat 都是容器内的原生命令，不需要宿主无障碍/Shizuku/adb root。

## Agent 怎么接

`agent/src/adapters/host.mjs` 读环境变量 `WAYDROID_CMD`（如 `sudo waydroid shell`）：

- 有值 → 所有 Android 命令经 `WAYDROID_CMD <bin> <args>` 送进容器；`env_status.form=waydroid`，能力集含 `input:inject` / `ui-tree:uiautomator` / `log:logcat`。
- 无值 → 保持原应用域行为（只读面 + `E_CHANNEL_UNAVAILABLE`），本机 `npm run test` 不受影响。

关键映射（DCUI，无视觉）：

| 工具 | 容器内命令 |
|---|---|
| `ui_dump` | `uiautomator dump /sdcard/...xml` → 解析 XML nodes（bounds `[x1,y1][x2,y2]` → `[x1,y1,x2,y2]`），空树也正常返回 |
| `ui_tap` | `input tap x y` |
| `ui_input` | `input text`（空格转 `%s`） |
| `ui_swipe` | `input swipe x1 y1 x2 y2 ms` |
| `app_state` | `cmd package list packages` |
| `log_read` | `logcat -d -t N` |

## 实测状态（如实，2026-12-11）

**已确证的：**

| 项 | 状态 | 证据 |
|---|---|---|
| runner 内核 binder 模块 | ✅ | `CONFIG_ANDROID_BINDER_IPC=m` / `BINDERFS=m`，`modprobe binder_linux` OK，`mount -t binder` OK |
| Waydroid apt 安装 | ✅ | 官方源 `repo.waydro.id` 可达，`apt install waydroid` 成功 |
| Agent host 适配层（`WAYDROID_CMD`） | ✅ | 本机起 `--host` 正常；CI 起 Agent 成功，`env_status.form=waydroid`、`app_state` 走 `pm list` 返回结构化结果 |
| OTA 元数据 + 镜像下载 + sha256 | ✅ | 一次完整跑下完 system 808MB + vendor 181MB，两个 sha256 与 OTA `id` 完全一致，镜像 2.3G 完整 |
| Node 层回归 | ✅ | 15/15 单测 + 45/45 e2e（CI 上也全绿） |

**未解决的阻塞：**

- `waydroid init` 之后容器始终 `STOPPED`。`ui_tap` 曾在容器停止状态下被误报 `delivered:true`——已修正 `run()` 识别 `container is STOPPED` 为失败并加了容器状态强检（未再复验）。
- 原因尚未定位：为拿 `waydroid log` / `journalctl` / session log 加了诊断步骤，但之后每次跑都卡在镜像下载阶段 10 分钟以上，没能走到诊断输出。最后一轮已取消。
- aria2c 多线程下载尝试失败：SourceForge 对 Range 分段返回 403。
- 我自写的 curl 预下载比 Waydroid 官方 init 下载更慢，已回退。

**结论**：Waydroid 路线在这台 runner 上**具备内核与安装条件、Agent 适配层可用，但容器启动未打通**。不做「已实现」的声明。下一步应拿到 `waydroid init` 的 journal 才能定位 STOPPED 根因——需要一次能顺利走完镜像下载、进入诊断步骤的 CI 运行。

## 下一步
1. 复跑 workflow，优先让镜像下载缓存命中（`waydroid init` 首次下完后把 `/var/lib/waydroid/images` 做 Actions cache），进入诊断步骤拿 journal；
2. 据 journal 修容器启动（常见：`ashmem` 模块缺失、`lxc` 配置、session dbus）；
3. 容器 RUNNING 后验证 ui_dump/ui_tap/log_read 真实闭环，再装被测 APK 跑登录用例。

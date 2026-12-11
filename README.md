# android-test-mcp

轻量 MCP Android App 测试工具。**无视觉优先**：AI 走「视图树文本 → 坐标注入 → 状态回读」，不靠截图识别。**零构建**：Node ≥ 18；协议与解析用官方轮子（MCP SDK + js-yaml，见 [docs/references.md](docs/references.md)）。

架构方向（2026-12 修正）：**进程内虚拟机壳**——被测 app 跑在壳进程里，视图树/点击/安装/日志全在进程内完成，**不依赖宿主无障碍或 Shizuku**；决策与取证见 [ADR-0006](tooling/adr/0006-in-process-vm.md)。v1.1 的宿主直连方案已降级为 fallback 适配层：[docs/架构-v1.1.md](docs/架构-v1.1.md)；最早的容器方案定性结论：[docs/评审-v1.0.md](docs/评审-v1.0.md)；当前未落地清单：[docs/roadmap.md](docs/roadmap.md)。

## 30 秒上手

```bash
npm install --no-bin-links   # 本机 FUSE 需要这个参数；registry 用国内镜像 npmmirror
npm run test    # 单测 15 条 + 端到端 45 条
npm run dev     # Agent(mock) 7801 + 控制台 7800 → 打开 http://127.0.0.1:7800/
npm run probe   # 设备通道矩阵 → docs/evidence/device-capability.json
```

当前 Bridge/Agent/控制台部分是**宿主直连 fallback**；目标形态（进程内虚拟机壳）尚在建设，进度见 [docs/roadmap.md](docs/roadmap.md) 与 [ADR-0006](tooling/adr/0006-in-process-vm.md)。用户无需开无障碍/Shizuku 即可跑上面全部回归（mock 层）。

## 三层，职责单向

```
console/            静态 SPA，只读 /api/*（零构建）
bridge/http.mjs     托管控制台 + 反代 Agent + SSE 事件流
bridge/server.mjs   MCP stdio（协议细节只在这里），tools/call → Agent
agent/              设备侧唯一事实源：能力适配 + 用例执行 + 报告
```

Agent 侧不认识 MCP；Bridge 侧不含测试逻辑；工具面只在 [schemas/tools.json](schemas/tools.json) 定义一次。

## 工具面（53，语义表单一事实源）

`env_status` `env_init` `env_reset` `device_info` `app_state` `app_launch` `app_stop` `app_restart` `app_clear_data` `env_snapshot` `env_rollback`
`ui_dump` `state_snapshot` `ui_tap` `ui_input` `ui_swipe` `ui_verify` `ui_find` `dev_overlay`
`device_key` `device_power` `device_volume` `device_rotate` `device_zoom` `device_network` `device_battery` `device_gps` `device_sensor` `screenshot` `preview_start` `preview_stop` `log_read` `log_query` `log_wait` `perf_report` `metrics`
`file_list` `file_pull` `file_push` `case_list` `case_run` `case_record` `report_get` `env_matrix_run` `data_seed` `feature_flags` `ui_deeplink` `ui_push` `clock_control` `popup_policy` `popup_rules` `storage_gc`

每条都带 `idempotent` / `atomic` / `sideEffects` / `timeoutMs` / `mutatesApp`，`annotations` 由它生成。

## 适配层（两套，同一接口）

| 适配层 | 起法 | 能力 |
|---|---|---|
| mock | `npm run agent` | 全工具面可跑，用于协议/DSL/控制台回归 |
| host | `npm run agent:host` | 只用本机可用的通道（`cmd package list`、`am`、文件），其余返回 `E_CHANNEL_UNAVAILABLE` + 开启路径 |

真实证据：[docs/evidence/device-capability.json](docs/evidence/device-capability.json)（`npm run probe` 生成）。

## 目录

```
agent/src/agent.mjs          Agent HTTP（唯一事实源）
agent/src/adapters/mock.mjs  内存态设备（行为与真机同形）
agent/src/adapters/host.mjs  真机通道（可用即用，不可用如实报）
agent/src/dsl.mjs             js-yaml 解析 + 执行 + 四类断言 + 报告
agent/src/query.mjs           日志查询语言（过滤/正则/时间/traceId/聚类）
agent/src/record.mjs          用例录制（时间线→YAML）
agent/src/matrix.mjs          环境矩阵（locale/深色/密度）
agent/src/popup.mjs           弹窗规则库（匹配/优先级/覆写）
agent/src/gc.mjs              保留策略（数量/天数/字节）
agent/src/virtual.mjs         虚拟设备状态机（网络/电池/GPS/传感器）
bridge/src/server.mjs        MCP stdio（官方 @modelcontextprotocol/sdk）
bridge/src/http.mjs          控制台托管 / 反代 / SSE
bridge/src/registry.mjs · timeline.mjs
console/                     控制台（9 个 Tab，含实时预览）
schemas/tools.json           工具面单一事实源
cases/login.yaml             示例用例（可被 AI 生成）
bridge/test/unit.mjs         15 条单测
bridge/test/e2e.mjs          45 条端到端
tools/probe.mjs · dev.mjs · gen-manifest.mjs
manifest/manifest.json       组件版本 + 语义表 + 哈希（wf-release 用）
docs/ · tooling/adr/ · .github/workflows/
```

## 约定

- 信封 `{ok,data,error}`；错误码 `<域>_<原因>`，带 `hint`（下一步工具与参数）。
- `ui_tap` 必须带 `ui_dump` 的 `transformVersion`，不一致 `E_UI_TRANSFORM_STALE`（ADR-0004）。
- 结果 >32KB 转 `resource_link`，带 `truncated`/`totalBytes`/`summary`。
- 未实现的后端不登记进语义表，列在 [docs/roadmap.md](docs/roadmap.md)。

## 已知边界

- 当前代码是**宿主直连 fallback**（应用域只读面 + mock）：应用域无 `INJECT_EVENTS` / `READ_FRAME_BUFFER`，真机注入/截图在目标形态（进程内虚拟机壳）里由壳进程自己完成，不走宿主通道。
- 目标形态的壳 APK **由 GitHub Actions 编译（`.github/workflows/wf-shell.yml`），本机零编译**：CI clone 上游 asLody/VirtualApp 现成 Gradle 工程 + 注入我们的测试插件，产出签名/调试 APK；装壳时用户点一次「安装」；此后被测 app 的装/跑/点全在壳内。
- 注入类三个动作（tap/input/swipe）均强制 `transformVersion`；DSL 在适配层内调用时不重复校验。
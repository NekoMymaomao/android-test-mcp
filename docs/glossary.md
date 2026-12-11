# 术语表（与实现对齐）

实现里的字段名以本表为准，文档与代码不一致时以代码为事实源并回填本表。

| 术语 | 实现位置 | 含义 |
|---|---|---|
| **Agent** | `agent/src/agent.mjs` | 设备侧 HTTP 服务，测试能力的唯一事实源；不认识 MCP |
| **Adapter（适配层）** | `agent/src/adapters/{mock,host}.mjs` | 同一接口的两套后端：内存态 / 真机通道 |
| **Bridge** | `bridge/src/server.mjs` | MCP stdio 服务，把工具调用翻成 Agent 的 HTTP 信封 |
| **Console** | `console/` + `bridge/src/http.mjs` | 零构建 SPA，托管/反代/SSE 都由 http.mjs 提供 |
| **信封** | 所有 Agent 响应 | `{ ok, data, error }`；错误含 `code` / `message` / `details` / `hint` |
| **transformVersion** | 树与注入接口 | 显示参数版本；旋转/缩放即递增；注入必须带，过期返回 `E_UI_TRANSFORM_STALE` |
| **bounds** | `ui_dump` 节点 | `[x1,y1,x2,y2]` 逻辑坐标，注入坐标与它同域 |
| **displayId** | `ui_dump` 响应 | 虚拟屏标识；注入按该屏自身像素计算 |
| **降级链** | `host.mjs` | 能力不可用即返回 `E_CHANNEL_UNAVAILABLE` + 开启路径，不假装成功 |
| **语义表** | `schemas/tools.json` | 工具面的幂等/原子/副作用/超时/是否改 app 数据 |
| **外置结果** | `server.mjs` | 结果 >32KB 转 `resource_link`，带 `truncated`/`totalBytes`/`summary` |
| **用例 DSL** | `agent/src/dsl.mjs` + `cases/` | YAML 子集（或 JSON）描述步骤与断言，与工具一一映射 |
| **caseRunId** | 用例执行 | 报告文件名的稳定标识 |
| **快照 / 回滚** | `env_snapshot` / `env_rollback` | 会话级（app 状态 + 树 + 页），失败用例自动回滚 |
| **通道** | `device_info.channels` | `accessibility` / `shizuku` / `appDomainCmd` 三档就绪度 |
| **时间线** | `bridge/src/timeline.mjs` | 环形缓冲 500 条，记 MCP 与控制台调用（工具、耗时、结果摘要） |
| **manifest** | `manifest/manifest.json` | 组件版本 + 语义表版本 + 产物哈希 + buildId |
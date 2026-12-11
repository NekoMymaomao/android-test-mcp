# 代码与文档规范（落到本仓）

§14 的规则在本仓怎么执行，每条给出可核对的位置。

| 规则 | 本仓做法 | 核对位置 |
|---|---|---|
| 命名：工具 `snake_case` 动词短语 | 38 个工具全部符合 | `schemas/tools.json` |
| REST 复数名词 + kebab | `/v1/files/list`、`/v1/perf/report`（子资源用单数动作） | `agent/src/agent.mjs` |
| 统一信封 `{ok,data,error}` | Agent 与 Bridge 同一形态 | `agent/src/agent.mjs` / `bridge/src/agent-client.mjs` |
| 错误码 `<域>_<原因>` | `E_UI_TRANSFORM_STALE`、`E_CHANNEL_UNAVAILABLE`、`E_PKG_ARG`… | 各适配层 |
| 时间 ISO-8601 UTC | `new Date().toISOString()` | timeline / 报告 / 日志 |
| 分页 `limit`/`cursor` | `log_read` 返回 `nextCursor` | `agent/src/agent.mjs` |
| 大结果外置 | >32KB 转 `resource_link` | `bridge/src/server.mjs` |
| 字段同名同义 | 工具参数 == REST 字段（语义表里 `http` 落点与 `inputSchema` 同源） | `schemas/tools.json` |
| ShellRunner 统一封装 | `run(bin, args)` 带超时与 maxBuffer，返回 `{rc,out,err}` | `agent/src/adapters/host.mjs` |
| 不静默 catch | 降级必须返回 `E_CHANNEL_UNAVAILABLE` 或 `degraded` 标记 | `host.mjs` |
| 依赖方向单向 | console → http.mjs → agent-client → Agent；Agent 不认识 MCP | 全仓 import 检查 |
| 单文件 ≤ 500 行 | 最长 `agent.mjs` 约 150 行 | `wc -l` |
| 不硬编码魔法数字 | 阈值集中在 `schemas/tools.json`（timeoutMs）与 `virtual.mjs`（范围表） | 同上 |
| 测试分层 | 单测（解析/校验/状态机/GC）+ 端到端（协议+闭环+DSL） | `bridge/test/` |
| 依赖最小化 | 仅两个直依赖（MCP SDK、js-yaml），锁定于 lockfile | `package.json` / ADR-0005 |

## 文档约定

- 每份文档只讲一件事，标题即结论：`docs/架构-v1.1.md`（怎么搭）、`docs/评审-v1.0.md`（原方案哪不行）、`docs/roadmap.md`（还差什么）。
- 代码里出现的行为，文档必须能指到位置；文档里的数字（工具数、测试条数）由 `npm run manifest` 与测试输出对齐。
- ADR 四段固定：背景 / 决策 / 后果 / 备选与否决。

## 提交

Conventional Commits；一个提交一件事；破坏性变更在正文写 `BREAKING CHANGE` 并递增 `toolsetVersion` 主版本。
# 0005 协议与解析用现成轮子：MCP SDK + js-yaml

状态：accepted

## 背景
v0.2–v0.5 期间，MCP 协议层是手写 JSON-RPC（约 120 行），YAML 用自研「子集解析器」（约 90 行）。两者都在跑，但都属于重复造轮子：MCP 有官方 TypeScript SDK，YAML 有 js-yaml。自研部分的隐性成本已经显现——协议版本协商、错误码语义、YAML 边界语法都要自己维护。

用户指令：尽量参照其他项目，减少重复造轮子。

## 决策
- `bridge/src/server.mjs` 改建在 `@modelcontextprotocol/sdk` 之上：`Server` + `StdioServerTransport` + `ListToolsRequestSchema`/`CallToolRequestSchema` 两个 handler；参数校验失败抛 `McpError(ErrorCode.InvalidParams)`（-32602，与原行为一致）。
- `agent/src/dsl.mjs` 的解析换成 `js-yaml` 的 `load`；`record.mjs` 的输出换成 `dump`。自研解析器与手写 emitter 删除。
- 工具面、信封、transformVersion、时间线、大结果外置等自有语义不变——换的是协议与格式层，不是业务层。

## 后果
- 收益：协议升级（progress、cancellation、resources）随 SDK 走；YAML 边界不再自担；e2e 断言不变即证明行为等价。
- 代价：从零依赖变两个直依赖（+传递依赖共 97 包、31MB node_modules）；本机 FUSE 不支持符号链接，安装必须 `--no-bin-links`；CI 需要 `npm ci`。
- 约束：Agent 侧仍不认识 MCP（SDK 只出现在 bridge）；依赖变更必须同步 docs/references.md 与 compliance.md。

## 备选与否决
- 继续自研：能跑，但每轮协议演进都要重啃规范，否。
- 只换 YAML 不换 MCP：一半轮子一半自研，维护面没减多少，否。
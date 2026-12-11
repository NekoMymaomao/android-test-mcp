# 参照的上游项目（少造轮子的比对表）

每个子系统对齐一个成熟实现；对齐的是**语义与字段**，不是抄代码。偏离处写明理由。

| 子系统 | 参照 | 对齐了什么 | 偏离与理由 |
|---|---|---|---|
| MCP 协议层 | [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk)（本仓直依赖） | initialize 协商、tools/list、tools/call、JSON-RPC 错误码（-32602）、resource_link 内容类型 | 无偏离：协议层整体换成官方 SDK，自研 JSON-RPC 已删 |
| 用例 YAML | [js-yaml](https://github.com/eemeli/js-yaml)（本仓直依赖） | 解析与 dump 全走标准 YAML；`cases/login.yaml` 即标准 YAML | 无偏离：自研「YAML 子集解析器」已删 |
| 视图树字段 | Android `uiautomator` dump / [Appium](https://github.com/appium/appium-uiautomator2-server) page source | 节点字段名与其一致：`resource-id(rid)/text/class/bounds/clickable/selected/enabled/content-desc(desc)`；bounds 为 `[x1,y1,x2,y2]` | rid/desc 用短名，信封里同时保留全名映射（glossary） |
| 选择器语义 | Appium `findElement`（id/text/class/desc） | `ui_find` 与 DSL 里 `ui.tap {text:…}` 的匹配规则同源：精确文本，含 desc 兜底 | 未实现 xpath/uiautomator 表达式——文本域够用，需要时再加 |
| 用例 DSL 形态 | [Maestro](https://github.com/mobile-dev/maestro) 的 flow YAML | 步骤-断言两段式、`assert` 可并列、失败自动终止；录制产物可直接人读 | Maestro 有 `runScript` 等执行面能力，本仓 DSL 只映射自家工具，不引入脚本执行 |
| 命令面 | `adb shell`（`cmd package` / `am` / `input` / `screencap`） | host 适配层的命令、参数、错误面与 adb 语义一致（见 docs/evidence/device-capability.json） | 应用域权限不足处返回 `E_CHANNEL_UNAVAILABLE`，不静默 |
| 弹窗处置 | Appium `autoAcceptAlerts` / `autoDismissAlerts` | 「全局覆写 + 规则库」两级；规则动作枚举一致 | 多了 `report_only`/`block` 与规则命中审计（每次处置进响应） |
| 日志游标 | `logcat -T`/`--pid` 语义 | `log_read` 的 cursor 增量与 nextCursor 对齐 adb 的「从某点继续读」 | 查询语言（§8.5）是自家小语法，未照抄 jq——字段面固定，够用 |
| 快照回滚 | Docker 的 layer/快照思想 | 「用例前自动快照、失败自动回滚」的生命周期 | 快照粒度是会话状态（app 数据+显示参数），不是文件系统层 |
| 语义表 | MCP tool annotations + OpenAPI 的 operation metadata | `readOnlyHint/idempotentHint/destructiveHint` 直接用 MCP annotations；幂等/原子/超时是 OpenAPI x-extensibility 风格 | 无偏离 |

## 引入依赖的原则（ADR-0005 之后）

1. 协议与格式解析这类「有规范、有官方实现」的，直接用包，不自研。
2. 设备能力这类「语义跟 adb/无障碍走」的，对齐字段与命令，不引包（没有可引的）。
3. 每引入一个依赖：进 `package.json` + lockfile，进本表，进 compliance 的许可证清单。
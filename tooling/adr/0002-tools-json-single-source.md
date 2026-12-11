# 0002 工具面单一事实源：schemas/tools.json

状态：accepted

## 背景
§14.3 要求 bridge 与 console 共享同一份 schema；§6.5 要求语义表由 CI 生成随 manifest 发布。多写一份就会漂移。

## 决策
工具名、描述、JSON Schema、幂等/原子/副作用/超时/是否改 app 数据、HTTP 落点，全部只写在 `schemas/tools.json`。`bridge/src/registry.mjs` 只读它：`tools/list` 的 `annotations` 由语义表生成，参数校验用同一份 schema。新增工具=加一条记录，不在代码里再写一遍。

## 后果
- 收益：新增/改工具只改一处；manifest 的 `toolCount`/`toolsetVersion` 与运行时同一来源。
- 代价：语义表与后端实现的一致性要靠 e2e 断言（`tools/list` 条数 == 语义表条数，且每条调用可通）。
- 约束：未实现的后端不得登记进语义表（见 docs/roadmap.md），避免「声明了但调不通」。

## 备选与否决
- OpenAPI 生成 TS 类型：本机零编译前提下无生成链，收益小于维护成本。
- 代码里手写工具定义：与 §14.3 反向，直接否。
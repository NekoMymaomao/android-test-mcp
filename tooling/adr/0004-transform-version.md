# 0004 transformVersion 校验：显示变更后拒绝旧坐标

状态：accepted

## 背景
§7.1 要求坐标变换与版本校验，但把「`wm size`/`wm density` 覆盖」错列为异坐标系。实际上 `input` 注入用的就是逻辑坐标，与树 bounds 同域；真正会破坏坐标的只有旋转与宿主/虚拟屏缩放。

## 决策
Agent 维护单一 `transformVersion`；任何改变显示的调用（旋转、density/缩放、虚拟屏尺寸）必须递增。`ui_dump` 返回它，`ui_tap` 必须带上，不一致返回 `E_UI_TRANSFORM_STALE` + `hint: {tool: ui_dump}`。mock 与 host 两套适配层同规则（e2e 用旋转验证）。

## 后果
- 收益：坐标漂移从「点了偏了查半天」变成「一个明确错误码 + 下一步」。
- 代价：客户端每次显示变更后要多一次 `ui_dump`（毫秒级文本，不是截图）。
- 边界：`ui_input`/`ui_swipe` 也走同一坐标域，后续应同样带版本；当前只对 `ui_tap` 强制。

## 备选与否决
- 服务端自动换算旧坐标：需要记住旧矩阵与屏幕关系，容易在连续变更下算错；拒绝重取更简单可靠。
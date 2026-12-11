# 0003 控制台零构建：静态 SPA 而非 Vue+Vite

状态：accepted（v1.1 修订 §11.2 的技术选型）

## 背景
§11.2 选 Vue 3 + Vite + TS。本机没有构建链（不允许本地编译），且目标是「今天就能在设备上看到界面」。引入 vite 需要 npm install 上百 MB 依赖并跑一次构建。

## 决策
`console/` 用原生 ES modules + 一个 `app.js` + 一个 `style.css`，由 `bridge/src/http.mjs` 直接托管；数据只来自 `/api/*`（反代 Agent），不引入任何前端依赖。事件流用 SSE（`/api/events`），非 WS。

## 后果
- 收益：零安装、零构建；改一行刷新即生效；控制台随 bridge 分发，无需 CI 产出静态包。
- 代价：没有组件化与类型检查；页面多了会堆在一个文件里（当前 8 个 Tab、约 200 行）。
- 退出条件：当 Tab 数 > 12 或需要复杂状态管理时，再评估迁移到 Vue（需 CI 出静态资源）。

## 备选与否决
- Vue+Vite：本机装不下构建链，收益是工程性而非能力性，暂否。
- WebSocket：SSE 单向足够（日志/时间线都是 server→client），且零依赖，否 WS。
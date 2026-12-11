# 排障

按症状查。每条都来自本机实际踩到的错误，不是通用建议。

| 症状 | 原因 | 处置 |
|---|---|---|
| `Error: listen EADDRINUSE 127.0.0.1:7801` | 上一次 Agent 没退干净 | `pkill -f "agent.mjs"` 后重起；或换 `--port` |
| `bad ELF magic` / 子进程起不来 | 本机 `process.execPath` 是 `/apex/.../linker64`，不是 node | 用 `node`（或 `DSH_NODE_BIN`）而不是 `process.execPath` 起子进程 |
| 写 `/tmp/xxx.pid` 报 `Permission denied` | 本机没有可写 /tmp | 临时文件放工作区，别放 /tmp |
| `E_UI_TRANSFORM_STALE` | 显示参数（旋转/缩放）变了，树是旧的 | 重新 `ui_dump` 拿新 `transformVersion`，再 `ui_tap` |
| `E_CHANNEL_UNAVAILABLE` | 该能力需要无障碍或 Shizuku | 看错误里 `details.enable` 的开启路径；开完跑 `npm run probe` |
| `ui_dump` 返回空树 | 没渲染首帧 / 当前屏无窗口 | 等 500ms 重取；仍空则看是否在前台 |
| 输入乱码或丢字 | IME 非测试 IME，联想参与 | 固定 IME + `mode: replace` 清空后再输入 |
| 安装失败 | 应用域没有 INSTALL_PACKAGES | 用 Shizuku/root 通道；`cmd package install` 在应用域只到「打开文件」就断 |
| `Can't find service: window` | 应用域不能被允许查该服务 | 属预期，改走无障碍树 |
| `screencap: Status -1` | 缺 READ_FRAME_BUFFER | 用 Shizuku 截图或 MediaProjection |
| 控制台白屏 | `http.mjs` 没起来或端口不对 | 看 `npm run dev` 的 console 行；确认 `--agent-url` 指向活着的 Agent |
| 用例 failed 但步骤全 PASS | 断言没过 | 报告里 `asserts[].ok=false` 的那条；`log.match {absent:true}` 对 E 级日志敏感 |
| 报告 404 | `--reports` 目录与 Agent cwd 不一致 | Agent 的 cwd 是仓根，报告在 `reports/` |
| MCP 客户端连上但工具报错 | 客户端与 Agent 版本不一致 | 跑 `npm run manifest`，核对 `toolsetVersion` 与语义表 |

## 查看现场

```bash
npm run probe            # 通道矩阵，写 evidence JSON
node bridge/test/e2e.mjs # 端到端，最快的回归
cat reports/<caseRunId>.json | head -40
```
# Quickstart（本机，零编译——所有构建在 GitHub Actions）

前提：Node ≥ 18。不需要 Android SDK、不需要 root、不需要 PC。

## 起全套

```bash
cd android-test-mcp
npm run dev            # Agent(mock) 7801 + 控制台 7800
npm run dev:host       # 换成真机适配层（只用本机可用的通道）
npm run e2e            # 端到端 16 条断言
npm run probe          # 设备通道矩阵 → docs/evidence/device-capability.json
```

打开 `http://127.0.0.1:7800/`：总览 / 日志 / 视图树 / 侧栏 / 用例 / 文件 / 性能 / AI 时间线。

## 接 MCP 客户端

```json
{
  "mcpServers": {
    "android-test": {
      "command": "node",
      "args": ["<repo>/bridge/src/server.mjs", "--agent-url", "http://127.0.0.1:7801"]
    }
  }
}
```

工具 29 个，语义表在 `schemas/tools.json`（幂等/原子/副作用/超时/是否改 app 数据）。

## 真机通道（要开一次，之后 probe 复验）

| 通道 | 开法 | 解锁什么 |
|---|---|---|
| 无障碍 | 系统设置 → 无障碍 → DeepCode 设备控制 | 视图树、点击、文本输入（无视觉闭环的全部） |
| Shizuku | 壳设置页 → 手机控制 → 连接 Shizuku | 特权 shell、原图截图、虚拟屏建屏、settings 写入 |

两样都没开时：`cmd package list`、`am start`、文件读写可用；树/点击/截图返回 `E_CHANNEL_UNAVAILABLE` 并带 `hint.enable` 的开启路径——不会假装成功。

## 验证清单（对应 §18.1 的裁剪版）

| 步骤 | 期望 |
|---|---|
| `npm run e2e` | 16/16 通过 |
| 控制台总览 | 显示 form=C、通道表 |
| 视图树页点一行 | 注入 tap，回显 hit 的 rid（transformVersion 过期会报 E_UI_TRANSFORM_STALE） |
| 侧栏点「旋转」 | transformVersion +1，再点树提示重取 |
| 用例页跑 login.yaml | state=passed，出 HTML 报告 |
| AI 时间线 | 有本轮 MCP 与控制台调用记录 |
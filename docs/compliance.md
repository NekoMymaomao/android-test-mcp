# 第三方组件与合规

## 运行时依赖

两个直依赖（ADR-0005），其余全用 Node 内置模块；控制台仍是原生 ES modules、零前端依赖。

| 依赖 | 版本 | 许可证 | 用在哪 |
|---|---|---|---|
| `@modelcontextprotocol/sdk` | lockfile 锁定 | MIT | bridge 协议层 |
| `js-yaml` | lockfile 锁定 | MIT | 用例解析与录制输出 |

| 产物 | 涉及组件 | 许可证 |
|---|---|---|
| agent / tools | Node 标准库 | MIT（Node 项目） |
| console | 浏览器原生 API | — |
| 设备通道 | Android 系统二进制（`cmd`/`am`/`logcat` 等），仅调用不打包 | AOSP Apache-2.0 |

- 依赖锁定在 `package-lock.json`；本机（FUSE 文件系统）安装须 `npm install --no-bin-links`，CI 用 `npm ci`。
- 无 GPL/AGPL 传染面；新增依赖必须先进 docs/references.md 与本表。

## 参考的规范与文档

- Model Context Protocol 2025-06-18（progress / resources / resource_link / tool annotations）
- Android Open Source Project：`/system/etc/init/servicemanager.rc`、`binderfs`、`cmd package` 行为
- 均只作行为依据，不复制代码。

## 数据与隐私

- 运行数据全部留在本机：`reports/`、`docs/evidence/`、进程内存。
- 不上传任何日志、截图或设备信息；无网络外呼（除本机回环端口 7800/7801）。
- `tools/probe.mjs` 只读本机状态，写入 `docs/evidence/device-capability.json`。

## 保留与清理

`storage_gc` 工具按数量/天数/字节三种策略取先到者淘汰，只处理指定目录下的普通文件，不递归、不删目录、不碰符号链接。默认策略写在调用方（控制台或 CI），不硬编码在代码里。
# 版本治理

## 版本维度

| 对象 | 版本 | 位置 | 递增时机 |
|---|---|---|---|
| 组件（bridge/agent/console） | `package.json.version`（SemVer） | 仓根 | 行为变更 |
| 工具集 | `toolsetVersion` | `schemas/tools.json` | 工具增删改名 |
| REST 路径 | `/v1` | 所有路由 | 破坏性变更 |
| 用例 DSL | 无版本字段（YAML 子集，向后兼容为主） | `agent/src/dsl.mjs` | 语法新增步骤/断言时在此说明 |
| manifest 结构 | `manifestSchemaVersion` | `manifest/manifest.json` | 字段结构变化 |

## 锁定与可复现

- `manifest.json` 记录每个产物的 `version + sha256 + buildId`，`tools/gen-manifest.mjs` 生成，CI 与本地同一逻辑。
- 依赖锁定：`package-lock.json` + CI `npm ci`；新增依赖必须走 ADR（见 ADR-0005）并登记 docs/references.md。
- CI 固定 Node 20（`wf-ci.yml` / `wf-release.yml`）。

## 兼容承诺

- Bridge 与 Agent 同主版本内向前兼容：新增工具只加不改，改名/删除走 `toolsetVersion` 主版本递增。
- 报告与用例文件格式只做加法；旧报告仍可读。

## 发布流程

```
改代码 → npm run test（单测 + 端到端全绿）
      → npm run manifest
      → tag v<semver>
      → wf-release：再跑 test、打包源码、附 manifest 与 sha256
```

## 当前版本

`package.json 0.8.0` · `toolsetVersion 0.8.0` · 52 个工具 · manifestSchemaVersion 1。
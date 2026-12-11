#!/usr/bin/env node
// tools/gen-manifest.mjs —— 产物清单（§13.1/§22.2）：把组件版本、工具语义表、产物哈希锁在一起。
// 只读仓内文件，不联网；CI 与本地同一份逻辑。
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const ROOT = process.cwd()
const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
const spec = JSON.parse(await readFile(join(ROOT, 'schemas/tools.json'), 'utf8'))
const env = process.env

const sha256 = async (p) => {
  try {
    const buf = await readFile(p)
    return createHash('sha256').update(buf).digest('hex')
  } catch {
    return null
  }
}

const artifacts = [
  { component: 'bridge', version: pkg.version, path: 'bridge/src/server.mjs', sha256: await sha256(join(ROOT, 'bridge/src/server.mjs')) },
  { component: 'agent', version: pkg.version, path: 'agent/src/agent.mjs', sha256: await sha256(join(ROOT, 'agent/src/agent.mjs')) },
  { component: 'console', version: pkg.version, path: 'console/index.html', sha256: await sha256(join(ROOT, 'console/index.html')) },
  { component: 'tools-schema', version: spec.toolsetVersion, path: 'schemas/tools.json', sha256: await sha256(join(ROOT, 'schemas/tools.json')) },
]

const manifest = {
  manifestSchemaVersion: 1,
  toolsetVersion: spec.toolsetVersion,
  generatedAt: new Date().toISOString(),
  buildId: env.GITHUB_SHA || env.DSH_BUILD_ID || 'local',
  toolCount: spec.tools.length,
  artifacts,
  note: '壳 APK 未纳入：本机零编译（评审 F1/F2 已否定容器内运行），壳 APK 由后续 CI 用 Android SDK 产出后再登记。',
}

const out = join(ROOT, 'manifest/manifest.json')
await mkdir(join(ROOT, 'manifest'), { recursive: true })
await writeFile(out, JSON.stringify(manifest, null, 2) + '\n')
const st = await stat(out)
console.log(`manifest 写入 ${out}（${st.size} 字节，${artifacts.length} 个产物，${spec.tools.length} 个工具）`)
// agent/src/gc.mjs —— 存储保留策略（§10.7）：按数量/天数/字节三者取先到者淘汰。
// 只动调用方指定目录下的普通文件，不递归、不删目录、不动符号链接。
import { readdir, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'

export async function gc({ dir = 'reports', maxFiles = 200, maxDays = 14, maxBytes = 64 * 1024 * 1024 } = {}) {
  let names = []
  try {
    names = await readdir(dir)
  } catch {
    return { dir, scanned: 0, deleted: [], bytesFreed: 0, note: '目录不存在，无事可做' }
  }
  const entries = []
  for (const name of names) {
    const p = join(dir, name)
    const st = await stat(p).catch(() => null)
    if (!st || !st.isFile()) continue
    entries.push({ name, path: p, size: st.size, mtimeMs: st.mtimeMs })
  }
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs) // 新的在前，保留

  const now = Date.now()
  const keep = []
  const drop = []
  let totalBytes = 0
  for (const [i, e] of entries.entries()) {
    const tooOld = now - e.mtimeMs > maxDays * 86_400_000
    const tooMany = i >= maxFiles
    const tooBig = totalBytes + e.size > maxBytes
    if (tooOld || tooMany || tooBig) drop.push({ ...e, reason: tooOld ? 'age' : tooMany ? 'count' : 'bytes' })
    else { keep.push(e); totalBytes += e.size }
  }

  let bytesFreed = 0
  const deleted = []
  for (const d of drop) {
    try {
      await unlink(d.path)
      bytesFreed += d.size
      deleted.push({ name: d.name, size: d.size, reason: d.reason })
    } catch (err) {
      deleted.push({ name: d.name, error: err.message })
    }
  }
  return { dir, scanned: entries.length, kept: keep.length, deleted, bytesFreed, limits: { maxFiles, maxDays, maxBytes } }
}
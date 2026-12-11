// bridge/src/timeline.mjs —— AI 调用时间线（§11.2 可审计）：环形缓冲，进程内即可。
const MAX = 500
const rows = []
export function record(entry) {
  rows.push({ ts: new Date().toISOString(), ...entry })
  if (rows.length > MAX) rows.splice(0, rows.length - MAX)
}
export function list(limit = 100) {
  return rows.slice(-limit).reverse()
}
export function stats() {
  const byTool = {}
  for (const r of rows) byTool[r.tool] = (byTool[r.tool] || 0) + 1
  return { total: rows.length, errors: rows.filter((r) => r.ok === false).length, byTool }
}
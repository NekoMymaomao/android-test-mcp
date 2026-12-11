// agent/src/query.mjs —— §8.5 日志查询语言：字段过滤、正则、时间范围、traceId 关联、错误聚类。
const toMs = (v) => (typeof v === 'number' ? v : Date.parse(v))

export function queryLogs(entries, q = {}) {
  const re = q.pattern ? new RegExp(q.pattern, q.caseInsensitive ? 'i' : '') : null
  const from = q.since ? toMs(q.since) : -Infinity
  const until = q.until ? toMs(q.until) : Infinity
  const levels = q.level ? String(q.level).split(',') : null
  const matched = entries.filter((e) => {
    if (levels && !levels.includes(e.level)) return false
    if (q.tag && e.tag !== q.tag) return false
    if (q.traceId && e.traceId !== q.traceId) return false
    if (re && !re.test(e.msg)) return false
    const ts = toMs(e.ts)
    if (!(ts >= from && ts <= until)) return false
    return true
  })
  const limit = Number(q.limit || 100)
  return {
    matched: matched.length,
    total: entries.length,
    entries: matched.slice(-limit),
    clusters: q.cluster ? clusterise(matched) : [],
    query: { level: q.level || null, tag: q.tag || null, pattern: q.pattern || null, since: q.since || null, until: q.until || null, traceId: q.traceId || null },
  }
}

/** 错误聚类：把数字/十六进制/地址归一化后按指纹聚合，取最先与最后时间。 */
function clusterise(rows) {
  const map = new Map()
  for (const r of rows) {
    const fp = String(r.msg)
      .replace(/0x[0-9a-f]+/gi, '0x#')
      .replace(/\b\d+(\.\d+)?\b/g, '#')
      .trim()
      .slice(0, 120)
    const c = map.get(fp) || { fingerprint: fp, count: 0, levels: {}, first: r.ts, last: r.ts, sample: r.msg, tags: new Set() }
    c.count++
    c.levels[r.level] = (c.levels[r.level] || 0) + 1
    c.tags.add(r.tag)
    if (toMs(r.ts) < toMs(c.first)) c.first = r.ts
    if (toMs(r.ts) > toMs(c.last)) c.last = r.ts
    map.set(fp, c)
  }
  return [...map.values()]
    .map((c) => ({ ...c, tags: [...c.tags] }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20)
}
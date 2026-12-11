#!/usr/bin/env node
// bridge/src/http.mjs —— 控制台托管 + Agent 反代 + SSE 事件流（§11）。
// 静态资源来自 console/，API 前缀 /api/* 反代到 Agent 的 /v1/*，不含业务逻辑。
import http from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { join, extname, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as timeline from './timeline.mjs'

const argv = process.argv.slice(2)
const argOf = (k, d) => { const i = argv.indexOf(k); return i > -1 && argv[i + 1] ? argv[i + 1] : d }
const PORT = Number(argOf('--port', '7800'))
const AGENT_URL = argOf('--agent-url', process.env.AGENT_URL || 'http://127.0.0.1:7801')
const ROOT = fileURLToPath(new URL('../../console/', import.meta.url))
const REPORTS = argOf('--reports', 'reports')
const HOST = argOf('--host', '127.0.0.1')

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' }

const send = (res, status, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(status, { 'content-type': type, 'access-control-allow-origin': '*', 'cache-control': 'no-store' })
  res.end(body)
}
const envelope = (e) => ({ ok: false, data: null, error: { code: e.code || 'E_BRIDGE', message: e.message, details: e.details } })

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  try {
    // SSE：实时预览推帧（帧源是 Agent 的 /v1/preview/frame）
    if (url.pathname === '/api/preview') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'access-control-allow-origin': '*' })
      const tick = async () => {
        try {
          const r = await fetch(`${AGENT_URL}/v1/preview/frame`, { signal: AbortSignal.timeout(3000) }).then((x) => x.json())
          if (r.ok && r.data.active) res.write(`event: frame\ndata: ${JSON.stringify(r.data)}\n\n`)
          else res.write(`event: paused\ndata: ${JSON.stringify({ active: false })}\n\n`)
        } catch {
          res.write(`event: ping\ndata: ${Date.now()}\n\n`)
        }
      }
      await tick()
      const iv = setInterval(tick, 800)
      req.on('close', () => clearInterval(iv))
      return
    }

    // 反代：/api/x -> {agent}/v1/x
    if (url.pathname.startsWith('/api/')) {
      const t0 = Date.now()
      const path = url.pathname.replace(/^\/api/, '/v1')
      if (path === '/v1/timeline') return send(res, 200, JSON.stringify({ ok: true, data: { entries: timeline.list(Number(url.searchParams.get('limit') || 100)), stats: timeline.stats() }, error: null }))
      if (path.startsWith('/v1/reports/')) {
        const file = join(REPORTS, normalize(url.pathname.split('/').pop()))
        const body = await readFile(file)
        return send(res, 200, body, file.endsWith('.html') ? MIME['.html'] : MIME['.json'])
      }
      let body
      if (req.method === 'POST') {
        const chunks = []
        for await (const c of req) chunks.push(c)
        body = chunks.length ? Buffer.concat(chunks) : undefined
      }
      const r = await fetch(AGENT_URL + path + (url.search || ''), {
        method: req.method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body,
        signal: AbortSignal.timeout(65_000),
      })
      const text = await r.text()
      timeline.record({ tool: path.replace('/v1/', 'api:'), ok: r.ok, ms: Date.now() - t0, summary: text.slice(0, 160), source: 'console' })
      return send(res, r.status, text)
    }

    // SSE：日志与时间线的实时推送
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'access-control-allow-origin': '*' })
      let cursor = '0'
      const tick = async () => {
        try {
          const [l, t] = await Promise.all([
            fetch(`${AGENT_URL}/v1/log/read?cursor=${cursor}&limit=50`, { signal: AbortSignal.timeout(3000) }).then((x) => x.json()),
            Promise.resolve({ ok: true, data: { entries: timeline.list(5) } }),
          ])
          if (l.ok) {
            cursor = l.data.nextCursor
            if (l.data.entries.length) res.write(`event: logs\ndata: ${JSON.stringify(l.data.entries)}\n\n`)
          }
          res.write(`event: timeline\ndata: ${JSON.stringify(t.data.entries)}\n\n`)
        } catch {
          res.write(`event: ping\ndata: ${Date.now()}\n\n`)
        }
      }
      await tick()
      const iv = setInterval(tick, 1500)
      req.on('close', () => clearInterval(iv))
      return
    }

    // 静态资源
    const rel = url.pathname === '/' ? 'index.html' : normalize(url.pathname).replace(/^(\.\.[/\\])+/, '')
    const file = join(ROOT, rel)
    if (!file.startsWith(ROOT)) return send(res, 403, JSON.stringify(envelope({ code: 'E_PATH', message: '越界路径' })))
    const st = await stat(file).catch(() => null)
    if (!st || !st.isFile()) return send(res, 404, JSON.stringify(envelope({ code: 'E_NOT_FOUND', message: url.pathname })))
    const body = await readFile(file)
    return send(res, 200, body, MIME[extname(file)] || 'application/octet-stream')
  } catch (e) {
    return send(res, 500, JSON.stringify(envelope(e)))
  }
})

server.listen(PORT, HOST, () => console.log(`控制台 http://${HOST}:${PORT}/  （Agent ${AGENT_URL}）`))
export { server }
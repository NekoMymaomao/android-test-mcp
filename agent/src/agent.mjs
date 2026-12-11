#!/usr/bin/env node
// agent/src/agent.mjs —— 设备侧 Agent（HTTP，唯一事实源）。不认识 MCP。
// 用法：node agent/src/agent.mjs --mock|--host [--port 7801]
import http from 'node:http'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createMockAdapter, httpError } from './adapters/mock.mjs'
import { createHostAdapter } from './adapters/host.mjs'
import { loadCase, runCase, reportHtml } from './dsl.mjs'
import { gc } from './gc.mjs'
import { createPreviewRegistry } from './preview.mjs'
import { queryLogs } from './query.mjs'
import { createRecorder } from './record.mjs'
import { runMatrix, DEFAULT_MATRIX } from './matrix.mjs'
import { DEFAULT_RULES, ACTIONS, compileRules, decide, validateRules } from './popup.mjs'

const recorder = createRecorder()
const preview = createPreviewRegistry()
let popupState = { rules: DEFAULT_RULES, override: null }

const argv = process.argv.slice(2)
const argOf = (k, d) => { const i = argv.indexOf(k); return i > -1 && argv[i + 1] ? argv[i + 1] : d }
const ADAPTER = argv.includes('--host') ? 'host' : 'mock'
const PORT = Number(argOf('--port', '7801'))
const REPORTS = argOf('--reports', 'reports')
const adapter = ADAPTER === 'host' ? createHostAdapter() : createMockAdapter()

const metrics = { requests: 0, errors: 0, startedAt: Date.now() }

const ROUTES = [
  ['GET', '/v1/env/status', (q) => adapter.envStatus(q)],
  ['GET', '/v1/device', () => adapter.deviceInfo()],
  ['GET', '/v1/app/state', (q) => adapter.appState(q)],
  ['POST', '/v1/app/launch', async (b) => {
    const r = await adapter.appLaunch(b)
    const d = decide(compileRules(popupState.rules), r.popup, { pkg: b.pkg })
    const action = popupState.override || d.action
    const applied = String(action).startsWith('auto_')
    const needsHuman = action === 'report_only' || action === 'block'
    if (applied) await Promise.resolve(adapter.dismissPopup({ action })).catch(() => null)
    if (recorder.status().recording) recorder.note('app.launch', { pkg: b.pkg })
    return { ...r, popupHandled: { ...d, action, applied, needsHuman } }
  }],
  ['POST', '/v1/app/stop', (b) => adapter.appStop(b)],
  ['POST', '/v1/app/clear', (b) => adapter.appClear(b)],
  ['GET', '/v1/ui/tree', (q) => adapter.uiTree({ compact: q.compact !== 'false' })],
  ['GET', '/v1/state/snapshot', async (q) => {
    const [tree, app, logs] = await Promise.all([
      adapter.uiTree({ compact: true }),
      adapter.appState(q),
      adapter.logRead({ cursor: '0', limit: Number(q.logLimit || 20) }),
    ])
    const errors = logs.entries.filter((e) => /^(E|W)$/.test(e.level)).slice(-Number(q.logLimit || 20))
    return { transformVersion: tree.transformVersion, page: tree.page, nodes: tree.nodes.filter((n) => n.clickable || n.text || n.rid), app, errors, metrics: adapter.metrics ? await adapter.metrics() : null }
  }],
  ['GET', '/v1/ui/verify', async (q) => {
    const tree = await adapter.uiTree({ compact: false })
    const node = tree.nodes.find((n) => n.rid === q.rid)
    if (!node) throw Object.assign(new Error('节点不存在 ' + q.rid), { code: 'E_UI_NOT_FOUND' })
    const checks = {}
    if (q.expectSelected !== undefined) checks.selected = node.selected === (q.expectSelected === 'true')
    if (q.expectText !== undefined) checks.text = node.text === q.expectText
    return { rid: q.rid, checks, ok: Object.values(checks).every(Boolean), transformVersion: tree.transformVersion }
  }],
  ['POST', '/v1/ui/tap', async (b) => {
    const r = await guardVersion(b, () => adapter.uiTap(b))
    if (recorder.status().recording) {
      const tree = await adapter.uiTree({ compact: false })
      const n = tree.nodes.find((x) => b.x >= x.bounds[0] && b.x <= x.bounds[2] && b.y >= x.bounds[1] && b.y <= x.bounds[3])
      recorder.note('ui.tap', n ? { text: n.text || n.desc || n.rid } : { rid: r?.hit?.rid || null })
    }
    return r
  }],
  ['POST', '/v1/ui/input', async (b) => {
    const r = await guardVersion(b, () => adapter.uiInput(b))
    if (recorder.status().recording) recorder.note('ui.input', { text: b.text, mode: b.mode || 'replace' })
    return r
  }],
  ['POST', '/v1/ui/swipe', (b) => guardVersion(b, () => adapter.uiSwipe(b))],
  ['GET', '/v1/ui/find', (q) => adapter.uiFind(q)],
  ['GET', '/v1/log/read', (q) => adapter.logRead(q)],
  ['GET', '/v1/log/wait', (q) => adapter.logWait(q)],
  ['GET', '/v1/screen/shot', (q) => adapter.screenshot({ overlayBounds: q.overlayBounds === 'true' })],
  ['POST', '/v1/dev/overlay', (b) => adapter.devOverlay(b)],
  ['POST', '/v1/device/key', (b) => adapter.deviceKey(b)],
  ['POST', '/v1/device/rotate', (b) => adapter.deviceRotate(b)],
  ['POST', '/v1/device/zoom', (b) => adapter.deviceZoom(b)],
  ['POST', '/v1/env/snapshot', (b) => adapter.snapshot(b)],
  ['POST', '/v1/env/rollback', (b) => adapter.rollback(b)],
  ['GET', '/v1/files/list', (q) => adapter.filesList(q)],
  ['GET', '/v1/files/get', (q) => adapter.fileGet(q)],
  ['POST', '/v1/files/put', (b) => adapter.filePut(b)],
  ['GET', '/v1/perf/report', () => adapter.perfReport()],
  ['GET', '/v1/metrics', () => adapter.metrics()],
  ['GET', '/v1/case/list', () => listCases()],
  ['POST', '/v1/case/run', (b) => runCaseApi(b)],
  ['POST', '/v1/popup/policy', (b) => adapter.popupPolicy(b)],
  ['POST', '/v1/env/init', () => envInit()],
  ['POST', '/v1/app/restart', async (b) => { await adapter.appStop({ pkg: b.pkg }); return adapter.appLaunch({ pkg: b.pkg }) }],
  ['POST', '/v1/storage/gc', (b) => gc(b)],
  ['GET', '/v1/report/get', async (q) => {
    const id = String(q.caseRunId || '').replace(/[/\\]/g, '')
    if (!id) throw httpError('E_REPORT_ARG', 'caseRunId 必填')
    const { readFile } = await import('node:fs/promises')
    const json = await readFile(join(REPORTS, `${id}.json`), 'utf8').catch(() => null)
    if (!json) throw httpError('E_REPORT_NOT_FOUND', `报告不存在 ${id}`, { caseRunId: id })
    return { caseRunId: id, report: JSON.parse(json), htmlPath: `${id}.html` }
  }],
  ['POST', '/v1/env/reset', () => adapter.reset()],
  ['GET', '/v1/clock', () => adapter.clockGet()],
  ['POST', '/v1/clock', (b) => adapter.clockSet(b)],
  ['GET', '/v1/flags', () => adapter.flagsGet()],
  ['POST', '/v1/flags', (b) => adapter.flagsSet(b)],
  ['POST', '/v1/ui/deeplink', (b) => adapter.deeplink(b)],
  ['POST', '/v1/ui/push', (b) => adapter.push(b)],
  ['POST', '/v1/device/camera', () => adapter.camera()],
  ['POST', '/v1/preview/start', (b) => preview.start(b)],
  ['POST', '/v1/preview/stop', () => preview.stop()],
  ['GET', '/v1/preview/frame', async (q) => {
    const f = await adapter.previewFrame({ overlayBounds: q.overlayBounds !== 'false' })
    return { active: preview.is_active(), fps: preview.is_active() ? 2 : 0, ...f, frames: preview.is_active() ? preview.count() : undefined }
  }],
  ['GET', '/v1/log/query', async (q) => {
    const buf = await adapter.logRead({ cursor: '0', limit: 100000 })
    return queryLogs(buf.entries, q)
  }],
  ['POST', '/v1/case/record', (b) => {
    if (b.action === 'start') return recorder.start({ name: b.name, pkg: b.pkg })
    if (b.action === 'status' || b.action === undefined) return recorder.status()
    if (b.action === 'stop') return recorder.stop({ includeAssert: b.includeAssert !== false })
    throw httpError('E_CASE_RECORD', `未知 action ${b.action}`, { valid: ['start', 'stop', 'status'] })
  }],
  ['POST', '/v1/case/matrix', async (b) => {
    const cs = b.inline || await loadCase(join('cases', b.path))
    return runMatrix(adapter, cs, { variants: b.variants || DEFAULT_MATRIX, matrixId: b.matrixId })
  }],
  ['POST', '/v1/data/seed', async (b) => adapter.seed(b)],
  ['POST', '/v1/popup/rules', (b) => {
    if (b.rules) {
      const v = validateRules(b.rules)
      if (!v.ok) throw httpError('E_POPUP_RULES', v.errors.join('; '), v)
      popupState.rules = b.rules
    }
    if (b.action) {
      if (!ACTIONS.includes(b.action)) throw httpError('E_POPUP_ACTION', `动作只能是 ${ACTIONS.join('/')}`)
      popupState.override = b.action === 'report_only' ? null : b.action
    }
    return { rules: popupState.rules.length, override: popupState.override, actions: ACTIONS }
  }],
  ['GET', '/v1/device/state', (q) => adapter.deviceState({ domain: q.domain })],
  ['POST', '/v1/device/state', (b) => adapter.deviceSet({ domain: b.domain, patch: b.patch })],
  ['POST', '/v1/device/network', (b) => adapter.deviceSet({ domain: 'network', patch: b })],
  ['POST', '/v1/device/battery', (b) => adapter.deviceSet({ domain: 'battery', patch: b })],
  ['POST', '/v1/device/gps', (b) => adapter.deviceSet({ domain: 'gps', patch: b })],
  ['POST', '/v1/device/sensor', (b) => adapter.deviceSet({ domain: 'sensor', patch: b })],
  ['POST', '/v1/device/power', async (b) => { const r = await adapter.deviceKey({ key: 'power', long: !!b.long }); return { ...r, long: !!b.long } }],
  ['POST', '/v1/device/volume', (b) => adapter.deviceVolume(b)],
]

/** ADR-0004：注入类动作必须带当前 transformVersion，过期即拒。 */
async function guardVersion(body, fn) {
  const tv = typeof adapter.transformVersion === 'function' ? await adapter.transformVersion() : undefined
  if (tv !== undefined && body.transformVersion !== tv) {
    throw httpError('E_UI_TRANSFORM_STALE', 'transformVersion 已过期，重新 ui_dump', { expected: tv, got: body.transformVersion })
  }
  return fn()
}

/** env_init 在 v1.1 里退化为通道自检：逐条给出可用/不可用与开启路径。 */
async function envInit() {
  const [dev, env] = await Promise.all([adapter.deviceInfo(), adapter.envStatus()])
  const ch = dev.channels || {}
  const checks = [
    { name: 'accessibility', ok: ch.accessibility === 'ready', detail: ch.accessibility, enable: '系统设置 → 无障碍 → DeepCode 设备控制' },
    { name: 'shizuku', ok: ch.shizuku === 'ready' || ch.shizuku === 'mock', detail: ch.shizuku, enable: '壳设置页 → 手机控制 → 连接 Shizuku' },
    { name: 'appDomainCmd', ok: (ch.appDomainCmd || 'ready') === 'ready', detail: ch.appDomainCmd || 'ready', enable: '无需开启（只读面）' },
  ]
  return { state: checks.every((c) => c.ok) ? 'ready' : 'partial', form: env.form, checks, degraded: env.degraded || [] }
}

async function listCases() {
  try {
    const { readdir } = await import('node:fs/promises')
    const files = (await readdir('cases')).filter((f) => /\.(ya?ml|json)$/.test(f))
    return { cases: files }
  } catch {
    return { cases: [] }
  }
}

async function runCaseApi(b) {
  const path = b.path ? join('cases', b.path) : b.inline ? null : null
  const cs = b.inline ? b.inline : await loadCase(path)
  const r = await runCase(adapter, cs, { id: b.caseRunId })
  const out = join(REPORTS, `${r.caseRunId}.json`)
  await mkdir(REPORTS, { recursive: true })
  await writeFile(out, JSON.stringify(r, null, 2))
  await writeFile(out.replace(/\.json$/, '.html'), reportHtml(r))
  return { ...r, reportPath: out, reportHtmlPath: out.replace(/\.json$/, '.html') }
}

const ok = (data) => ({ ok: true, data, error: null })
const err = (e) => ({ ok: false, data: null, error: { code: e.code || 'E_AGENT', message: e.message || String(e), details: e.details } })

const server = http.createServer(async (req, res) => {
  metrics.requests++
  const url = new URL(req.url, 'http://x')
  const send = (obj, status = 200) => { res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(JSON.stringify(obj)) }
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }); return res.end() }

  const route = ROUTES.find(([m, p]) => m === req.method && p === url.pathname)
  if (!route && url.pathname === '/v1/health') return send(ok({ adapter: ADAPTER, port: PORT }))
  if (!route) return send(err({ code: 'E_NOT_FOUND', message: `无此路由 ${req.method} ${url.pathname}` }), 404)

  let body = {}
  if (req.method === 'POST') {
    const chunks = []
    for await (const c of req) chunks.push(c)
    if (chunks.length) {
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return send(err({ code: 'E_BAD_JSON', message: '请求体不是 JSON' }), 400) }
    }
  }
  const q = Object.fromEntries(url.searchParams.entries())
  try {
    const data = await route[2](req.method === 'GET' ? q : body)
    send(ok(data))
  } catch (e) {
    metrics.errors++
    const code = e.code || 'E_AGENT'
    send(err({ code, message: e.message, details: e.details }), code === 'E_UI_TRANSFORM_STALE' ? 409 : 400)
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`agent[${ADAPTER}] 就绪 http://127.0.0.1:${PORT}`)
})
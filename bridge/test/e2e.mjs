#!/usr/bin/env node
// bridge/test/e2e.mjs —— 端到端：起真 Agent(mock) + 起 MCP server，走完整闭环。
// 覆盖：MCP 握手/工具面/参数校验、树含 bounds、坐标注入闭环、transformVersion 拒绝与 hint、
//       游标续读、state_snapshot、用例 DSL 执行与报告落盘、metrics。
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

const NODE = process.env.DSH_NODE_BIN || 'node'
const AGENT = fileURLToPath(new URL('../../agent/src/agent.mjs', import.meta.url))
const SERVER = fileURLToPath(new URL('../src/server.mjs', import.meta.url))
const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SPEC = JSON.parse(readFileSync(new URL('../../schemas/tools.json', import.meta.url), 'utf8'))

const results = []
const check = (name, cond, extra = '') => {
  results.push({ name, ok: !!cond })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const port = await freePort()
const agent = spawn(NODE, [AGENT, '--mock', '--port', String(port), '--reports', 'reports'], { stdio: ['ignore', 'pipe', 'inherit'], cwd: ROOT })
const agentUrl = `http://127.0.0.1:${port}`
for (let i = 0; i < 50; i++) {
  try { const r = await fetch(agentUrl + '/v1/health'); if (r.ok) break } catch {}
  await sleep(100)
}

const proc = spawn(NODE, [SERVER, '--agent-url', agentUrl], { stdio: ['pipe', 'pipe', 'inherit'] })
let buf = ''
const notifs = []
const waiters = new Map()
proc.stdout.on('data', (d) => {
  buf += d.toString('utf8')
  let i
  while ((i = buf.indexOf('\n')) > -1) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1)
    if (!line.trim()) continue
    const msg = JSON.parse(line)
    if (msg.method === 'notifications/progress') notifs.push(msg.params)
    const w = waiters.get(msg.id)
    if (w) { waiters.delete(msg.id); w(msg) }
  }
})
let seq = 0
const rpc = (method, params) => new Promise((res, rej) => {
  const id = ++seq
  const t = setTimeout(() => rej(new Error(`${method} 超时`)), 20000)
  waiters.set(id, (m) => { clearTimeout(t); res(m) })
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
})
const call = async (name, args = {}) => {
  const r = await rpc('tools/call', { name, arguments: args })
  const c = r.result?.content?.[0]
  return { raw: r, env: c && c.type === 'text' ? JSON.parse(c.text) : null, isError: r.result?.isError === true }
}

try {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '0' } })
  check('initialize 由官方 SDK 协商', /^\d{4}-\d{2}-\d{2}$/.test(init.result?.protocolVersion || '') && init.result?.serverInfo?.name === 'android-test-bridge', `${init.result?.protocolVersion} / ${init.result?.serverInfo?.name}`)

  const list = await rpc('tools/list', {})
  check(`tools/list 与语义表条数一致（${SPEC.tools.length}）`, list.result?.tools?.length === SPEC.tools.length, `实得 ${list.result?.tools?.length}`)
  check('annotations 由语义表生成', list.result?.tools?.find((t) => t.name === 'ui_tap')?.annotations?.idempotentHint === false)

  const env = await call('env_status')
  check('env_status 可用', env.env?.ok === true && env.env.data.form === 'C')

  const tree = await call('ui_dump')
  const nodes = tree.env?.data?.nodes || []
  const tv = tree.env?.data?.transformVersion
  check('ui_dump 非空且含 bounds', nodes.length > 0 && Array.isArray(nodes[0].bounds), `${nodes.length} 节点 tv=${tv}`)

  const btn = nodes.find((n) => n.rid === 'btn_login')
  const cx = Math.round((btn.bounds[0] + btn.bounds[2]) / 2)
  const cy = Math.round((btn.bounds[1] + btn.bounds[3]) / 2)
  const tap = await call('ui_tap', { x: cx, y: cy, transformVersion: tv })
  check('ui_tap 命中 btn_login', tap.env?.data?.hit?.rid === 'btn_login', `(${cx},${cy})`)

  const snap = await call('state_snapshot')
  check('state_snapshot 返回树+日志+app 一次到位', !!snap.env?.data?.nodes && !!snap.env?.data?.app, `page=${snap.env?.data?.page}`)

  const rot = await call('device_rotate', { degrees: 90 })
  const stale = await call('ui_tap', { x: cx, y: cy, transformVersion: tv })
  check('旋转递增 transformVersion', rot.env?.data?.transformVersion === tv + 1)
  check('过期版本被拒 E_UI_TRANSFORM_STALE', stale.env?.error?.code === 'E_UI_TRANSFORM_STALE')
  check('错误信封带 hint', stale.env?.error?.hint?.tool === 'ui_dump')

  const l1 = await call('log_read', { cursor: '0', limit: 1 })
  const l2 = await call('log_read', { cursor: l1.env?.data?.nextCursor, limit: 10 })
  check('日志游标续读', l1.env?.data?.entries?.length === 1 && l2.env?.data?.entries?.length >= 1)

  const bad = await call('ui_tap', { x: 1 })
  check('缺参数在桥侧被拒', bad.raw.error?.code === -32602)

  const cs = await call('case_list')
  check('case_list 找得到 login.yaml', cs.env?.data?.cases?.includes('login.yaml'))

  const run = await call('case_run', { path: 'login.yaml', caseRunId: 'e2e-login' })
  check('用例 DSL 跑到 passed', run.env?.data?.state === 'passed', `${run.env?.data?.steps?.length} 步 / ${run.env?.data?.asserts?.length} 断言`)
  check('报告落盘（json+html）', /e2e-login\.json$/.test(run.env?.data?.reportPath || ''), run.env?.data?.reportHtmlPath)

  const envInitRes = await call('env_init')
  check('env_init 返回逐条通道自检', Array.isArray(envInitRes.env?.data?.checks) && envInitRes.env.data.checks.length >= 3, envInitRes.env?.data?.state)

  const tv2 = (await call('ui_dump')).env?.data?.transformVersion
  const okInput = await call('ui_input', { text: 'hi', transformVersion: tv2 })
  check('ui_input 带版本可输入', okInput.env?.data?.verified === true)
  const badInput = await call('ui_input', { text: 'hi', transformVersion: tv2 + 99 })
  check('ui_input 版本过期被拒', badInput.env?.error?.code === 'E_UI_TRANSFORM_STALE')

  const rs = await call('app_restart', { pkg: 'com.demo.sample' })
  check('app_restart 停再起', rs.env?.data?.state === 'foreground')

  const g = await call('storage_gc', { dir: 'reports', maxFiles: 50, maxDays: 30, maxBytes: 10485760 })
  check('storage_gc 返回扫描/保留/删除统计', typeof g.env?.data?.scanned === 'number', `scan=${g.env?.data?.scanned} kept=${g.env?.data?.kept}`)

  const bat = await call('device_battery', { level: 15 })
  check('虚拟电池注入并夹取范围', bat.env?.data?.level === 15)
  const gps = await call('device_gps', { lat: 999, lon: 1 })
  check('gps 超范围被夹到 90', gps.env?.data?.lat === 90)
  const vol = await call('device_volume', { delta: -3 })
  check('音量可增减', typeof vol.env?.data?.volume === 'number' && vol.env.data.volume <= 15)
  const pw = await call('device_power', { long: false })
  check('电源键投递', pw.env?.data?.delivered === true)

  const qry = await call('log_query', { pattern: 'slow', cluster: true })
  check('日志查询：正则命中并聚类', qry.env?.data?.matched >= 1 && Array.isArray(qry.env.data.clusters))

  const recStart = await call('case_record', { action: 'start', name: '录制的登录', pkg: 'com.demo.sample' })
  check('录制开始', recStart.env?.data?.recording === true)
  const tv3 = (await call('ui_dump')).env?.data?.transformVersion
  const recTree = (await call('ui_dump')).env?.data
  const btn2 = recTree.nodes.find((n) => n.rid === 'btn_login')
  await call('ui_tap', { x: Math.round((btn2.bounds[0] + btn2.bounds[2]) / 2), y: Math.round((btn2.bounds[1] + btn2.bounds[3]) / 2), transformVersion: tv3 })
  await call('ui_input', { text: 'a@b.c', transformVersion: tv3 })
  const recStop = await call('case_record', { action: 'stop' })
  check('录制产出可回放的用例 YAML', /ui\.tap/.test(recStop.env?.data?.caseYaml || '') && recStop.env.data.steps === 2)

  const seed = await call('data_seed', { preset: 'permission', values: { pendingPopup: '允许“相机”访问照片和媒体' } })
  check('数据预置注入待处理弹窗', seed.env?.data?.pendingPopup?.includes('相机'))
  const launched = await call('app_launch', { pkg: 'com.demo.sample' })
  check('默认规则：权限弹窗 auto_allow 并已处置', launched.env?.data?.popupHandled?.action === 'auto_allow' && launched.env.data.popupHandled.applied === true)

  await call('data_seed', { values: { pendingPopup: '立即更新到新版本？' } })
  await call('popup_rules', { action: 'block' })
  const launched2 = await call('app_launch', { pkg: 'com.demo.sample' })
  check('全局覆写 block 生效且需人工', launched2.env?.data?.popupHandled?.action === 'block' && launched2.env.data.popupHandled.needsHuman === true)

  const mx = await call('env_matrix_run', { path: 'login.yaml', variants: [
    { label: 'zh-CN', locale: 'zh-CN', dark: false, density: 420 },
    { label: 'en-US 深色', locale: 'en-US', dark: true, density: 420 },
  ] })
  check('环境矩阵两组全通过并按维度聚合', mx.env?.data?.passed === 2 && Object.keys(mx.env.data.byDimension).length >= 3, `${mx.env?.data?.passed}/${mx.env?.data?.variants}`)

  const pv = await call('preview_start', { fps: 2 })
  check('preview_start 返回 SSE 流信息', pv.env?.data?.transport === 'sse' && pv.env.data.mime === 'image/svg+xml')
  const frame = await fetch(agentUrl + '/v1/preview/frame').then((r) => r.json())
  check('预览帧是 SVG 叠框且含控件框', frame.data?.svg?.includes('<svg') && frame.data.svg.includes('登录') && frame.data.svg.includes('stroke="#4f8cff"') && frame.data.active === true)
  const pvStop = await call('preview_stop', {})
  check('preview_stop 停流并带帧数', pvStop.env?.data?.stopped === true && pvStop.env.data.frames >= 1)

  const mxProg = await rpc('tools/call', { name: 'env_matrix_run', arguments: { path: 'login.yaml', variants: [{ label: 'a', locale: 'zh-CN', dark: false, density: 420 }] }, _meta: { progressToken: 42 } })
  check('长任务上报 progress 0→100', notifs.some((n) => n.progressToken === 42 && n.progress === 0) && notifs.some((n) => n.progressToken === 42 && n.progress === 100), `收到 ${notifs.filter((n) => n.progressToken === 42).length} 条`)
  check('带 progressToken 的矩阵仍通过', JSON.parse(mxProg.result?.content?.[0]?.text || '{}')?.data?.passed === 1)

  const rst = await call('env_reset', {})
  check('env_reset 复位到初始态', rst.env?.data?.reset === true)

  const ck = await call('clock_control', { mode: 'offset', offsetMs: 60000 })
  const ckGet = await fetch(agentUrl + '/v1/clock').then((r) => r.json())
  check('时钟 offset 生效可回读', ck.env?.data?.applied === true && ckGet.data.mode === 'offset' && ckGet.data.offsetMs === 60000)

  const fl = await call('feature_flags', { key: 'exp_group', value: 'b' })
  check('特性开关写入', fl.env?.data?.flags?.exp_group === 'b')

  const dl = await call('ui_deeplink', { uri: 'demo://item/42' })
  check('deeplink 注入换页', dl.env?.data?.handled === true && dl.env.data.page === 'deeplink')

  const ps = await call('ui_push', { title: '活动开始', body: '点我' })
  check('FCM 模拟下发', ps.env?.data?.delivered === true)

  const cam = await call('device_camera', {})
  check('相机触发', cam.env?.data?.triggered === true)

  const vTree = await call('ui_dump')
  const vTv = vTree.env?.data?.transformVersion
  const vBtn = vTree.env.data.nodes.find((n) => n.rid === 'btn_login')
  await call('ui_tap', { x: Math.round((vBtn.bounds[0] + vBtn.bounds[2]) / 2), y: Math.round((vBtn.bounds[1] + vBtn.bounds[3]) / 2), transformVersion: vTv })
  const vf = await call('ui_verify', { rid: 'label_home', expectText: '已登录' })
  check('ui_verify 状态比对', vf.env?.data?.ok === true && vf.env.data.checks.text === true)

  const rg = await call('report_get', { caseRunId: 'e2e-login' })
  check('report_get 取回完整报告', rg.env?.data?.report?.case === '登录成功' && rg.env.data.report.state === 'passed')

  const met = await call('metrics')
  check('metrics 可用', typeof met.env?.data?.requests === 'number', `requests=${met.env?.data?.requests}`)
} finally {
  proc.kill()
  agent.kill()
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
process.exit(failed.length ? 1 : 0)

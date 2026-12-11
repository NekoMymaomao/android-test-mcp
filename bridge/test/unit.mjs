#!/usr/bin/env node
// bridge/test/unit.mjs —— 零依赖单测：DSL 解析、语义表不变量、参数校验、时间线、gc。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseYaml } from '../../agent/src/dsl.mjs'
import { validateArgs, TOOLS, BY_NAME, listTools } from '../src/registry.mjs'
import * as timeline from '../src/timeline.mjs'
import { gc } from '../../agent/src/gc.mjs'
import { createVirtualState } from '../../agent/src/virtual.mjs'
import { queryLogs } from '../../agent/src/query.mjs'
import { createRecorder } from '../../agent/src/record.mjs'
import { DEFAULT_RULES, validateRules, decide, compileRules } from '../../agent/src/popup.mjs'
import { DEFAULT_MATRIX } from '../../agent/src/matrix.mjs'
import { svgFrame } from '../../agent/src/preview.mjs'
import { createMockAdapter } from '../../agent/src/adapters/mock.mjs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tests = []
const t = (name, fn) => tests.push({ name, fn })

t('YAML：文档 §9.1 的登录用例能解析出 5 步 3 断言', () => {
  const text = readFileSync(new URL('../../cases/login.yaml', import.meta.url), 'utf8')
  const cs = parseYaml(text)
  assert.equal(cs.case, '登录成功')
  assert.equal(cs.steps.length, 5)
  assert.equal(cs.steps[2]['ui.tap'].text, '密码')
  assert.equal(cs.steps[3]['ui.input'].mode, 'replace')
  assert.equal(cs.assert.length, 3)
  assert.equal(cs.assert[0]['log.match'].absent, true)
})

t('YAML：嵌套块、列表标量、真假与数字', () => {
  const cs = parseYaml(`
root:
  a: 1
  b: "x"
  list:
    - one
    - two
  objs:
    - k: v
      n: 2
`)
  assert.equal(cs.root.a, 1)
  assert.equal(cs.root.b, 'x')
  assert.deepEqual(cs.root.list, ['one', 'two'])
  assert.equal(cs.root.objs[0].k, 'v')
  assert.equal(cs.root.objs[0].n, 2)
})

t('语义表：名字唯一、HTTP 落点唯一、必有语义字段', () => {
  const names = new Set()
  const paths = new Set()
  for (const tool of TOOLS) {
    assert.ok(!names.has(tool.name), `重复工具 ${tool.name}`)
    names.add(tool.name)
    const key = `${tool.http.method} ${tool.http.path}`
    assert.ok(!paths.has(key), `重复落点 ${key}`)
    paths.add(key)
    for (const f of ['idempotent', 'atomic', 'sideEffects', 'timeoutMs', 'mutatesApp']) {
      assert.ok(tool[f] !== undefined, `${tool.name} 缺 ${f}`)
    }
    assert.ok(['none', 'state', 'destructive'].includes(tool.sideEffects), `${tool.name} sideEffects 非法`)
  }
  assert.ok(TOOLS.length >= 30)
})

t('语义表：annotations 与语义表一致', () => {
  const tap = listTools().find((x) => x.name === 'ui_tap')
  assert.equal(tap.annotations.idempotentHint, false)
  assert.equal(tap.annotations.readOnlyHint, false)
  const st = listTools().find((x) => x.name === 'env_status')
  assert.equal(st.annotations.readOnlyHint, true)
  const clear = listTools().find((x) => x.name === 'app_clear_data')
  assert.equal(clear.annotations.destructiveHint, true)
})

t('参数校验：缺必填、拒未知参数、放行合法参数', () => {
  const tap = BY_NAME.get('ui_tap')
  assert.match(validateArgs(tap, { x: 1, y: 2 }), /缺少必填参数/)
  assert.match(validateArgs(tap, { x: 1, y: 2, transformVersion: 1, zzz: 1 }), /不接受的参数/)
  assert.equal(validateArgs(tap, { x: 1, y: 2, transformVersion: 1 }), null)
})

t('ADR-0004：ui_input / ui_swipe 必须带 transformVersion', () => {
  assert.match(validateArgs(BY_NAME.get('ui_input'), { text: 'a' }), /transformVersion/)
  assert.match(validateArgs(BY_NAME.get('ui_swipe'), { x1: 1, y1: 2, x2: 3, y2: 4 }), /transformVersion/)
})

t('时间线：环形缓冲与统计', () => {
  for (let i = 0; i < 5; i++) timeline.record({ tool: 'x', ok: i % 2 === 0, ms: i })
  const rows = timeline.list(3)
  assert.equal(rows.length, 3)
  assert.equal(rows[0].ms, 4) // 最新在前
  const s = timeline.stats()
  assert.ok(s.total >= 5)
  assert.equal(s.byTool.x, 5)
})

t('gc：按数量淘汰最旧，按字节淘汰超额', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gc-'))
  for (let i = 0; i < 5; i++) await writeFile(join(dir, `f${i}.json`), 'x'.repeat(100 * (i + 1)))
  const r1 = await gc({ dir, maxFiles: 2, maxDays: 365, maxBytes: 1e9 })
  assert.equal(r1.kept, 2)
  assert.equal(r1.deleted.length, 3)
  const r2 = await gc({ dir, maxFiles: 99, maxDays: 365, maxBytes: 150 })
  assert.equal(r2.scanned, 2)
  assert.ok(r2.deleted.length >= 1)
  const r3 = await gc({ dir: join(dir, 'nope') })
  assert.equal(r3.scanned, 0)
})

t('虚拟状态机：夹取范围、拒绝未知域与字段', () => {
  const v = createVirtualState()
  assert.equal(v.set('battery', { level: 150 }).level, 100)
  assert.equal(v.set('gps', { lat: -999 }).lat, -90)
  assert.throws(() => v.set('nope', {}), /未知域/)
  assert.throws(() => v.set('battery', { zzz: 1 }), /不认字段/)
  assert.equal(v.get('battery').battery.level, 100)
  assert.deepEqual(Object.keys(v.get()).sort(), ['battery', 'gps', 'network', 'sensor'])
})

t('日志查询：字段/正则/时间/traceId 过滤 + 错误聚类', () => {
  const logs = [
    { ts: '2026-11-20T10:00:00Z', level: 'I', tag: 'A', msg: 'start', traceId: 't1' },
    { ts: '2026-11-20T10:01:00Z', level: 'E', tag: 'A', msg: 'fail code 500 at 0x1f', traceId: 't1' },
    { ts: '2026-11-20T10:02:00Z', level: 'E', tag: 'A', msg: 'fail code 502 at 0x2a', traceId: 't2' },
    { ts: '2026-11-20T10:03:00Z', level: 'W', tag: 'B', msg: 'slow frame', traceId: 't3' },
  ]
  assert.equal(queryLogs(logs, { level: 'E' }).matched, 2)
  assert.equal(queryLogs(logs, { tag: 'B' }).matched, 1)
  assert.equal(queryLogs(logs, { pattern: 'fail' }).matched, 2)
  assert.equal(queryLogs(logs, { traceId: 't1' }).matched, 2)
  assert.equal(queryLogs(logs, { since: '2026-11-20T10:02:00Z' }).matched, 2)
  assert.equal(queryLogs(logs, { level: 'E', pattern: '502' }).matched, 1)
  const c = queryLogs(logs, { level: 'E', cluster: true }).clusters
  assert.equal(c.length, 1)
  assert.equal(c[0].count, 2)
  assert.match(c[0].fingerprint, /#/)
})

t('录制：操作流变成可回放的用例 YAML', () => {
  const r = createRecorder()
  assert.equal(r.status().recording, false)
  r.start({ name: '登录', pkg: 'com.demo' })
  r.note('ui.tap', { text: '用户名', transformVersion: 9 })
  r.note('ui.input', { text: 'a@b.c', mode: 'replace' })
  const out = r.stop()
  assert.equal(out.steps, 2)
  assert.ok(!out.caseYaml.includes('transformVersion'))
  const parsed = parseYaml(out.caseYaml)
  assert.equal(parsed.case, '登录')
  assert.equal(parsed.steps.length, 2)
  assert.equal(parsed.steps[0]['ui.tap'].text, '用户名')
  assert.equal(parsed.assert.length, 2)
})

t('弹窗规则：自检、优先级、包名覆盖、未命中默认只报告', () => {
  assert.equal(validateRules(DEFAULT_RULES).ok, true)
  assert.equal(validateRules([{ id: 'x', action: 'nope', match: { text: 'a' } }]).ok, false)
  assert.equal(validateRules([{ id: 'x', action: 'block' }]).ok, false)
  const c = compileRules(DEFAULT_RULES)
  assert.equal(decide(c, { text: '允许“相机”访问照片和媒体', classes: ['Button'] }).action, 'auto_allow')
  assert.equal(decide(c, { text: '跳过广告' }).action, 'auto_dismiss')
  assert.equal(decide(c, { text: '无响应' }).needsHuman, true)
  assert.equal(decide(c, { text: '完全没见过的弹窗' }).action, 'report_only')
  assert.equal(decide(c, null).action, 'none')
})

t('环境矩阵：默认四组变体覆盖 locale/深色/密度', () => {
  assert.equal(DEFAULT_MATRIX.length, 4)
  assert.ok(DEFAULT_MATRIX.some((v) => v.dark === true))
  assert.ok(DEFAULT_MATRIX.some((v) => v.density === 560))
  const locales = new Set(DEFAULT_MATRIX.map((v) => v.locale))
  assert.ok(locales.size >= 3)
})

t('预览帧：SVG 叠框、可点控件高亮、文本转义', () => {
  const svg = svgFrame({ nodes: [{ rid: 'btn_login', text: '<登录>', bounds: [10, 20, 110, 80], clickable: true }], page: 'login', transformVersion: 3 })
  assert.ok(svg.startsWith('<svg'))
  assert.ok(svg.includes('stroke="#4f8cff"'), '可点控件应为高亮色')
  assert.ok(svg.includes('&lt;登录&gt;'), '文本必须转义')
  assert.ok(svg.includes('tv=3'))
  const plain = svgFrame({ nodes: [], overlayBounds: false })
  assert.ok(!plain.includes('stroke="#4f8cff"'))
})

t('时钟与特性开关：非法值拒绝、清除生效', async () => {
  const a = createMockAdapter()
  assert.equal(a.clockSet({ mode: 'offset', offsetMs: 60000 }).mode, 'offset')
  assert.throws(() => a.clockSet({ mode: 'warp' }), /E_CLOCK_MODE|mode 只能是/)
  assert.throws(() => a.clockSet({ offsetMs: 'x' }), /E_CLOCK_ARG|offsetMs 需数字/)
  a.flagsSet({ key: 'exp', value: 'b' })
  assert.equal(a.flagsGet().exp, 'b')
  assert.deepEqual(a.flagsSet({ clear: true }).flags, {})
  const r = a.reset()
  assert.equal(r.reset, true)
  assert.equal(a.flagsGet().exp, undefined)
})

let pass = 0
for (const { name, fn } of tests) {
  try { await fn(); pass++; console.log(`PASS  ${name}`) }
  catch (e) { console.log(`FAIL  ${name}\n      ${e.message}`) }
}
console.log(`\n${pass}/${tests.length} 单测通过`)
process.exit(pass === tests.length ? 0 : 1)
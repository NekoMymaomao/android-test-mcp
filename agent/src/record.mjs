// agent/src/record.mjs —— §9.2 用例录制：把一次会话的操作流录成可复用用例。
// 记录选择器（rid/text）而不是死坐标；回放时按选择器重定位。YAML 输出用 js-yaml dump。
import { dump } from 'js-yaml'
const q = (s) => (/[:#{}",]/.test(String(s)) ? JSON.stringify(String(s)) : String(s))

export function createRecorder() {
  let cur = null
  return {
    start({ name, pkg } = {}) {
      cur = { name: name || '录制的用例', pkg: pkg || null, steps: [], startedAt: new Date().toISOString() }
      return { recording: true, name: cur.name, pkg: cur.pkg }
    },
    status() {
      return cur ? { recording: true, name: cur.name, steps: cur.steps.length } : { recording: false }
    },
    note(op, args) {
      if (!cur || !op) return
      const { transformVersion, ...rest } = args || {}
      cur.steps.push({ op, args: rest })
    },
    stop({ includeAssert = true } = {}) {
      if (!cur) return { recording: false, note: '当前没有进行中的录制' }
      const rec = cur
      cur = null
      return { recording: false, name: rec.name, steps: rec.steps.length, caseYaml: toYaml(rec, includeAssert), caseJson: toCaseJson(rec) }
    },
  }
}

function toCaseJson(rec, includeAssert = true) {
  const out = {
    case: rec.name,
    ...(rec.pkg ? { pkg: rec.pkg } : {}),
    steps: rec.steps.map((s) => ({ [s.op]: s.args })),
  }
  if (includeAssert && rec.steps.length) {
    const last = rec.steps[rec.steps.length - 1]
    out.assert = [
      { 'log.match': { level: 'E', absent: true } },
      last?.args.rid ? { 'ui.exist': { id: last.args.rid } } : last?.args.text ? { 'ui.exist': { text: last.args.text } } : { 'ui.exist': {} },
    ]
  } else {
    out.assert = []
  }
  return out
}

export function toYaml(rec, includeAssert = true) {
  return dump(toCaseJson(rec, includeAssert), { lineWidth: -1, noRefs: true })
}
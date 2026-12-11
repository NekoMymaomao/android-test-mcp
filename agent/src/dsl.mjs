// agent/src/dsl.mjs —— 用例 DSL：解析（js-yaml / JSON）+ 执行 + 四类断言。
// 语义与 MCP 工具一一映射：ui.tap / ui.input / log.match / ui.exist / perf.launch ...
import { readFile } from 'node:fs/promises'
import { load } from 'js-yaml'

export function parseYaml(text) {
  return load(text)
}

export async function loadCase(path) {
  const text = await readFile(path, 'utf8')
  if (/^\s*[[{]/.test(text)) return JSON.parse(text)
  return parseYaml(text)
}

/* ---------------- 执行 ---------------- */

const center = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]

function resolveTarget(nodes, sel) {
  if (!sel) return null
  if (sel.id) return nodes.find((n) => n.rid === sel.id || n.id === sel.id)
  if (sel.text) return nodes.find((n) => (n.text || '') === sel.text || (n.desc || '') === sel.text)
  if (sel.class) return nodes.find((n) => n.class === sel.class)
  return null
}

export async function runCase(adapter, cs, { id }) {
  const t0 = Date.now()
  const caseRunId = id || `run-${t0}`
  const result = { caseRunId, case: cs.case || cs.name || 'case', state: 'running', steps: [], asserts: [], snapshotId: null, rollback: null }
  try {
    const snap = await adapter.snapshot({ note: caseRunId })
    result.snapshotId = snap.snapshotId
  } catch { /* 快照不可用时继续（宿主态如实缺） */ }

  for (const step of cs.steps || []) {
    const op = Object.keys(step)[0]
    const args = step[op] || {}
    const rec = { op, args, ok: true }
    try {
      if (op === 'ui.tap') {
        const tree = await adapter.uiTree({})
        const node = resolveTarget(tree.nodes, args)
        if (!node) throw new Error(`未找到目标 ${JSON.stringify(args)}`)
        const [x, y] = center(node.bounds)
        rec.result = await adapter.uiTap({ x, y, transformVersion: tree.transformVersion })
      } else if (op === 'ui.input') {
        const tree = await adapter.uiTree({})
        const node = resolveTarget(tree.nodes, args)
        if (node && !node.selected) {
          const [x, y] = center(node.bounds)
          await adapter.uiTap({ x, y, transformVersion: tree.transformVersion })
        }
        rec.result = await adapter.uiInput({ text: args.text, rid: node?.rid })
      } else if (op === 'ui.swipe') {
        rec.result = await adapter.uiSwipe(args)
      } else if (op === 'app.launch') {
        rec.result = await adapter.appLaunch({ pkg: args.pkg })
      } else if (op === 'app.clear') {
        rec.result = await adapter.appClear({ pkg: args.pkg })
      } else if (op === 'dev.overlay') {
        rec.result = await adapter.devOverlay({ mode: args.mode })
      } else {
        throw new Error(`未知步骤 ${op}`)
      }
      if (args.verify === 'pageChanged') {
        const t1 = await adapter.uiTree({})
        rec.verified = t1.page !== undefined
      }
    } catch (err) {
      rec.ok = false
      rec.error = { code: err.code || 'E_DSL_STEP', message: err.message }
      result.steps.push(rec)
      result.state = 'failed'
      break
    }
    result.steps.push(rec)
  }

  if (result.state !== 'failed') {
    for (const a of cs.assert || []) {
      const op = Object.keys(a)[0]
      const args = a[op] || {}
      const rec = { assert: op, args, ok: true }
      try {
        if (op === 'log.match') {
          const logs = await adapter.logRead({ cursor: '0', limit: 200 })
          const re = new RegExp(args.pattern || '.')
          const hit = logs.entries.some((e) => (!args.level || e.level === args.level) && re.test(e.msg))
          rec.ok = args.absent ? !hit : hit
        } else if (op === 'ui.exist') {
          const tree = await adapter.uiTree({})
          rec.ok = !!resolveTarget(tree.nodes, args)
        } else if (op === 'perf.launch') {
          const perf = await adapter.perfReport()
          const ms = perf.launch?.coldMs ?? Infinity
          rec.ok = ms <= (args.coldMaxMs ?? Infinity)
          rec.actualMs = ms
        } else {
          rec.ok = false
          rec.error = `未知断言 ${op}`
        }
      } catch (err) {
        rec.ok = false
        rec.error = err.message
      }
      result.asserts.push(rec)
      if (!rec.ok) result.state = 'failed'
    }
  }
  if (result.state !== 'failed') result.state = 'passed'

  if (result.state === 'failed' && result.snapshotId) {
    try {
      result.rollback = await adapter.rollback({ snapshotId: result.snapshotId })
    } catch (err) {
      result.rollback = { failed: true, reason: err.message }
    }
  }
  result.ms = Date.now() - t0
  result.state = result.state === 'passed' ? 'passed' : 'failed'
  return result
}

/** 报告：JSON + 可读 HTML（§9.4）。 */
export function reportHtml(r) {
  const row = (x) => `<tr><td>${x.op || x.assert}</td><td>${x.ok ? 'PASS' : 'FAIL'}</td><td><pre>${JSON.stringify(x.result ?? x.args ?? '').slice(0, 300)}</pre></td></tr>`
  return `<!doctype html><meta charset="utf-8"><title>${r.case} · ${r.caseRunId}</title>
<h1>${r.case}</h1><p>state: <b>${r.state}</b> · ${r.ms}ms · caseRunId ${r.caseRunId}${r.rollback ? ' · 已回滚' : ''}</p>
<table border=1 cellpadding=6><tr><th>step</th><th>结果</th><th>细节</th></tr>${r.steps.map(row).join('')}${r.asserts.map(row).join('')}</table>`
}
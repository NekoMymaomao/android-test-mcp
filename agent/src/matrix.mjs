// agent/src/matrix.mjs —— §10.2 环境矩阵：同一用例在多组环境变体上跑，结果按维度聚合。
import { runCase } from './dsl.mjs'

export const DEFAULT_MATRIX = [
  { label: 'zh-CN 默认', locale: 'zh-CN', dark: false, density: 420 },
  { label: 'en-US 深色', locale: 'en-US', dark: true, density: 420 },
  { label: '大字密度 560', locale: 'zh-CN', dark: false, density: 560 },
  { label: 'ja-JP 深色大字', locale: 'ja-JP', dark: true, density: 560 },
]

export async function runMatrix(adapter, cs, { variants = DEFAULT_MATRIX, matrixId = `matrix-${Date.now()}` } = {}) {
  if (typeof adapter.applyVariant !== 'function') {
    const e = new Error('当前适配层不支持环境变体')
    e.code = 'E_CHANNEL_UNAVAILABLE'
    e.details = { need: 'Shizuku', enable: '壳设置页 → 手机控制 → 连接 Shizuku' }
    throw e
  }
  const runs = []
  const t0 = Date.now()
  for (const [i, v] of variants.entries()) {
    const applied = await adapter.applyVariant(v)
    const r = await runCase(adapter, cs, { id: `${matrixId}-${i + 1}` })
    runs.push({
      index: i + 1,
      variant: v,
      appliedTransformVersion: applied?.transformVersion,
      state: r.state,
      ms: r.ms,
      failedSteps: r.steps.filter((s) => !s.ok).map((s) => s.op),
      failedAsserts: r.asserts.filter((a) => !a.ok).map((a) => a.assert),
      caseRunId: r.caseRunId,
      reportPath: null,
    })
  }
  const passed = runs.filter((r) => r.state === 'passed').length
  const byDimension = {}
  for (const r of runs) {
    for (const k of ['locale', 'dark', 'density']) {
      const key = `${k}=${r.variant[k]}`
      byDimension[key] = byDimension[key] || { total: 0, passed: 0 }
      byDimension[key].total++
      if (r.state === 'passed') byDimension[key].passed++
    }
  }
  return { matrixId, case: cs.case || cs.name || 'case', variants: variants.length, passed, failed: runs.length - passed, ms: Date.now() - t0, runs, byDimension }
}
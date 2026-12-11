// agent/src/popup.mjs —— §7.5 系统弹窗规则库：YAML 规则 + 优先级处置 + 记录。
// 策略优先级 auto_allow > auto_dismiss > report_only > block；规则按包名可覆盖。
export const DEFAULT_RULES = [
  { id: 'permission', match: { text: '允许|允许一次|permission|allow', class: 'Button' }, action: 'auto_allow' },
  { id: 'anr', match: { text: '无响应|isn\'t responding|ANR' }, action: 'report_only' },
  { id: 'crash-recover', match: { text: '已停止运行|keeps stopping|crash' }, action: 'report_only' },
  { id: 'update', match: { text: '立即更新|update available|升级' }, action: 'auto_dismiss' },
  { id: 'ad', match: { text: '关闭广告|跳过广告|skip ad' }, action: 'auto_dismiss' },
]

export const ACTIONS = ['auto_allow', 'auto_dismiss', 'report_only', 'block']

export function compileRules(rules = DEFAULT_RULES) {
  return rules.map((r) => ({
    id: r.id,
    action: ACTIONS.includes(r.action) ? r.action : 'report_only',
    pkg: r.pkg || null,
    re: r.match?.text ? new RegExp(r.match.text, 'i') : null,
    cls: r.match?.class || null,
  }))
}

/** 对单个弹窗做处置判定：返回命中规则、动作与是否需要人工。 */
export function decide(compiled, popup = {}, { pkg } = {}) {
  if (!popup || !popup.text) return { matched: null, action: 'none', notes: ['没有弹窗'] }
  const hits = compiled.filter((r) => {
    if (r.pkg && pkg && r.pkg !== pkg) return false
    if (r.cls && popup.classes && !popup.classes.includes(r.cls)) return false
    return r.re ? r.re.test(popup.text) : false
  })
  if (!hits.length) return { matched: null, action: 'report_only', notes: ['未命中规则，默认只报告'] }
  const order = { auto_allow: 3, auto_dismiss: 2, report_only: 1, block: 0 }
  hits.sort((a, b) => order[b.action] - order[a.action])
  return { matched: hits[0].id, action: hits[0].action, candidates: hits.map((h) => h.id), needsHuman: hits[0].action === 'report_only' || hits[0].action === 'block' }
}

/** 规则自检：id 唯一、动作合法、至少有匹配条件。 */
export function validateRules(rules) {
  const errs = []
  const ids = new Set()
  for (const [i, r] of rules.entries()) {
    if (!r.id) errs.push(`第 ${i} 条缺 id`)
    if (r.id && ids.has(r.id)) errs.push(`id 重复 ${r.id}`)
    if (r.id) ids.add(r.id)
    if (!ACTIONS.includes(r.action)) errs.push(`${r.id} 动作非法 ${r.action}`)
    if (!r.match?.text && !r.match?.class) errs.push(`${r.id} 没有匹配条件`)
  }
  return { ok: errs.length === 0, errors: errs }
}
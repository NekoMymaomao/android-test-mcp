// bridge/src/registry.mjs —— 工具面：只读 schemas/tools.json，不另写一份。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SPEC_PATH = fileURLToPath(new URL('../../schemas/tools.json', import.meta.url))
export const SPEC = JSON.parse(readFileSync(SPEC_PATH, 'utf8'))
export const TOOLS = SPEC.tools
export const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]))

/** MCP tools/list 形态：语义表翻成 annotations，AI 据此判断能否重试。 */
export function listTools() {
  return TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: {
      readOnlyHint: t.sideEffects === 'none',
      idempotentHint: t.idempotent === true,
      destructiveHint: t.sideEffects === 'destructive',
    },
  }))
}

/** 参数校验：只做 required + additionalProperties，够用且零依赖。 */
export function validateArgs(tool, args) {
  const schema = tool.inputSchema || {}
  const a = args || {}
  for (const k of schema.required || []) {
    if (a[k] === undefined || a[k] === null) return `缺少必填参数 ${k}`
  }
  if (schema.additionalProperties === false) {
    const allowed = new Set(Object.keys(schema.properties || {}))
    for (const k of Object.keys(a)) if (!allowed.has(k)) return `不接受的参数 ${k}`
  }
  return null
}
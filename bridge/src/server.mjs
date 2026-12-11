#!/usr/bin/env node
// bridge/src/server.mjs —— MCP 服务器，协议层用官方 @modelcontextprotocol/sdk（不自研 JSON-RPC）。
// Agent 侧仍不认识 MCP；本文件只做：工具面登记、参数校验、信封转发、大结果外置、时间线。
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { ListToolsRequestSchema, CallToolRequestSchema, McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js'
import { AgentClient, AgentError } from './agent-client.mjs'
import { BY_NAME, listTools, validateArgs } from './registry.mjs'
import * as timeline from './timeline.mjs'

const argv = process.argv.slice(2)
const argOf = (k, d) => {
  const i = argv.indexOf(k)
  return i > -1 && argv[i + 1] ? argv[i + 1] : d
}
const AGENT_URL = argOf('--agent-url', process.env.AGENT_URL || 'http://127.0.0.1:7801')
const MAX_INLINE = Number(argOf('--max-inline-bytes', '32768'))
const client = new AgentClient(AGENT_URL)

/** §6.3：长任务向客户端上报进度（有 progressToken 才发）。 */
const LONG_TOOLS = new Set(['case_run', 'env_matrix_run', 'storage_gc'])

const server = new Server(
  { name: 'android-test-bridge', version: '0.6.0' },
  {
    capabilities: { tools: { listChanged: false } },
    instructions:
      'UI 操作主路径：ui_dump 拿 bounds 与 transformVersion → 取中心坐标 → ui_tap → 再 ui_dump 核对状态；transformVersion 不一致会被拒（E_UI_TRANSFORM_STALE），重取即可。注入类三动作（tap/input/swipe）都要求带版本。',
  },
)

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listTools() }))

server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
  const name = req.params.name
  const args = req.params.arguments || {}
  const token = req.params?._meta?.progressToken
  const isLong = LONG_TOOLS.has(name)
  const notify = async (progress) => {
    if (token === undefined || !isLong || !extra?.sendNotification) return
    try {
      await extra.sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress, total: 100 } })
    } catch { /* 客户端不收进度不影响结果 */ }
  }
  await notify(0)
  const tool = BY_NAME.get(name)
  if (!tool) throw new McpError(ErrorCode.InvalidParams, `未知工具 ${name}`)
  const bad = validateArgs(tool, args)
  if (bad) throw new McpError(ErrorCode.InvalidParams, `${bad}（${name}）`)

  const t0 = Date.now()
  let data
  try {
    data = await client.call(tool, args)
  } catch (err) {
    const code = err instanceof AgentError ? err.code : 'E_INTERNAL'
    const hint =
      code === 'E_UI_TRANSFORM_STALE' ? { tool: 'ui_dump', args: {} } :
      code === 'E_AGENT_UNREACHABLE' ? { tool: 'env_status', args: {} } :
      code === 'E_CHANNEL_UNAVAILABLE' ? { tool: 'env_init', args: {} } :
      undefined
    timeline.record({ tool: name, ok: false, ms: Date.now() - t0, summary: `${code}: ${err.message}` })
    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: false, error: { code, message: err.message, details: err.details, hint } }) }],
      isError: true,
    }
  }

  await notify(100)
  timeline.record({ tool: name, ok: true, ms: Date.now() - t0, summary: JSON.stringify(data).slice(0, 200) })
  const text = JSON.stringify({ ok: true, data })
  const size = Buffer.byteLength(text, 'utf8')
  if (size <= MAX_INLINE) {
    return { content: [{ type: 'text', text }] }
  }
  // 大结果外置（§6.4）：摘要 + resource link
  const summary = Array.isArray(data) ? { kind: 'array', items: data.length }
    : typeof data === 'object' && data ? { kind: 'object', keys: Object.keys(data).slice(0, 12), ...(data.nodes ? { nodes: data.nodes.length } : {}) }
    : { kind: typeof data }
  return {
    content: [
      { type: 'text', text: JSON.stringify({ ok: true, truncated: true, totalBytes: size, summary }) },
      {
        type: 'resource_link',
        uri: `bridge://results/${name}/${Date.now()}`,
        name: `${name} 完整结果`,
        description: `超过 ${MAX_INLINE} 字节，已外置`,
        mimeType: 'application/json',
        size,
      },
    ],
  }
})

await server.connect(new StdioServerTransport())

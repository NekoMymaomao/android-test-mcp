// bridge/src/agent-client.mjs —— 只认 Agent 的 HTTP 信封 {ok,data,error}，不含任何业务逻辑。
export class AgentError extends Error {
  constructor(code, message, details) {
    super(message || code)
    this.code = code
    this.details = details || undefined
  }
}

export class AgentClient {
  constructor(baseUrl) {
    this.base = baseUrl.replace(/\/+$/, '')
  }

  async call(tool, args = {}) {
    const { method, path } = tool.http
    const timeout = tool.timeoutMs || 10000
    const url = new URL(this.base + path)
    let body
    if (method === 'GET') {
      for (const [k, v] of Object.entries(args)) if (v !== undefined) url.searchParams.set(k, String(v))
    } else {
      body = JSON.stringify(args)
    }
    let res
    try {
      res = await fetch(url, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body,
        signal: AbortSignal.timeout(timeout),
      })
    } catch (err) {
      throw new AgentError('E_AGENT_UNREACHABLE', `Agent 不可达：${err.message}`, { base: this.base })
    }
    const text = await res.text()
    let env
    try {
      env = JSON.parse(text)
    } catch {
      throw new AgentError('E_AGENT_BAD_ENVELOPE', `响应不是 JSON（HTTP ${res.status}）`, { sample: text.slice(0, 200) })
    }
    if (!env || env.ok !== true) {
      const e = (env && env.error) || {}
      throw new AgentError(e.code || 'E_AGENT_ERROR', e.message || `HTTP ${res.status}`, e.details)
    }
    return env.data
  }
}
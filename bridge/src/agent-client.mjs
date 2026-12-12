// bridge/src/agent-client.mjs —— 只认 Agent 的 HTTP 信封 {ok,data,error}，不含任何业务逻辑。
export class AgentError extends Error {
  constructor(code, message, details) {
    super(message || code)
    this.code = code
    this.details = details || undefined
  }
}

export class AgentClient {
  constructor(baseUrl, token = process.env.AGENT_TOKEN || '') {
    this.base = baseUrl.replace(/\/+$/, '')
    this.token = token
    if (token) {
      const target = new URL(this.base)
      if (target.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(target.hostname) || target.username || target.password) {
        throw new AgentError('E_AGENT_AUTH_TARGET', '带令牌的 Agent 仅允许本机 HTTP 地址')
      }
    }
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
        headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
        redirect: 'error',
        body,
        signal: AbortSignal.timeout(timeout),
      })
    } catch (err) {
      if (method !== 'GET') throw new AgentError('E_RESULT_UNKNOWN', `Agent 动作结果不明：${err.message}；禁止自动重放`, { base: this.base, automaticReplay: false })
      throw new AgentError('E_AGENT_UNREACHABLE', `Agent 不可达：${err.message}`, { base: this.base })
    }
    let text
    try { text = await res.text() }
    catch (err) {
      throw new AgentError(method === 'GET' ? 'E_AGENT_BAD_ENVELOPE' : 'E_RESULT_UNKNOWN', `Agent 响应未读完：${err.message}`, { automaticReplay: false })
    }
    let env
    try {
      env = JSON.parse(text)
    } catch {
      throw new AgentError(method === 'GET' ? 'E_AGENT_BAD_ENVELOPE' : 'E_RESULT_UNKNOWN', `响应不是 JSON（HTTP ${res.status}）`, { sample: text.slice(0, 200), automaticReplay: false })
    }
    if (!env || (env.ok !== true && env.ok !== false) || (env.ok === false && !env.error?.code)) {
      throw new AgentError(method === 'GET' ? 'E_AGENT_BAD_ENVELOPE' : 'E_RESULT_UNKNOWN', `Agent 响应缺少执行结果（HTTP ${res.status}）`, { automaticReplay: false })
    }
    if (env.ok === false) {
      const e = env.error
      throw new AgentError(e.code, e.message || `HTTP ${res.status}`, e.details)
    }
    return env.data
  }
}
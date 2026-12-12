import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import { AgentClient } from '../src/agent-client.mjs'

test('authorized local transport forwards bearer and unchanged envelopes', async () => {
  let seen
  const server = http.createServer((req, res) => {
    seen = { authorization: req.headers.authorization, path: req.url }
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ ok: true, data: { engine: 'BlackBox' }, error: null }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const client = new AgentClient(`http://127.0.0.1:${server.address().port}`, 'test-session-token')
    assert.deepEqual(await client.call({ http: { method: 'GET', path: '/v1/env/status' } }), { engine: 'BlackBox' })
    assert.deepEqual(seen, { authorization: 'Bearer test-session-token', path: '/v1/env/status' })
  } finally { await new Promise(resolve => server.close(resolve)) }
})

test('token cannot be sent to external hosts or through redirects', async () => {
  assert.throws(() => new AgentClient('http://example.com', 'secret'), e => e.code === 'E_AGENT_AUTH_TARGET')
  assert.throws(() => new AgentClient('https://127.0.0.1', 'secret'), e => e.code === 'E_AGENT_AUTH_TARGET')
  const server = http.createServer((req, res) => { res.writeHead(302, { location: 'http://example.com/' }); res.end() })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const client = new AgentClient(`http://127.0.0.1:${server.address().port}`, 'secret')
    await assert.rejects(client.call({ http: { method: 'GET', path: '/v1/env/status' } }), e => e.code === 'E_AGENT_UNREACHABLE')
  } finally { await new Promise(resolve => server.close(resolve)) }
})

test('unsupported capabilities remain explicit errors', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: false, data: null, error: { code: 'E_UNAVAILABLE', message: 'not implemented' } }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const client = new AgentClient(`http://127.0.0.1:${server.address().port}`, 'secret')
    await assert.rejects(client.call({ http: { method: 'GET', path: '/v1/screen/shot' } }), e => e.code === 'E_UNAVAILABLE')
  } finally { await new Promise(resolve => server.close(resolve)) }
})

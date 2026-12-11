#!/usr/bin/env node
// tools/dev.mjs —— 一条命令起全套：Agent(mock) + 控制台，Ctrl-C 一起收。
import { spawn } from 'node:child_process'

const NODE = process.env.DSH_NODE_BIN || 'node'
const procs = []
const start = (name, args) => {
  const p = spawn(NODE, args, { stdio: ['ignore', 'inherit', 'inherit'] })
  p.on('exit', (code) => { if (code) console.error(`[${name}] 退出 code=${code}`) })
  procs.push(p)
  return p
}
const shutdown = () => { for (const p of procs) p.kill(); process.exit(0) }
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

const adapter = process.argv.includes('--host') ? '--host' : '--mock'
start('agent', ['agent/src/agent.mjs', adapter, '--port', '7801'])
start('console', ['bridge/src/http.mjs', '--port', '7800', '--agent-url', 'http://127.0.0.1:7801'])
console.log('agent   http://127.0.0.1:7801')
console.log('console http://127.0.0.1:7800/')
setTimeout(() => start('mcp', ['bridge/src/server.mjs', '--agent-url', 'http://127.0.0.1:7801']), 300)
console.log('MCP     stdio（接客户端时单独起 bridge/src/server.mjs）')
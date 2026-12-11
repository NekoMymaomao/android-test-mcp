#!/usr/bin/env node
// tools/dev.mjs —— 一条命令起全套：Agent(mock) + 控制台，Ctrl-C 一起收。
// 所有进程日志写到 reports/logs/dev-<日期>.log（项目内，按天一个文件，追加不覆盖）。
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'

const NODE = process.env.DSH_NODE_BIN || 'node'
const LOG = new URL('../reports/logs/', import.meta.url).pathname
mkdirSync(LOG, { recursive: true })
const DAY = new Date().toISOString().slice(0, 10)
const LOGFILE = `${LOG}dev-${DAY}.log`
const log = (s) => {
  const line = `[${new Date().toISOString()}] ${s}\n`
  appendFileSync(LOGFILE, line)
  process.stdout.write(line)
}

const procs = []
const start = (name, args) => {
  const p = spawn(NODE, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  p.stdout.on('data', (d) => log(`[${name}] ${d.toString().trimEnd()}`))
  p.stderr.on('data', (d) => log(`[${name}:err] ${d.toString().trimEnd()}`))
  p.on('exit', (code) => { if (code) log(`[${name}] 退出 code=${code}`) })
  procs.push(p)
  return p
}
const shutdown = () => { log('shutdown'); for (const p of procs) p.kill(); process.exit(0) }
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

const adapter = process.argv.includes('--host') ? '--host' : '--mock'
start('agent', ['agent/src/agent.mjs', adapter, '--port', '7801'])
start('console', ['bridge/src/http.mjs', '--port', '7800', '--agent-url', 'http://127.0.0.1:7801'])
log(`日志文件：${LOGFILE}`)
log('agent   http://127.0.0.1:7801')
log('console http://127.0.0.1:7800/')

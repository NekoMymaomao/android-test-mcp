// tools/probe.mjs —— 设备通道能力矩阵：把「能做什么、不能做什么、缺哪个权限」变成可复读的证据。
// 用法：node tools/probe.mjs [--json 路径]
import { execFile } from 'node:child_process'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const argOf = (k, d) => {
  const i = process.argv.indexOf(k)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : d
}

const CHECKS = [
  { name: 'sdk', bin: 'getprop', args: ['ro.build.version.sdk'], want: 'rc=0' },
  { name: 'selinux-context', bin: 'cat', args: ['/proc/self/attr/current'], want: 'rc=0' },
  { name: 'binder-node', bin: 'ls', args: ['-l', '/dev/binderfs/binder'], want: 'rc=0' },
  { name: 'cmd-package-list', bin: '/system/bin/cmd', args: ['package', 'list', 'packages'], want: 'rc=0', note: '只读，无权限要求' },
  { name: 'cmd-package-install', bin: '/system/bin/cmd', args: ['package', 'install', '/nonexist.apk'], want: 'rc=0', note: '仅验到「能进到打开文件」这一步，不等于装得成功' },
  { name: 'input-inject', bin: '/system/bin/input', args: ['keyevent', '3'], want: 'rc=0', note: '需要 INJECT_EVENTS' },
  { name: 'screencap', bin: '/system/bin/screencap', args: ['-p', '/data/local/tmp/_probe.png'], want: 'rc=0', note: '需要 READ_FRAME_BUFFER' },
  { name: 'dumpsys-window', bin: '/system/bin/dumpsys', args: ['window', 'displays'], want: 'rc=0', reject: "Can't find service", note: '需要 service 查找权限' },
  { name: 'uiautomator-dump', bin: '/system/bin/uiautomator', args: ['dump', '/data/local/tmp/_probe.xml'], want: 'rc=0', note: '需要 shell 域' },
]

const run = (bin, args) =>
  new Promise((res) => {
    execFile(bin, args, { timeout: 8000, maxBuffer: 1 << 20, env: { ...process.env, PATH: '/system/bin:/system/xbin' } }, (e, stdout, stderr) => {
      res({ rc: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: String(stdout || '').trim(), err: String(stderr || '').trim() })
    })
  })

const rows = []
for (const c of CHECKS) {
  const r = await run(c.bin, c.args)
  const errLine = (r.err.split('\n').find((l) => /Exception|denied|Failed|Can't|Error/.test(l)) || '').trim()
  rows.push({
    name: c.name,
    cmd: `${c.bin} ${c.args.join(' ')}`,
    rc: r.rc,
    ok: r.rc === 0 && !(c.reject && (r.out + r.err).includes(c.reject)),
    evidence: (r.out.split('\n')[0] || errLine || '').slice(0, 160),
    note: c.note || '',
  })
}

const summary = {
  probedAt: new Date().toISOString(),
  ok: rows.filter((r) => r.ok).map((r) => r.name),
  blocked: rows.filter((r) => !r.ok).map((r) => r.name),
  rows,
}
const out = argOf('--json', 'docs/evidence/device-capability.json')
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, JSON.stringify(summary, null, 2) + '\n')

console.log(`可用 ${summary.ok.length} 项：${summary.ok.join(', ') || '无'}`)
console.log(`受限 ${summary.blocked.length} 项：${summary.blocked.join(', ') || '无'}`)
for (const r of rows) console.log(`${r.ok ? '✓' : '✗'} ${r.name.padEnd(20)} ${r.evidence}`)
console.log(`\n证据写入 ${out}`)
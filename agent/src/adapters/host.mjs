// agent/src/adapters/host.mjs —— 真机适配层：只用本机实测可用的通道，其余如实报不可用。
// 依据 docs/evidence/device-capability.json：应用域可用 cmd/am 只读面；注入与截屏需无障碍或 Shizuku。
import { execFile } from 'node:child_process'
import { httpError } from './mock.mjs'

const ANDROID_PATH = '/system/bin:/system/xbin'
// Waydroid 模式：CI Linux runner 上设 WAYDROID_CMD="sudo waydroid shell"，
// 所有 Android 命令经容器内 shell 执行（容器内 binder 完整，pm/am/input/uiautomator 可用）。
// 未设时保持原应用域行为（只读面 + 如实降级）。
const WAYDROID_CMD = (process.env.WAYDROID_CMD || '').trim()
const wayParts = WAYDROID_CMD ? WAYDROID_CMD.split(/\s+/) : null
const run = (bin, args, timeout = 8000) => {
  const [cmd, prefix] = wayParts ? [wayParts[0], wayParts.slice(1)] : [bin, []]
  const fullArgs = wayParts ? [...prefix, bin, ...args] : args
  return new Promise((res) => {
    execFile(cmd, fullArgs, { timeout, maxBuffer: 1 << 20, env: { ...process.env, PATH: wayParts ? process.env.PATH : ANDROID_PATH } }, (e, stdout, stderr) => {
      const er = String(stderr || '')
      const stopped = /container is STOPPED|container is not running|cannot access|No such file/i.test(er)
      const rc = e ? (typeof e.code === 'number' ? e.code : 1) : (stopped ? 1 : 0)
      res({ rc, out: String(stdout || '').trim(), err: er.trim(), stopped })
    })
  })
}
const inWaydroid = () => !!WAYDROID_CMD

const needChannel = (what, need) => {
  throw httpError('E_CHANNEL_UNAVAILABLE', `${what} 需要${need}通道，当前未就绪`, {
    need, enable: need === '无障得' ? '' : (need === '无障碍' ? '系统设置 → 无障碍 → DeepCode 设备控制' : '壳设置页 → 手机控制 → 连接 Shizuku'),
  })
}

export function createHostAdapter() {
  const cache = { transformVersion: 1, sdk: null }
  const host = {}
  Object.assign(host, {
    transformVersion: () => cache.transformVersion,
    envStatus: async () => {
      const pkgs = await run('/system/bin/cmd', ['package', 'list', 'packages'])
      return {
        state: pkgs.rc === 0 ? 'running' : 'degraded',
        form: inWaydroid() ? 'waydroid' : 'C',
        formLabel: inWaydroid() ? 'Waydroid 容器（CI Linux runner，容器内 binder 完整）' : '宿主直连（应用域只读通道可用，注入面待通道）',
        rootfsVersion: 'none',
        capabilitySet: ['pkg:list', 'am:start', 'binder:open', ...(inWaydroid() ? ['input:inject', 'ui-tree:uiautomator', 'log:logcat'] : [])],
        degraded: inWaydroid() ? [] : ['input:无 INJECT_EVENTS', 'screen:无 READ_FRAME_BUFFER', 'ui-tree:需无障碍', 'privileged-shell:需 Shizuku'],
      }
    },
    deviceInfo: async () => {
      const sdk = await run('getprop', ['ro.build.version.sdk'])
      const abi = await run('getprop', ['ro.product.cpu.abi'])
      cache.sdk = sdk.out
      return { sdk: Number(sdk.out || 0), abi: abi.out, model: inWaydroid() ? 'waydroid' : 'host', displayId: 0, transformVersion: cache.transformVersion,
        channels: { accessibility: inWaydroid() ? 'waydroid-shell' : 'absent', shizuku: 'absent', appDomainCmd: 'ready' } }
    },
    appState: async ({ pkg }) => {
      const list = await run('/system/bin/cmd', ['package', 'list', 'packages'])
      const installed = !!pkg && list.out.split('\n').some((l) => l === `package:${pkg}`)
      return { pkg: pkg || null, installed, state: installed ? 'installed' : 'not_installed', foreground: null, note: '前后台需无障碍/Shizuku 查询' }
    },
    appLaunch: async ({ pkg }) => {
      if (!pkg) throw httpError('E_PKG_ARG', 'pkg 必填')
      const r = await run('monkey', ['-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1'], 15000)
      const ok = r.rc === 0 && /Events injected/.test(r.out + r.err)
      return { pkg, state: ok ? 'launch_requested' : 'failed', stderr: r.err.slice(0, 400), verifiedBy: 'monkey' }
    },
    appStop: async ({ pkg }) => {
      const r = await run('/system/bin/am', ['force-stop', pkg])
      return { pkg, state: r.rc === 0 ? 'stopped' : 'failed', stderr: r.err.slice(0, 300) }
    },
    appClear: async ({ pkg }) => {
      const r = await run('/system/bin/pm', ['clear', pkg])
      return { pkg, cleared: /Success/.test(r.out), stderr: r.err.slice(0, 300) }
    },
    uiTree: async ({ compact } = {}) => {
      if (!inWaydroid()) needChannel('视图树', '无障碍')
      const p = '/sdcard/.android-test-mcp-window.xml'
      // uiautomator 的提示文本各版本拼写不一（hierchary/hierarchy），不依赖它判成功；
      // 以最终 XML 是否可解析为准，headless 空树也算正常返回（nodes 为空）。
      await run('uiautomator', ['dump', p], 15000)
      const x = await run('cat', [p])
      // uiautomator XML -> 与 mock 同形的节点（bounds "[x1,y1][x2,y2]" -> [x1,y1,x2,y2]）
      const nodes = [...x.out.matchAll(/<node\b([^>]*)\/?>/g)].map((m, i) => {
        const at = (k) => (m[1].match(new RegExp(k + '="([^"]*)"')) || [])[1] || ''
        const b = (at('bounds').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/) || []).slice(1).map(Number)
        return { id: 'n' + i, rid: at('resource-id'), class: at('class'), text: at('text'), desc: at('content-desc'), bounds: b.length === 4 ? b : [0, 0, 0, 0], clickable: at('clickable') === 'true', enabled: at('enabled') !== 'false', selected: at('selected') === 'true' }
      })
      return { transformVersion: cache.transformVersion, displayId: 0, screen: [0, 0], page: '', nodes: compact ? nodes.filter((n) => n.clickable || n.text || n.rid) : nodes, note: nodes.length ? '' : '空树（headless 未渲染窗口时属正常）' }
    },
    uiTap: async ({ x, y, transformVersion }) => {
      if (!inWaydroid()) needChannel('坐标注入', '无障碍')
      if (transformVersion !== cache.transformVersion) throw httpError('E_UI_TRANSFORM_STALE', 'transformVersion 已过期', { expected: cache.transformVersion, got: transformVersion })
      const r = await run('input', ['tap', String(x), String(y)])
      return { hit: { x, y }, delivered: r.rc === 0, transformVersion: cache.transformVersion, stderr: r.err.slice(0, 200) }
    },
    uiInput: async ({ text, rid }) => {
      if (!inWaydroid()) needChannel('文本输入', '无障碍')
      const r = await run('input', ['text', String(text).replace(/\s/g, '%s')])
      return { rid: rid || null, text, delivered: r.rc === 0, verified: false, stderr: r.err.slice(0, 200) }
    },
    uiSwipe: async ({ x1, y1, x2, y2, durationMs = 300 }) => {
      if (!inWaydroid()) needChannel('滑动', '无障碍')
      const r = await run('input', ['swipe', String(x1), String(y1), String(x2), String(y2), String(durationMs)])
      return { delivered: r.rc === 0, stderr: r.err.slice(0, 200) }
    },
    uiFind: async (q) => {
      const t = await host.uiTree({ compact: false })
      return { matches: t.nodes.filter((n) => (q.rid ? n.rid === q.rid : true) && (q.text ? n.text === q.text : true) && (q.class ? n.class === q.class : true)) }
    },
    logRead: async () => {
      // 应用域可读自己的日志缓冲区；第三方 app 日志需 shell/Shizuku
      const r = await run('/system/bin/logcat', ['-d', '-t', '50'])
      if (r.rc !== 0) needChannel('日志读取', 'Shizuku')
      const entries = r.out.split('\n').filter(Boolean).slice(-50).map((line, i) => ({ ts: new Date().toISOString(), level: 'I', tag: 'logcat', pid: 0, msg: line, i }))
      return { entries, nextCursor: String(entries.length), total: entries.length, scope: 'app-buffer' }
    },
    logWait: async ({ pattern }) => {
      const r = await run('/system/bin/logcat', ['-d', '-t', '200'])
      const re = new RegExp(pattern || '.', 'i')
      const line = r.out.split('\n').find((l) => re.test(l))
      return { matched: !!line, entry: line ? { msg: line } : null }
    },
    screenshot: async () => needChannel('截屏', 'Shizuku'),
    previewFrame: async () => needChannel('实时画面', 'Shizuku'),
    devOverlay: async ({ mode }) => ({ debugLayout: mode !== 'off', pointerLocation: mode !== 'off', verified: false, note: '实际写入需 Shizuku（settings put）' }),
    deviceKey: async () => needChannel('按键注入', '无障碍'),
    deviceRotate: async () => { cache.transformVersion += 1; return { transformVersion: cache.transformVersion, refreshRequired: true, applied: false, note: '旋转需 Shizuku 或无障碍' } },
    deviceZoom: async () => needChannel('缩放', 'Shizuku'),
    snapshot: async () => ({ snapshotId: 'host-' + Date.now(), bytes: 0, note: '宿主态快照需 app data 访问（Shizuku）', ok: false }),
    rollback: async () => needChannel('回滚', 'Shizuku'),
    filesList: async ({ dir }) => {
      const r = await run('/system/bin/ls', ['-l', dir || '/sdcard/Download'])
      const entries = r.out.split('\n').slice(1).filter(Boolean).map((l) => {
        const p = l.split(/\s+/)
        return { name: p.slice(7).join(' '), size: Number(p[4] || 0), dir: (p[0] || '').startsWith('d') }
      })
      return { dir: dir || '/sdcard/Download', entries }
    },
    fileGet: async ({ path }) => {
      const r = await run('/system/bin/cat', [path])
      return { path, text: r.out.slice(0, 64 * 1024), bytes: Buffer.byteLength(r.out), truncated: r.out.length > 64 * 1024 }
    },
    filePut: async ({ path, text = '' }) => {
      const fs = await import('node:fs/promises')
      await fs.writeFile(path, text)
      return { path, written: Buffer.byteLength(text) }
    },
    perfReport: async () => ({ launch: null, note: '需无障碍/Shizuku 取 gfxinfo 与 meminfo', ok: false }),
    metrics: async () => ({ uptimeSec: Math.round(process.uptime()) }),
    deviceVolume: async () => needChannel('音量控制', '无障碍'),
    popupPolicy: async () => ({ action: 'report_only', rules: [] }),
    reset: async () => needChannel('环境重置（清数据+复位显示参数）', 'Shizuku'),
    clockGet: async () => ({ mode: 'real', offsetMs: 0, note: '真机时钟控制需 Shizuku' }),
    clockSet: async () => needChannel('时钟控制', 'Shizuku'),
    flagsGet: async () => ({}),
    flagsSet: async () => needChannel('特性开关覆写', 'Shizuku'),
    deeplink: async ({ uri }) => {
      const r = await run('/system/bin/am', ['start', '-a', 'android.intent.action.VIEW', '-d', String(uri || '')], 15000)
      const ok = r.rc === 0 && /Starting:/.test(r.out) && !/Exception/.test(r.out + r.err)
      return { uri, state: ok ? 'launch_requested' : 'failed', stderr: r.err.slice(0, 300), verifiedBy: 'am start -d' }
    },
    push: async () => needChannel('FCM 模拟下发', 'Shizuku'),
    camera: async () => needChannel('相机触发', 'Shizuku'),
    applyVariant: async () => needChannel('环境变体（locale/density/深色）', 'Shizuku'),
    seed: async () => needChannel('数据预置', 'Shizuku'),
    dismissPopup: async () => needChannel('弹窗处置', 'Shizuku'),
    deviceState: async () => needChannel('虚拟设备状态注入', 'Shizuku'),
    deviceSet: async () => needChannel('虚拟设备状态注入', 'Shizuku'),
  })
  return host
}
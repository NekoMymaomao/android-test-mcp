// agent/src/adapters/mock.mjs —— 内存态设备：行为与真机同形状（信封由 agent 层统一包）。
import { createVirtualState } from '../virtual.mjs'
import { svgFrame } from '../preview.mjs'

export function createMockAdapter() {
  const virtual = createVirtualState()
  const S = {
    transformVersion: 1,
    devOverlay: { debugLayout: true, pointerLocation: true },
    variant: { locale: 'zh-CN', tz: 'Asia/Shanghai', dark: false, density: 420 },
    clock: { mode: 'real', offsetMs: 0 },
    flags: {},
    pendingPopup: null,
    popupLog: [],
    prefs: {},
    app: { pkg: 'com.demo.sample', state: 'foreground', pid: 4321, pssKb: 112_000, anr: false, crashed: false, launchMs: 640 },
    nodes: [
      { id: 'n1', rid: 'root', class: 'FrameLayout', text: '', bounds: [0, 0, 720, 1280], clickable: false },
      { id: 'n2', rid: 'input_user', class: 'EditText', text: '', desc: '用户名', bounds: [80, 300, 640, 380], clickable: true, enabled: true, selected: false },
      { id: 'n3', rid: 'input_pwd', class: 'EditText', text: '', desc: '密码', bounds: [80, 420, 640, 500], clickable: true, enabled: true, selected: false },
      { id: 'n4', rid: 'btn_login', class: 'Button', text: '登录', bounds: [80, 560, 640, 640], clickable: true, enabled: true, selected: false },
      { id: 'n5', rid: 'label_home', class: 'TextView', text: '未登录', bounds: [80, 60, 640, 120], clickable: false, enabled: true, selected: false },
    ],
    page: 'login',
    logs: [
      { ts: '2026-11-20T12:00:00Z', level: 'I', tag: 'SampleApp', pid: 4321, msg: 'Activity onCreate' },
      { ts: '2026-11-20T12:00:01Z', level: 'W', tag: 'SampleApp', pid: 4321, msg: 'slow frame 32ms' },
    ],
    snapshots: new Map(),
    files: { '/sdcard/Download': [{ name: 'a.txt', size: 12, dir: false }, { name: 'logs', size: 0, dir: true }] },
    cases: [],
    metrics: { requests: 0, errors: 0, wsConnections: 0 },
  }
  const clone = (v) => JSON.parse(JSON.stringify(v))
  const INITIAL = clone({ app: S.app, nodes: S.nodes, page: S.page, variant: S.variant, clock: S.clock, flags: S.flags, prefs: S.prefs, pendingPopup: S.pendingPopup, volume: 8 })
  const hit = (x, y) => S.nodes.find((n) => n.clickable && x >= n.bounds[0] && x <= n.bounds[2] && y >= n.bounds[1] && y <= n.bounds[3])
  const stamp = () => new Date().toISOString()
  const log = (level, tag, msg) => S.logs.push({ ts: stamp(), level, tag, pid: S.app.pid, msg })

  const api = {
    _state: S,
    transformVersion: () => S.transformVersion,
    envStatus: () => ({
      state: 'running', form: 'C',
      formLabel: '宿主直连 + 虚拟屏（无容器 Android 运行时）',
      rootfsVersion: 'none', capabilitySet: ['ui-tree:text', 'input:shell', 'screen:virtual-display', 'dev-overlay'],
      degraded: ['container-internal-pm(不可用，见评审 F1)'],
    }),
    deviceInfo: () => ({ sdk: 35, abi: 'arm64-v8a', model: 'mock-device', displayId: 0, screen: [720, 1280], transformVersion: S.transformVersion,
      channels: { accessibility: 'ready', shizuku: 'absent', adb: 'none' } }),
    appState: () => ({ ...S.app, page: S.page }),
    appLaunch: ({ pkg }) => {
      if (!pkg) throw httpError('E_PKG_ARG', 'pkg 必填')
      S.app = { ...S.app, pkg, state: 'foreground', anr: false, crashed: false }
      S.page = 'login'
      log('I', 'Agent', `launch ${pkg}`)
      const popup = S.pendingPopup ? { text: S.pendingPopup.text, classes: ['Button'] } : null
      return { pkg, state: 'foreground', launchMs: 640, firstTreeOk: S.nodes.length > 0, popup, variant: { ...S.variant } }
    },
    appStop: ({ pkg }) => {
      S.app = { ...S.app, pkg: pkg || S.app.pkg, state: 'stopped' }
      log('I', 'Agent', 'force-stop')
      return { state: 'stopped' }
    },
    appClear: ({ pkg }) => {
      S.app = { ...S.app, pkg: pkg || S.app.pkg, state: 'stopped' }
      S.page = 'login'
      return { cleared: true }
    },
    uiTree: ({ compact = true } = {}) => {
      const nodes = compact ? S.nodes.filter((n) => n.clickable || n.rid || n.text) : S.nodes
      return { transformVersion: S.transformVersion, displayId: 0, screen: [720, 1280], page: S.page, nodes }
    },
    uiTap: ({ x, y, transformVersion }) => {
      if (typeof x !== 'number' || typeof y !== 'number') throw httpError('E_UI_ARGS', 'x/y 必填')
      if (transformVersion !== S.transformVersion) {
        throw httpError('E_UI_TRANSFORM_STALE', 'transformVersion 已过期，重新 ui_dump', { expected: S.transformVersion, got: transformVersion })
      }
      const node = hit(x, y)
      if (!node) return { hit: null, transformVersion: S.transformVersion, note: '落点无控件' }
      node.selected = !node.selected
      if (node.rid === 'btn_login') {
        S.page = 'home'
        S.nodes = S.nodes.map((n) => (n.rid === 'label_home' ? { ...n, text: '已登录' } : n))
        log('I', 'SampleApp', 'login ok')
      }
      log('I', 'Agent', `tap ${node.rid} @${x},${y}`)
      return { hit: { id: node.id, rid: node.rid }, selected: node.selected, transformVersion: S.transformVersion, page: S.page }
    },
    uiInput: ({ text, rid }) => {
      if (typeof text !== 'string') throw httpError('E_UI_ARGS', 'text 必填')
      const node = rid ? S.nodes.find((n) => n.rid === rid) : S.nodes.find((n) => n.class === 'EditText' && n.selected) || S.nodes.find((n) => n.class === 'EditText')
      if (!node) throw httpError('E_UI_NO_FOCUS', '没有可输入的节点')
      node.text = text
      log('I', 'Agent', `input -> ${node.rid}`)
      return { rid: node.rid, text: node.text, verified: true }
    },
    uiSwipe: () => ({ swiped: true }),
    uiFind: ({ rid, text, class: cls }) => ({
      matches: S.nodes.filter((n) => (rid ? n.rid === rid : true) && (text ? (n.text || '') === text : true) && (cls ? n.class === cls : true)),
    }),
    logRead: ({ cursor, limit = 50 }) => {
      const from = Number(cursor || 0)
      const slice = S.logs.slice(from, from + Math.min(limit, 200))
      return { entries: slice, nextCursor: String(from + slice.length), total: S.logs.length }
    },
    logWait: ({ pattern, timeoutMs = 3000 }) => {
      const re = new RegExp(pattern || '.')
      const found = S.logs.find((l) => re.test(l.msg))
      return { matched: !!found, entry: found || null, waitedMs: found ? 0 : timeoutMs }
    },
    screenshot: ({ overlayBounds = false } = {}) => ({
      mime: 'image/png', bytes: 48_213, partial: false, uri: 'mock://shot/0', overlayBounds,
      transformVersion: S.transformVersion,
    }),
    devOverlay: ({ mode } = {}) => {
      if (mode === 'on' || mode === undefined) S.devOverlay = { debugLayout: true, pointerLocation: true }
      if (mode === 'off') S.devOverlay = { debugLayout: false, pointerLocation: false }
      return { ...S.devOverlay, verified: true }
    },
    deviceKey: ({ key }) => {
      const valid = ['power', 'back', 'home', 'recents', 'volume_up', 'volume_down', 'camera']
      if (!valid.includes(key)) throw httpError('E_DEV_KEY', `未知按键 ${key}`, { valid })
      if (key === 'home') S.page = 'home'
      return { key, delivered: true }
    },
    deviceRotate: ({ degrees = 90 }) => {
      S.transformVersion += 1 // §7.1：显示参数变更必须递增
      S.nodes = S.nodes.map((n) => ({ ...n, bounds: [n.bounds[1], n.bounds[0], n.bounds[3], n.bounds[2]] }))
      const screen = [720, 1280]
      return { degrees, transformVersion: S.transformVersion, screen: [screen[1], screen[0]], refreshRequired: true }
    },
    deviceZoom: ({ density }) => ({ density, transformVersion: ++S.transformVersion, refreshRequired: true }),
    snapshot: ({ note } = {}) => {
      const id = 'snap-' + (S.snapshots.size + 1)
      S.snapshots.set(id, clone({ app: S.app, nodes: S.nodes, page: S.page, logs: S.logs }))
      return { snapshotId: id, note: note || '', bytes: JSON.stringify(S.snapshots.get(id)).length }
    },
    rollback: ({ snapshotId }) => {
      const snap = S.snapshots.get(snapshotId)
      if (!snap) throw httpError('E_ENV_NO_SNAPSHOT', `快照不存在 ${snapshotId}`)
      Object.assign(S, clone(snap))
      return { snapshotId, restored: true, ms: 12 }
    },
    filesList: ({ dir = '/sdcard/Download' }) => ({ dir, entries: S.files[dir] || [] }),
    fileGet: ({ path }) => ({ path, text: 'mock file content\n', bytes: 20 }),
    filePut: ({ path, text = '' }) => ({ path, written: Buffer.byteLength(text) }),
    perfReport: () => ({
      launch: { coldMs: 640, warmMs: 420, launchMaxMs: 1500, ok: true },
      fps: { avg: 58.2, jankFrames: 3 }, mem: { pssKb: S.app.pssKb }, cpu: { percent: 12.4 }, apkBytes: 8_400_000,
    }),
    metrics: () => ({ ...S.metrics, uptimeSec: Math.round(process.uptime()) }),
    caseList: () => ({ cases: S.cases }),
    caseRun: (args) => ({ caseRunId: 'run-' + Date.now(), ...args }),
    deviceVolume: ({ delta = 0, set } = {}) => {
      S.volume = set !== undefined ? Math.max(0, Math.min(15, set)) : Math.max(0, Math.min(15, (S.volume ?? 8) + delta))
      return { volume: S.volume, max: 15 }
    },
    popupPolicy: ({ action } = {}) => ({ action: action || 'report_only', rules: ['permission', 'anr', 'crash', 'update', 'ad'] }),
    applyVariant: (v = {}) => {
      const next = { ...S.variant, ...v }
      const densityChanged = next.density !== S.variant.density
      S.variant = next
      if (densityChanged) S.transformVersion += 1
      log('I', 'Agent', `variant ${JSON.stringify(next)}`)
      return { variant: { ...S.variant }, transformVersion: S.transformVersion, densityChanged }
    },
    seed: ({ preset = 'login', values = {} } = {}) => {
      S.prefs = { ...(values.prefs || {}) }
      S.page = 'login'
      if (values.user) S.nodes = S.nodes.map((n) => (n.rid === 'input_user' ? { ...n, text: String(values.user) } : n))
      if (values.pendingPopup) S.pendingPopup = { text: String(values.pendingPopup) }
      return { preset, page: S.page, prefs: S.prefs, pendingPopup: S.pendingPopup ? S.pendingPopup.text : null }
    },
    dismissPopup: ({ action } = {}) => {
      const p = S.pendingPopup
      S.pendingPopup = null
      S.popupLog.push({ action, text: p?.text || null, ts: stamp() })
      return { dismissed: !!p, action, logged: S.popupLog.length }
    },
    previewFrame: ({ overlayBounds = true } = {}) => ({
      mime: 'image/svg+xml',
      svg: svgFrame({ screen: [720, 1280], nodes: S.nodes, page: S.page, transformVersion: S.transformVersion, overlayBounds }),
      transformVersion: S.transformVersion,
      partial: false,
    }),
    reset: () => {
      Object.assign(S, clone(INITIAL))
      S.logs = []
      S.snapshots = new Map()
      S.popupLog = []
      log('I', 'Agent', 'env reset')
      return { state: 'running', reset: true, transformVersion: S.transformVersion }
    },
    clockGet: () => ({ ...S.clock }),
    clockSet: ({ mode, offsetMs } = {}) => {
      const valid = ['real', 'freeze', 'offset']
      if (mode !== undefined && !valid.includes(mode)) throw httpError('E_CLOCK_MODE', `mode 只能是 ${valid.join('/')}`, { valid })
      if (offsetMs !== undefined && typeof offsetMs !== 'number') throw httpError('E_CLOCK_ARG', 'offsetMs 需数字')
      if (mode !== undefined) S.clock.mode = mode
      if (offsetMs !== undefined) S.clock.offsetMs = offsetMs
      return { ...S.clock, applied: true }
    },
    flagsGet: () => ({ ...S.flags }),
    flagsSet: ({ key, value, clear } = {}) => {
      if (clear) { S.flags = {}; return { cleared: true, flags: {} } }
      if (!key) throw httpError('E_FLAGS_ARG', 'key 必填')
      S.flags[key] = value
      return { key, value, flags: { ...S.flags } }
    },
    deeplink: ({ uri } = {}) => {
      if (!uri) throw httpError('E_DEEPLINK_ARG', 'uri 必填')
      S.page = 'deeplink'
      log('I', 'Agent', `deeplink ${uri}`)
      return { uri, page: S.page, handled: true }
    },
    push: ({ title = '测试推送', body = '' } = {}) => {
      log('I', 'FCM', `push ${title}: ${body}`)
      return { delivered: true, title, body, via: 'mock-messaging' }
    },
    camera: () => {
      log('I', 'Agent', 'camera trigger')
      return { triggered: true, key: 'camera' }
    },
    deviceState: ({ domain } = {}) => virtual.get(domain),
    deviceSet: ({ domain, patch } = {}) => virtual.set(domain, patch || {}),
  }
  return api
}

export function httpError(code, message, details) {
  const e = new Error(message || code)
  e.code = code
  e.details = details
  return e
}
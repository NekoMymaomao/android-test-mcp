// console/app.js —— 零构建 SPA：每个 Tab 一个渲染函数，数据只来自 /api/*（Agent 是唯一事实源）。
const $ = (s, r = document) => r.querySelector(s)
const view = () => $('#view')

const api = async (path, body) => {
  const r = await fetch('/api' + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const env = await r.json().catch(() => ({ ok: false, error: { message: 'bad json' } }))
  if (!env.ok) throw Object.assign(new Error(env.error?.message || 'API error'), { code: env.error?.code, details: env.error?.details })
  return env.data
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const box = (title, obj) => `<section class="card"><h2>${title}</h2><pre>${esc(JSON.stringify(obj, null, 2))}</pre></section>`
const table = (rows, cols) => `<table><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td>${esc(r[c])}</td>`).join('')}</tr>`).join('')}</tbody></table>`

let treeCache = { transformVersion: 0, nodes: [] }

const tabs = {
  async dash() {
    const [env, dev, app, met] = await Promise.all([api('/env/status'), api('/device'), api('/app/state'), api('/metrics')])
    view().innerHTML = `<div class="grid">
      ${box('环境', env)}${box('设备', dev)}${box('app', app)}${box('Agent 指标', met)}</div>
      <section class="card"><h2>通道</h2>${table(Object.entries(dev.channels || {}).map(([k, v]) => ({ 通道: k, 状态: v })), ['通道', '状态'])}</section>`
  },

  async logs() {
    const data = await api('/log/read?cursor=0&limit=100')
    view().innerHTML = `<section class="card"><h2>日志（${data.entries.length} / 共 ${data.total}）</h2>
      <div class="row"><input id="kw" placeholder="过滤关键字"><button id="ref">刷新</button></div>
      ${table(data.entries.map((e) => ({ ts: e.ts, lv: e.level, tag: e.tag, msg: e.msg })), ['ts', 'lv', 'tag', 'msg'])}</section>`
    $('#ref').onclick = () => tabs.logs()
    $('#kw').oninput = (e) => {
      const kw = e.target.value.toLowerCase()
      view().querySelectorAll('tbody tr').forEach((tr) => { tr.style.display = tr.textContent.toLowerCase().includes(kw) ? '' : 'none' })
    }
  },

  async tree() {
    const t = await api('/ui/tree')
    treeCache = t
    view().innerHTML = `<section class="card"><h2>视图树 · page=${esc(t.page || '-')} · tv=${t.transformVersion}</h2>
      <p class="hint">点击行的 bounds 中心即注入 tap（带当前 transformVersion）。屏幕 ${t.screen.join('×')}</p>
      ${table(t.nodes.map((n) => ({ rid: n.rid, class: n.class, text: n.text, desc: n.desc || '', bounds: n.bounds.join(','), clickable: n.clickable, selected: n.selected })), ['rid', 'class', 'text', 'desc', 'bounds', 'clickable', 'selected'])}
      <div id="tapOut" class="out"></div></section>`
    view().querySelectorAll('tbody tr').forEach((tr, i) => {
      tr.onclick = async () => {
        const n = treeCache.nodes[i]
        const [x1, y1, x2, y2] = n.bounds
        const x = Math.round((x1 + x2) / 2), y = Math.round((y1 + y2) / 2)
        try {
          const r = await api('/ui/tap', { x, y, transformVersion: treeCache.transformVersion })
          $('#tapOut').textContent = `tap (${x},${y}) → ${JSON.stringify(r)}`
          await tabs.tree()
        } catch (e) {
          $('#tapOut').textContent = `${e.code}: ${e.message}`
        }
      }
    })
  },

  async preview() {
    view().innerHTML = `<section class="card"><h2>实时预览（SSE 推帧）</h2>
      <div class="row"><button id="pvStart">开始</button><button id="pvStop">停止</button><button id="pvShot">截图</button><span id="pvInfo" class="hint"></span></div>
      <div id="pvFrame" class="frame"></div><div id="pvOut" class="out"></div></section>`
    let uri = null
    const es = new EventSource('/api/preview')
    window.__pvEs = es
    es.addEventListener('frame', (e) => {
      const d = JSON.parse(e.data)
      if (uri) URL.revokeObjectURL(uri)
      uri = URL.createObjectURL(new Blob([d.svg], { type: 'image/svg+xml' }))
      $('#pvFrame').innerHTML = `<img src="${uri}" alt="preview" style="max-width:360px;border:1px solid var(--line);border-radius:8px">`
      $('#pvInfo').textContent = `tv=${d.transformVersion} · frames=${d.frames ?? '-'} · ${d.mime}`
    })
    es.addEventListener('paused', () => { $('#pvInfo').textContent = '未在推帧（先点开始）' })
    $('#pvStart').onclick = async () => { $('#pvOut').textContent = JSON.stringify(await api('/preview/start', { fps: 2 })) }
    $('#pvStop').onclick = async () => { $('#pvOut').textContent = JSON.stringify(await api('/preview/stop', {})) }
    $('#pvShot').onclick = async () => { $('#pvOut').textContent = JSON.stringify(await api('/screen/shot')) }
  },

  async keys() {
    const keys = ['power', 'back', 'home', 'recents', 'volume_up', 'volume_down', 'camera']
    view().innerHTML = `<section class="card"><h2>侧栏硬件键</h2><div class="keys">${keys.map((k) => `<button data-key="${k}">${k}</button>`).join('')}</div>
      <div class="keys"><button data-act="rotate">旋转 90°</button><button data-act="zoom">density 320</button><button data-act="overlay">开布局边界/指针</button></div>
      <div id="out" class="out"></div></section>`
    view().querySelectorAll('[data-key]').forEach((b) => (b.onclick = async () => {
      const r = await api('/device/key', { key: b.dataset.key })
      $('#out').textContent = JSON.stringify(r)
    }))
    view().querySelector('[data-act="rotate"]').onclick = async () => {
      const r = await api('/device/rotate', { degrees: 90 })
      $('#out').textContent = `transformVersion → ${r.transformVersion}（下次 ui_tap 必须重取树）`
    }
    view().querySelector('[data-act="zoom"]').onclick = async () => {
      const r = await api('/device/zoom', { density: 320 })
      $('#out').textContent = JSON.stringify(r)
    }
    view().querySelector('[data-act="overlay"]').onclick = async () => {
      const r = await api('/dev/overlay', { mode: 'on' })
      $('#out').textContent = JSON.stringify(r)
    }
  },

  async cases() {
    const list = await api('/case/list')
    view().innerHTML = `<section class="card"><h2>用例</h2>
      <div class="row"><select id="pick">${(list.cases || []).map((c) => `<option>${esc(c)}</option>`).join('')}</select><button id="run">执行</button></div>
      <div id="out" class="out"></div></section>`
    $('#run').onclick = async () => {
      const path = $('#pick').value
      $('#out').textContent = '执行中…'
      const r = await api('/case/run', { path })
      $('#out').innerHTML = `state=<b>${esc(r.state)}</b> · ${r.ms}ms · 步骤 ${r.steps.length} · 断言 ${r.asserts.length}${r.rollback ? ' · 已回滚' : ''}
        <br><a href="/api/reports/${esc(r.reportHtmlPath.split('/').pop())}" target="_blank">HTML 报告</a>
        <pre>${esc(JSON.stringify({ steps: r.steps.map((s) => [s.op, s.ok]), asserts: r.asserts.map((a) => [a.assert, a.ok]) }, null, 2))}</pre>`
    }
  },

  async files() {
    view().innerHTML = `<section class="card"><h2>文件</h2>
      <div class="row"><input id="dir" value="/sdcard/Download"><button id="go">列出</button></div>
      <div id="out" class="out"></div></section>`
    $('#go').onclick = async () => {
      const r = await api('/files/list?dir=' + encodeURIComponent($('#dir').value))
      $('#out').innerHTML = table(r.entries, ['name', 'size', 'dir'])
    }
    $('#go').click()
  },

  async perf() {
    view().innerHTML = box('性能', await api('/perf/report'))
  },

  async timeline() {
    const r = await api('/timeline?limit=100')
    view().innerHTML = `<section class="card"><h2>AI 调用时间线（${r.stats.total} 条 / 失败 ${r.stats.errors}）</h2>
      ${table(r.entries.map((e) => ({ ts: e.ts, tool: e.tool, ok: e.ok, ms: e.ms, summary: (e.summary || '').slice(0, 120) })), ['ts', 'tool', 'ok', 'ms', 'summary'])}</section>`
  },
}

async function boot() {
  document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => show(b.dataset.tab)))
  try {
    const env = await api('/env/status')
    $('#env').textContent = `${env.state} · ${env.form}`
    $('#env').className = 'pill ' + (env.state === 'running' ? 'ok' : 'warn')
  } catch {
    $('#env').textContent = 'Agent 不可达'
    $('#env').className = 'pill bad'
  }
  show('dash')
  // SSE：日志实时滚动
  const es = new EventSource('/api/events')
  es.addEventListener('logs', (e) => {
    if (document.body.dataset.tab === 'logs') return // 由用户手动刷新控制
    window.__lastLogs = JSON.parse(e.data)
  })
  es.addEventListener('timeline', () => {})
}

async function show(name) {
  if (window.__pvEs) { window.__pvEs.close(); window.__pvEs = null }
  document.body.dataset.tab = name
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name))
  try {
    await tabs[name]()
  } catch (e) {
    view().innerHTML = `<section class="card bad"><h2>${e.code || 'ERROR'}</h2><pre>${esc(e.message)}\n${esc(JSON.stringify(e.details || '', null, 2))}</pre></section>`
  }
}

boot()
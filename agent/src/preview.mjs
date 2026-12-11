// agent/src/preview.mjs —— §4.2 画面预览的帧源：mock 层用 SVG 叠框帧（树 bounds 画成框），
// 真机层等截图通道就绪后换真实帧。SVG 是文本、零编码依赖，且天然就是「叠框」。
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

export function svgFrame({ screen = [720, 1280], nodes = [], page = '', transformVersion = 0, overlayBounds = true, note = '' } = {}) {
  const [w, h] = screen
  const boxes = overlayBounds
    ? nodes
        .map((n) => {
          const [x1, y1, x2, y2] = n.bounds
          const label = esc(n.text || n.desc || n.rid || '')
          const clickable = n.clickable ? '#4f8cff' : '#3a4152'
          return `<rect x="${x1}" y="${y1}" width="${x2 - x1}" height="${y2 - y1}" fill="none" stroke="${clickable}" stroke-width="${n.clickable ? 2 : 1}" rx="4"/><text x="${x1 + 6}" y="${Math.min(y1 + 16, y2 - 4)}" font-size="12" fill="#cfd6e4">${label}</text>`
        })
        .join('')
    : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="#10131a"/>${boxes}<text x="12" y="20" font-size="13" fill="#8b93a5">page=${esc(page)} tv=${transformVersion}${note ? ' · ' + esc(note) : ''}</text></svg>`
}

export function createPreviewRegistry() {
  const S = { active: false, fps: 2, startedAt: null, frames: 0 }
  return {
    start: ({ fps } = {}) => {
      S.active = true
      S.fps = Math.max(1, Math.min(10, Number(fps) || 2))
      S.startedAt = new Date().toISOString()
      S.frames = 0
      return { streamId: 'preview-1', fps: S.fps, mime: 'image/svg+xml', transport: 'sse', path: '/api/preview' }
    },
    stop: () => {
      const out = { stopped: true, frames: S.frames, activeForMs: S.startedAt ? Date.now() - Date.parse(S.startedAt) : 0 }
      S.active = false
      return out
    },
    is_active: () => S.active,
    count: () => { S.frames++; return S.frames },
  }
}
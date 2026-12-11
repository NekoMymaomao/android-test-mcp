// agent/src/virtual.mjs —— 虚拟设备状态机（§11.3.2 扩展面板的后端）。
// 只维护状态与合法取值范围，不做任何真实射频/传感器操作；host 适配层拿不到特权时如实不可用。
const CLAMP = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

export const SCHEMA = {
  network: { signal: [0, 4], type: ['LTE', 'EDGE', 'UMTS', 'CDMA', 'NR', 'NONE'], voice: ['in', 'out', 'none'], data: ['on', 'off'], operator: ['CMCC', 'CU', 'CT', 'NONE'] },
  battery: { level: [0, 100], charging: ['ac', 'usb', 'wireless', 'none'], health: ['good', 'overheat', 'dead'] },
  gps: { lat: [-90, 90], lon: [-180, 180], alt: [-500, 9000] },
  sensor: { accelerometer: ['on', 'off'], gyroscope: ['on', 'off'], rotation: [0, 359] },
}

export function createVirtualState() {
  const S = {
    network: { signal: 4, type: 'LTE', voice: 'none', data: 'on', operator: 'CMCC' },
    battery: { level: 87, charging: 'none', health: 'good' },
    gps: { lat: 39.9042, lon: 116.4074, alt: 43 },
    sensor: { accelerometer: 'on', gyroscope: 'off', rotation: 0 },
  }
  const apply = (domain, patch) => {
    const spec = SCHEMA[domain]
    if (!spec) throw Object.assign(new Error(`未知域 ${domain}`), { code: 'E_DEV_DOMAIN', details: { domains: Object.keys(SCHEMA) } })
    const out = {}
    for (const [k, v] of Object.entries(patch || {})) {
      const rule = spec[k]
      if (!rule) throw Object.assign(new Error(`${domain} 不认字段 ${k}`), { code: 'E_DEV_FIELD', details: { fields: Object.keys(spec) } })
      if (Array.isArray(rule)) {
        if (typeof rule[0] === 'number') {
          if (typeof v !== 'number') throw Object.assign(new Error(`${domain}.${k} 需数字`), { code: 'E_DEV_VALUE' })
          out[k] = CLAMP(v, rule[0], rule[1])
        } else {
          if (!rule.includes(v)) throw Object.assign(new Error(`${domain}.${k} 只能是 ${rule.join('/')}`), { code: 'E_DEV_VALUE' })
          out[k] = v
        }
      }
    }
    Object.assign(S[domain], out)
    return { ...S[domain] }
  }
  return {
    get: (domain) => (domain ? { [domain]: { ...S[domain] } } : JSON.parse(JSON.stringify(S))),
    set: (domain, patch) => apply(domain, patch),
    reset: () => { Object.assign(S.network, { signal: 4, type: 'LTE', voice: 'none', data: 'on', operator: 'CMCC' }) },
  }
}
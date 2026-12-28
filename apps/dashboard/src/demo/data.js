// Demo mode (v1.78.0): the sample data. Every request the dashboard makes is answered here, in the formats of the
// Pi's services (InfluxDB CSV, Prometheus JSON, the admin API), from generated values: deterministic (the same
// moment gives the same value), with seasons, weekends and appliances, so the screens look like a lived-in home.
// None of it is anyone's data; nothing here reaches the network. Used by demo/install.js.
const DAY = 864e5
const pad2 = n => String(n).padStart(2, '0')
const iso = t => new Date(t).toISOString()
const midnight = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }
// deterministic noise in [0, 1) from an integer
const noise = n => { let x = (n | 0) ^ 0x9e3779b9; x = Math.imul(x ^ (x >>> 16), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); return ((x ^ (x >>> 16)) >>> 0) / 4294967296 }
const dayIndex = t => Math.floor((t - new Date().getTimezoneOffset() * -60000) / DAY)

// ── Power of the home (W), legs L1 (in the total) and L2 ──
function season(t) {
  const d = new Date(t), doy = (t - new Date(d.getFullYear(), 0, 1).getTime()) / DAY
  return 1 + 0.38 * Math.cos((doy - 20) / 365 * 2 * Math.PI) + 0.3 * Math.exp(-(((doy - 215) / 28) ** 2))   // winter heating, August air conditioning
}
export function power(t) {
  const d = new Date(t), h = d.getHours() + d.getMinutes() / 60, wd = d.getDay(), off = wd === 0 || wd === 6, di = dayIndex(t)
  let w = 170 + 40 * noise(di)                                                 // fridge, router, standby
  if (h >= 6.5 && h < 8.5) w += 650 * Math.sin(((h - 6.5) / 2) * Math.PI)      // breakfast
  if (off && h >= 9 && h < 18) w += 260 + 200 * Math.sin((h - 9) / 9 * Math.PI) // at home on weekends
  if (!off && h >= 12 && h < 13) w += 60
  if (h >= 18.5 && h < 23) w += 820 * Math.sin(((h - 18.5) / 4.5) * Math.PI)    // evening
  if (Math.floor(t / 6e5) % 9 === (di % 9)) w += 1150                          // kettle / microwave bursts
  if (h >= 23 || h < 1) w += 400 * noise(di * 7 + 3) * (h >= 23 ? 1 : 0.5)      // washing machine some nights
  w *= season(t) * (0.9 + 0.2 * noise(di * 13 + 1))
  return [Math.round(w * 0.82), Math.round(w * 0.18)]
}
// Daily energy (Wh) per leg, from the power curve at 5-min steps (as the Pi's downsampling does)
const dayCache = new Map()
function dayWh(day0) {
  if (dayCache.has(day0)) return dayCache.get(day0)
  let a = 0, b = 0
  for (let i = 0; i < 288; i++) { const [x, y] = power(day0 + i * 3e5 + 15e4); a += x; b += y }
  const r = [a * 5 / 60, b * 5 / 60]; dayCache.set(day0, r); return r
}

// ── Flux helpers ──
const csv = (header, rows) => ['#datatype,demo', `,result,table,${header}`, ...rows.map(r => `,_result,0,${r}`)].join('\n')
const fieldsOf = flux => [...flux.matchAll(/r\._field == "(\w+)"/g)].map(m => m[1])
function startOf(flux, now) {
  const m = flux.match(/range\(start: ([^,)]+)/); if (!m) return now - DAY
  const s = m[1].trim()
  if (s.startsWith('-')) { const n = parseFloat(s.slice(1)), u = s.slice(-1); return now - n * ({ s: 1e3, m: 6e4, h: 36e5, d: DAY }[u] || 1e3) }
  const t = s.match(/"(.+?)"/); return t ? Date.parse(t[1]) : now - DAY
}
function stopOf(flux, now) { const m = flux.match(/stop: ([^)]+)\)/); if (!m || m[1].includes('now()')) return now; const t = m[1].match(/"(.+?)"/); return t ? Date.parse(t[1]) : now }
const everyOf = flux => { const m = flux.match(/every: (\d+)(s|m|h|d)/); return m ? +m[1] * { s: 1e3, m: 6e4, h: 36e5, d: DAY }[m[2]] : null }

// ── Sensors: three rooms ──
export const DEVICES = [
  { id: 'esp32-demo0a11', room: 'Living room', base: { temperature: 21.5, humidity: 52, co2: 620, lux: 260, iaq: 62, pressure: 1012 } },
  { id: 'esp32-demo0b22', room: 'Bedroom', base: { temperature: 19.8, humidity: 57, co2: 740, lux: 40, iaq: 70, pressure: 1012 } },
  { id: 'esp32-demo0c33', room: 'Kitchen', base: { temperature: 22.6, humidity: 49, co2: 560, lux: 320, iaq: 58, pressure: 1012 } },
]
function sensor(dev, field, t) {
  const h = new Date(t).getHours() + new Date(t).getMinutes() / 60, k = DEVICES.indexOf(dev), b = dev.base[field]
  const day = Math.sin((h - 7 + k) / 24 * 2 * Math.PI), jitter = noise(Math.floor(t / 3e5) * 31 + k * 7 + field.length) - 0.5
  switch (field) {
    case 'temperature': return b + 1.6 * day + 0.3 * jitter
    case 'humidity': return b - 5 * day + 1.5 * jitter
    case 'co2': return b + (k === 1 && (h >= 23 || h < 7) ? 380 : 0) + (k === 0 && h >= 19 && h < 23 ? 260 : 0) + 40 * jitter
    case 'lux': return Math.max(0, h >= 6 && h < 18 ? b * Math.sin((h - 6) / 12 * Math.PI) : (h >= 18 && h < 23 && k !== 1 ? 180 : 2)) + 5 * jitter
    case 'iaq': return b + 12 * Math.max(0, day) + 4 * jitter
    case 'pressure': return b + 3 * Math.sin(t / (3 * DAY) * 2 * Math.PI) + 0.4 * jitter
    default: return b ?? 0
  }
}

// ── Weather (hourly), forecast ──
function weatherCsv(flux, now) {
  const start = startOf(flux, now), stop = stopOf(flux, now), rows = [], full = flux.includes('"is_day"')
  for (let t = Math.ceil(start / 36e5) * 36e5; t <= stop; t += 36e5) {
    const d = new Date(t), h = d.getHours(), di = dayIndex(t), pattern = [[0, 0, 1, 2, 2, 3], [3, 3, 61, 61, 3, 0], [0, 0, 0, 0, 1, 1], [2, 3, 3, 3, 3, 2], [45, 45, 0, 0, 1, 2], [3, 63, 63, 3, 3, 3], [1, 0, 0, 0, 0, 0]][di % 7]
    const code = pattern[Math.floor(h / 4)], s = season(t), temp = 16 - 9 * (s - 1) / 0.38 + 5 * Math.sin((h - 9) / 24 * 2 * Math.PI)
    rows.push(`${iso(t)},weather,code,${code}`, `${iso(t)},weather,dist_km,4.2`)
    if (full) rows.push(`${iso(t)},weather,is_day,${h >= 6 && h < 17 ? 1 : 0}`, `${iso(t)},weather,temp,${temp.toFixed(1)}`, `${iso(t)},weather,rh,${Math.round(60 - 12 * Math.sin((h - 9) / 24 * 2 * Math.PI))}`,
      `${iso(t)},weather,wind,${(2.5 + 3 * noise(t / 36e5)).toFixed(1)}`, `${iso(t)},weather,precip,${code >= 61 ? 1.5 : 0}`, `${iso(t)},weather,sun,${code <= 1 && h >= 7 && h < 16 ? 1 : 0}`)
    if (h === 0) rows.push(`${iso(t)},weather_daily,sunrise,${(t + 6.4 * 36e5) / 1000}`, `${iso(t)},weather_daily,sunset,${(t + 16.6 * 36e5) / 1000}`)
  }
  return csv('_time,_measurement,_field,_value', rows)
}
function forecastCsv(now) {
  const d0 = midnight(now), codes = [0, 0, 1, 3, 3, 61, 3, 0, 0, 1, 3, 3, 0, 0, 0, 1], rows = []
  codes.forEach((c, i) => { const t = iso(d0 + i * 3 * 36e5); rows.push(`${t},code,${c}`, `${t},pop,${c === 61 ? 70 : 10}`) })
  return csv('_time,_field,_value', rows)
}

// ── InfluxDB: answer a Flux query with CSV ──
export function influx(flux, now = Date.now()) {
  if (flux.includes('weather_forecast')) return forecastCsv(now)
  if (flux.includes('_measurement == "weather"')) return weatherCsv(flux, now)
  if (flux.includes('nilm_daily')) {                       // the archive: one row per day, leg and field
    const rows = [], days = Math.round((now - startOf(flux, now)) / DAY)
    for (let i = days; i >= 2; i--) { const d0 = midnight(now - i * DAY), [a, b] = dayWh(d0)
      rows.push(`${iso(d0)},P_L1,wh,${a.toFixed(1)}`, `${iso(d0)},P_L1,n5,288`, `${iso(d0)},P_L2,wh,${b.toFixed(1)}`, `${iso(d0)},P_L2,n5,288`) }
    return csv('_time,leg,_field,_value', rows)
  }
  if (flux.includes('every: 1d')) {                        // the live days: sum or count of the 5-min means per leg
    const count = flux.includes('fn: count'), rows = [], days = Math.round((now - startOf(flux, now)) / DAY)
    for (let i = days; i >= 0; i--) {
      const d0 = midnight(now - i * DAY), n = i === 0 ? Math.floor((now - d0) / 3e5) : 288
      let a = 0, b = 0; for (let j = 0; j < n; j++) { const [x, y] = power(d0 + j * 3e5 + 15e4); a += x; b += y }
      rows.push(`${iso(d0)},P_L1,${count ? n : a.toFixed(1)}`, `${iso(d0)},P_L2,${count ? n : b.toFixed(1)}`)
    }
    return csv('_time,_field,_value', rows)
  }
  if (flux.includes('homepi_events')) {
    const t0 = now - 5 * 36e5
    return ['#datatype,demo', ',result,table,_time,_field,_value,kind,device_id',
      `,_result,0,${iso(t0)},phase,start,teensy_update,esp32-demo0n01`, `,_result,0,${iso(t0)},ref,u1,teensy_update,esp32-demo0n01`, `,_result,0,${iso(t0)},detail,v3.1,teensy_update,esp32-demo0n01`,
      `,_result,0,${iso(t0 + 4e4)},phase,end,teensy_update,esp32-demo0n01`, `,_result,0,${iso(t0 + 4e4)},ref,u1,teensy_update,esp32-demo0n01`].join('\n')
  }
  if (flux.includes('r._field == "rssi"') && flux.includes('aggregateWindow')) {   // NILM presence
    const every = everyOf(flux) || 6e4, start = startOf(flux, now), rows = []
    for (let t = Math.ceil(start / every) * every; t < now; t += every) rows.push(`${iso(t)},${Math.round(every / 1150)}`)
    return csv('_time,_value', rows)
  }
  if (flux.includes('device_status')) return csv('_time,_value,_field,device_id', DEVICES.map(d => `${iso(now - 2e4)},-58,rssi,${d.id}`))
  if (flux.includes('r._field == "f_hz"')) {               // v1.97.0: mains, 1.5 s windows over 5 min (invented)
    const rows = []
    for (let t = now - 300000; t <= now; t += 1500) rows.push(`${iso(t)},f_hz,${(60 + 0.02 * Math.sin(t / 47000) + 0.004 * noise(t / 1500)).toFixed(3)}`, `${iso(t)},V_rms,${(101.2 + 0.4 * Math.sin(t / 90000)).toFixed(2)}`)
    return csv('_time,_field,_value', rows)
  }
  if (flux.includes('fw_teensy')) { const t = iso(now - 2000); return csv('_time,_field,_value', [`${t},fw_teensy,300`, `${t},V_n,0.5098`, `${t},cycles,90`]) }
  const fields = fieldsOf(flux)
  if (fields.some(f => f === 'P_L1' || f === 'P_L2')) {     // NILM power, raw (~1 Hz) or by window
    const start = startOf(flux, now), stop = stopOf(flux, now), every = everyOf(flux), step = every || 1150, rows = []
    for (let t = Math.ceil(start / step) * step; t < stop; t += step) { const [a, b] = power(t + (every ? step / 2 : 0)); rows.push(`${iso(t)},P_L1,${a}`, `${iso(t)},P_L2,${b}`) }
    return csv('_time,_field,_value', rows)
  }
  const sensorFields = fields.filter(f => ['temperature', 'humidity', 'co2', 'lux', 'iaq', 'pressure'].includes(f))
  if (sensorFields.length) {                               // sensors: last values, histories, trends, presence counts
    const devId = (flux.match(/r\.device_id == "([^"]+)"/) || [])[1], devs = devId ? DEVICES.filter(d => d.id === devId) : DEVICES
    const start = startOf(flux, now), every = everyOf(flux), rows = []
    if (flux.includes('fn: count')) {
      for (let t = Math.ceil(start / every) * every; t < now; t += every) rows.push(`${iso(t)},${Math.round(every / 3e4)},count,${devs[0]?.id || ''}`)
    } else if (flux.includes('last()') || !every) {
      for (const d of devs) for (const f of sensorFields) rows.push(`${iso(now - 15e3)},${sensor(d, f, now).toFixed(2)},${f},${d.id}`)
    } else {
      for (const d of devs) for (const f of sensorFields) for (let t = Math.ceil(start / every) * every; t < now; t += every) rows.push(`${iso(t)},${sensor(d, f, t).toFixed(2)},${f},${d.id}`)
    }
    return csv('_time,_value,_field,device_id', rows)
  }
  return csv('_time,_value', [])
}

// ── Prometheus: instant vectors and ranges for the System and Security tabs ──
function promValue(expr, t) {
  const m = Math.floor(t / 6e4), j = noise(m * 17 + expr.length) - 0.5
  if (expr.includes('node_cpu_seconds_total')) return 9 + 6 * Math.sin(t / 9e5) + 3 * j
  if (expr.includes('MemAvailable')) return 38 + 2 * Math.sin(t / 36e5) + j
  if (expr.includes('node_filesystem')) return 31.4
  if (expr.includes('node_thermal_zone_temp')) return 47 + 4 * Math.sin(t / 9e5) + j
  if (expr.includes('nvme')) return 41 + 2 * Math.sin(t / 18e5)
  if (expr.includes('node_boot_time_seconds')) return 24 * 9.3 + (t % DAY) / 36e5
  if (expr.includes('receive_bytes')) return 42000 + 15000 * Math.sin(t / 6e5) + 8000 * j
  if (expr.includes('transmit_bytes')) return 18000 + 6000 * Math.sin(t / 6e5) + 4000 * j
  if (expr.includes('node_load5')) return 0.6 + 0.2 * j
  if (expr.includes('cs_active_decisions{origin!="CAPI"}')) return 2
  if (expr.includes('cs_active_decisions{origin="CAPI"}')) return 15184
  if (expr.includes('cs_active_decisions')) return 15186
  return 1
}
export function prometheus(path, params, now = Date.now()) {
  const expr = params.get('query') || ''
  if (path.endsWith('/query_range')) {
    const start = +params.get('start') * 1000, end = +params.get('end') * 1000, step = (parseFloat(params.get('step')) || 60) * 1000, values = []
    for (let t = start; t <= end; t += step) values.push([t / 1000, String(promValue(expr, t))])
    return { status: 'success', data: { resultType: 'matrix', result: [{ metric: { instance: 'homepi-demo' }, values }] } }
  }
  const v = t => [now / 1000, String(promValue(expr, t))]
  if (expr.startsWith('ALERTS')) return { status: 'success', data: { resultType: 'vector', result: [] } }   // no alert in the demo
  if (expr.includes('node_systemd_unit_state')) return { status: 'success', data: { resultType: 'vector', result:
    ['crowdsec.service', 'auditd.service', 'netbird.service', 'crowdsec-firewall-bouncer.service'].map(name => ({ metric: { name, state: 'active' }, value: [now / 1000, '1'] })) } }
  if (expr === 'up') return { status: 'success', data: { resultType: 'vector', result:
    ['node', 'prometheus', 'influxdb', 'telegraf', 'loki', 'mosquitto', 'crowdsec'].map(job => ({ metric: { job, instance: 'homepi-demo' }, value: [now / 1000, '1'] })) } }
  if (expr.includes('by (source)')) return { status: 'success', data: { resultType: 'vector', result:
    [['journalctl', 184220], ['/var/log/nginx/access.log', 96410], ['/var/log/auth.log', 4120]].map(([source, n]) => ({ metric: { source }, value: [now / 1000, String(n)] })) } }
  if (expr.includes('by (bouncer)')) return { status: 'success', data: { resultType: 'vector', result:
    [['nftables-bouncer', 52880]].map(([bouncer, n]) => ({ metric: { bouncer }, value: [now / 1000, String(n)] })) } }
  if (expr.includes('by (reason)')) return { status: 'success', data: { resultType: 'vector', result:
    [['crowdsecurity/ssh-bf', 1], ['crowdsecurity/http-probing', 1]].map(([reason, n]) => ({ metric: { reason }, value: [now / 1000, String(n)] })) } }
  return { status: 'success', data: { resultType: 'vector', result: [{ metric: { instance: 'homepi-demo' }, value: v(now) }] } }
}

// ── The admin API ──
const ymd = t => { const d = new Date(t); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` }
export function demoContracts(now = Date.now()) {
  const y = new Date(now).getFullYear(), start = `${y - 1}-04-01`
  const bills = (base, spread) => { const o = {}; for (let i = 1; i <= 14; i++) { const d = new Date(new Date(now).getFullYear(), new Date(now).getMonth() - i, 1); o[`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`] = Math.round(base * season(d.getTime() + 15 * DAY) + spread * (noise(i * 5) - 0.5)) } return o }
  return { activeId: 'demo', list: [{ id: 'demo', name: 'Demo contract', currency: 'JPY', utilities: {
    electricity: { enabled: true, provider: 'Demo Power', plan: 'Standard B', startDate: start, baseFeePerMonth: 935, standingChargePerDay: 0, adjustPerKwh: 0,
      tiers: [{ id: 't1', label: 'Tier 1', from: 0, to: 120, ratePerKwh: 29.8 }, { id: 't2', label: 'Tier 2', from: 120, to: 300, ratePerKwh: 36.4 }, { id: 't3', label: 'Tier 3', from: 300, to: null, ratePerKwh: 40.49 }],
      peakSchedule: [], payment: { method: 'auto', account: 'Demo Bank', bills: {} } },
    water: { enabled: true, provider: 'Demo Waterworks', startDate: start, amount: 5800, everyMonths: 2, billDate: `${y}-01-20`, payment: { method: 'auto', account: 'Demo Bank', bills: {} } },
    internet: { enabled: true, provider: 'Demo Fiber', startDate: start, amountPerMonth: 5280, payment: { method: 'auto', account: 'Demo Card', bills: {} } },
    rent: { enabled: true, provider: 'Demo Estate', startDate: start, amountPerMonth: 82000, payment: { method: 'auto', account: 'Demo Bank', bills: {} } },
    gas: { enabled: true, provider: 'Demo Gas', startDate: start, baseFeePerMonth: 1056, payment: { method: 'paper', account: '', bills: bills(3400, 600) } },
    phone: { enabled: true, provider: 'Demo Mobile', startDate: start, baseFeePerMonth: 2970, payment: { method: 'auto', account: 'Demo Card', bills: bills(3100, 500) } },
  }, subscriptions: [
    { id: 's1', name: 'Video streaming', amountPerMonth: 1490, startDate: start, payment: { method: 'auto', account: 'Demo Card', bills: {} } },
    { id: 's2', name: 'Gym', amountPerMonth: 7700, startDate: start, payment: { method: 'auto', account: 'Demo Bank', bills: {} } },
  ] }],
  income: {
    salary: { enabled: true, company: 'Demo Corp.', startDate: start, payDay: { mode: 'day', day: 25 }, fixed: true, fixedAmount: 320000, amounts: {} },
    bonuses: { enabled: true, company: 'Demo Corp.', startDate: start, items: [{ id: 'b1', label: '', month: 6, day: 30 }, { id: 'b2', label: '', month: 12, day: 10 }],
      amounts: { [`${y - 1}:b1`]: 450000, [`${y - 1}:b2`]: 480000, [`${y}:b1`]: 450000, [`${y}:b2`]: 480000 } },
    account: { balance: 1250000, asOf: ymd(now - 3 * DAY) },
  } }
}
// v1.103.0: fictional shops, three months
export function demoExpenses(now = Date.now()) {
  const shops = [['Demo Supermarket', 2480, 'paypay'], ['Corner Store', 640, 'paypay'], ['Station Cafe', 520, 'paypay'], ['Book Shop', 1980, 'smbc_card'], ['Train Pass', 9800, 'smbc_card'], ['Ramen House', 980, 'paypay'], ['Drugstore', 1340, 'smbc_card']]
  return { balance: null, items: Array.from({ length: 60 }, (_, i) => { const [shop, base, source] = shops[(i * 3) % 7], date = ymd(now - i * 1.5 * DAY)
    return { id: `${source}-demo${i}`, source, kind: 'purchase', date, shop, amount: base + (i * 37) % 400, pending: false } }) }
}
const W = (x1, y1, x2, y2) => ({ id: `w${x1}${y1}${x2}${y2}`, x1, y1, x2, y2, thickness: 10 })
export const FLOORPLAN = { buildings: [{ id: 'b0', name: 'Demo home', apartments: [{ id: 'a0', name: 'Apartment', floors: [{ id: 'f0', name: 'Floor', level: 0,
  walls: [W(0, 0, 640, 0), W(640, 0, 640, 420), W(640, 420, 0, 420), W(0, 420, 0, 0), W(320, 0, 320, 420), W(320, 230, 640, 230)],
  sensors: DEVICES.map((d, i) => ({ id: `s${i}`, x: [160, 480, 480][i], y: [210, 110, 330][i], deviceId: d.id })),
  appliances: [{ id: 'a1', x: 380, y: 270, w: 60, h: 40, label: 'Fridge', watts: 80 }, { id: 'a2', x: 470, y: 270, w: 50, h: 30, label: 'Microwave', watts: 900 }, { id: 'a3', x: 40, y: 40, w: 90, h: 40, label: 'TV', watts: 120 }],
  furniture: [{ id: 'u1', x: 400, y: 60, w: 140, h: 100, label: 'Bed' }, { id: 'u2', x: 60, y: 260, w: 160, h: 80, label: 'Sofa' }] }] }] }] }
export function devicesList(now = Date.now()) {
  const cert = ymd(now + 300 * DAY)
  return { devices: [
    ...DEVICES.map((d, i) => ({ device_id: d.id, chip_id: `demo${i}`, chip_target: 'esp32s3', hw_model: 'HomePi sensor', fw_version: '2.4.0', capabilities: ['bme688', 'bh1750', 'scd41'],
      status: 'active', cert_fingerprint: `SHA256:demo${i}`, cert_expiry: cert, enrolled_at: ymd(now - 200 * DAY), last_seen: iso(now - 15e3), confirmed_by: 'admin', label: d.room, project: 'home' })),
    { device_id: 'esp32-demo0n01', chip_id: 'demon', chip_target: 'esp32s3', hw_model: 'NILM bridge (Teensy 4.1)', fw_version: '2.4.0', capabilities: ['nilm'], status: 'active',
      cert_fingerprint: 'SHA256:demon', cert_expiry: cert, enrolled_at: ymd(now - 120 * DAY), last_seen: iso(now - 2e3), confirmed_by: 'admin', label: 'Electrical panel', project: 'home' },
  ] }
}
export const ROUTINES = { routines: [
  { id: 'out', label: 'Leave for work', kind: 'away', days: [1, 2, 3, 4, 5], start: '08:00', end: null },
  { id: 'work', label: 'At work', kind: 'away', days: [1, 2, 3, 4, 5], start: '08:45', end: '18:15' },
  { id: 'sleep', label: 'Sleep', kind: 'sleep', days: [0, 1, 2, 3, 4, 5, 6], start: '23:30', end: '07:00' } ] }
export const CALIBRATION = { schema: 1, version: 3, updated_at: '2026-11-28T10:12:00Z', V_scale: 198.69,
  voltage: { method: 'multimeter', reference_V: 101.3, V_n: 0.5098, calibrated_at: '2026-11-28T10:05:00Z' },
  cts: { '1': { I_scale: 59.22, phi_deg: -1.47, calibrated_at: '2026-11-28T10:08:00Z', reference: { method: 'clamp_meter' } },
         '2': { I_scale: 58.1, phi_deg: 178.2, calibrated_at: '2026-11-28T10:11:00Z', reference: { method: 'clamp_meter' } } },
  // sample end-to-end checks (v1.97.0), invented for the demo
  verification: {
    '1': { dP_W: 1214, ref_W: 1201, error_pct: 1.08, reference_method: 'clamp_meter', verified_at: '2026-11-28T10:20:00Z', version: 3 },
    '2': { dP_W: 1193, ref_W: 1201, error_pct: -0.67, reference_method: 'clamp_meter', verified_at: '2026-11-28T10:24:00Z', version: 3 } } }
export const LOCATION = { home: { label: 'Tokyo (demo)', level: 'city', lat: 35.68, lon: 139.76, city_code: '13101', set_at: '2026-01-01T00:00:00+00:00' }, index_installed: true,
  stations: [{ id: '44132', name: '東京', name_en: 'Tokyo', km: 1.6 }], forecast_areas: [{ code: '130010', name: '東京地方', name_en: 'Tokyo Region' }], forecast_area: { code: '130010', name: '東京地方', name_en: 'Tokyo Region' } }
export const FIRMWARE = { firmware: [{ version: '2.4.0', target: 'esp32s3', sha256: 'demo', signed: 1, uploaded_at: '2026-11-10T09:00:00Z', notes: 'Sample firmware entry' }] }
export function lokiLines(now = Date.now()) {
  const lines = [['nginx', 'GET /api/admin/devices 200'], ['authelia', 'Successful 2FA authentication for user "demo"'], ['crowdsec', 'ip 203.0.113.7 banned: crowdsecurity/ssh-bf'], ['mosquitto', 'New client connected: esp32-demo0a11 (mTLS)'], ['telegraf', 'Wrote batch of 412 metrics']]
  return { status: 'success', data: { resultType: 'streams', result: lines.map(([unit, line], i) => ({ stream: { unit }, values: [[String((now - i * 9e4) * 1e6), line]] })) } }
}

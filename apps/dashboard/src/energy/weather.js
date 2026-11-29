// Weather at home (JMA AMeDAS observations picked on the Pi, measurements weather and weather_daily,
// docs/runbooks/weather.md). A dry hour without daylight has no code: cloud cover is not observed.
// Pure functions, unit-tested with node (tests/weather.test.mjs).
//
// WMO weather codes are folded into a few kinds, each with one icon. A day shows every kind it had
// (in the order they appeared), as long as it lasted: 2 hours or more, or 1 hour for anything wet
// (drizzle, rain, snow, thunder). A single model hour of "partly cloudy" between two clear hours is noise.

const pad2 = n => String(n).padStart(2, '0')
export const dayKey = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`

export const WEATHER_KINDS = {
  clear:   { icon: '☀️', night: '🌙', label: 'Clear' },
  partly:  { icon: '⛅', night: '☁️', label: 'Partly cloudy' },
  cloudy:  { icon: '☁️', label: 'Cloudy' },
  fog:     { icon: '🌫️', label: 'Fog' },
  drizzle: { icon: '🌦️', label: 'Drizzle', wet: true },
  rain:    { icon: '🌧️', label: 'Rain', wet: true },
  snow:    { icon: '🌨️', label: 'Snow', wet: true },
  sleet:   { icon: '🌨️', label: 'Rain or snow', wet: true },
  thunder: { icon: '⛈️', label: 'Thunderstorm', wet: true },
}

export function kindOf(code) {
  const c = Number(code)
  if (!Number.isFinite(c)) return null
  if (c <= 1) return 'clear'
  if (c === 2) return 'partly'
  if (c === 3) return 'cloudy'
  if (c === 45 || c === 48) return 'fog'
  if (c >= 51 && c <= 57) return 'drizzle'
  if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return 'rain'
  if (c === 68 || c === 69) return 'sleet'
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow'
  if (c >= 95 && c <= 99) return 'thunder'
  return null
}

// Phase of the moon at time ms (v1.32.0): mean synodic month from the new moon of 2000-01-06 18:14 UTC (within
// about a day, enough for 8 icons) -> 0 new, 0.5 full. Seen from the northern hemisphere (lit side on the right
// while waxing), as from Japan.
const SYNODIC_DAYS = 29.530588853, NEW_MOON_2000 = Date.UTC(2000, 0, 6, 18, 14)
export const moonPhase = ms => ((((ms - NEW_MOON_2000) / 864e5 / SYNODIC_DAYS) % 1) + 1) % 1
export const moonIcon = ms => ['🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘'][Math.round(moonPhase(ms) * 8) % 8]

// The icon of a kind; at night the clear sky shows the moon of that time (t, ms) when it is given
export const iconOf = (kind, isDay = true, t) => {
  if (!kind) return ''
  const n = !isDay && WEATHER_KINDS[kind].night
  return n ? (n === '🌙' && t != null ? moonIcon(t) : n) : WEATHER_KINDS[kind].icon
}

// Flux rows {_time, _measurement, _field, _value} (weather and weather_daily, any bucket, duplicates allowed:
// iot-hot and iot-archives hold the same points) -> hours sorted by time, and sunrise/sunset per local day.
export function parseWeather(rows) {
  const hours = new Map(), sun = new Map()
  for (const r of rows || []) {
    const t = Date.parse(r._time), v = parseFloat(r._value)
    if (!Number.isFinite(t) || !Number.isFinite(v)) continue
    if (r._measurement === 'weather_daily') {
      const k = dayKey(new Date(t))
      const s = sun.get(k) || {}
      if (r._field === 'sunrise' || r._field === 'sunset') s[r._field] = v * 1000
      sun.set(k, s)
      continue
    }
    const h = hours.get(t) || { t }
    if (r._field === 'code') { h.code = v; h.kind = kindOf(v) }
    else if (r._field === 'is_day') h.isDay = v === 1
    else if (r._field === 'temp') h.temp = v
    else if (r._field === 'rh') h.rh = v           // outdoor relative humidity (v1.16.0)
    else if (r._field === 'wind') h.wind = v       // m/s, 10-min mean at the hour end (v1.16.0)
    else if (r._field === 'precip') h.precip = v
    else if (r._field === 'sun') h.sun = v
    else if (r._field === 'dist_km') h.distKm = v
    hours.set(t, h)
  }
  return { hours: [...hours.values()].sort((a, b) => a.t - b.t), sun }
}

// Kinds of each local day, in the order they first appeared (see the rule at the top)
export function dayKinds(hours, maxIcons = 4) {
  const days = new Map()
  for (const h of hours) {
    if (!h.kind) continue
    const k = dayKey(new Date(h.t))
    if (!days.has(k)) days.set(k, new Map())
    const m = days.get(k)
    const e = m.get(h.kind) || { kind: h.kind, n: 0, first: h.t }
    e.n++; m.set(h.kind, e)
  }
  const out = new Map()
  for (const [k, m] of days) {
    const all = [...m.values()]
    let kept = all.filter(e => e.n >= 2 || (WEATHER_KINDS[e.kind].wet && e.n >= 1))
    if (!kept.length) kept = [all.sort((a, b) => b.n - a.n)[0]]
    out.set(k, kept.sort((a, b) => a.first - b.first).slice(0, maxIcons).map(e => e.kind))
  }
  return out
}

// Contiguous runs of the same kind (and same day/night for the icon) inside [fromMs, toMs), in minutes
// from fromMs: the weather strip above the day chart. An hour without data breaks the run.
export function weatherRuns(hours, fromMs, toMs) {
  const runs = []
  for (const h of hours) {
    if (!h.kind || h.t < fromMs || h.t >= toMs) continue
    const m0 = (h.t - fromMs) / 60000, m1 = Math.min((toMs - fromMs) / 60000, m0 + 60)
    const isDay = h.isDay !== false
    const last = runs.at(-1)
    if (last && last.kind === h.kind && last.isDay === isDay && Math.abs(last.m1 - m0) < 1) { last.m1 = m1; last.hours.push(h) }
    else runs.push({ kind: h.kind, isDay, m0, m1, hours: [h] })
  }
  return runs
}

// The hour containing t (null when that hour has no data)
export function hourAt(hours, t) {
  for (let i = hours.length - 1; i >= 0; i--) if (hours[i].t <= t) return t - hours[i].t < 3600e3 ? hours[i] : null
  return null
}

// ── Forecast (JMA 地域時系列予報 through the Pi, measurement weather_forecast, v1.8.0) ───────────────────
// One point per 3-hour slot (t = slot start): code (WMO), pop (% of its 6-hour window), issued (Unix s).
export function parseForecast(rows) {
  const slots = new Map()
  for (const r of rows || []) {
    const t = Date.parse(r._time), v = parseFloat(r._value)
    if (!Number.isFinite(t) || !Number.isFinite(v)) continue
    const s = slots.get(t) || { t }
    if (r._field === 'code') { s.code = v; s.kind = kindOf(v) }
    else if (r._field === 'pop') s.pop = v
    else if (r._field === 'issued') s.issued = v * 1000
    slots.set(t, s)
  }
  return [...slots.values()].filter(s => s.kind).sort((a, b) => a.t - b.t)
}

// Forecast runs for the hours still to come: each slot from max(start, cutMs) to its end, inside
// [fromMs, toMs), merged while the kind stays the same. In minutes from fromMs, like weatherRuns.
export function forecastRuns(slots, fromMs, toMs, cutMs) {
  const runs = []
  for (const s of slots) {
    const a = Math.max(s.t, cutMs, fromMs), b = Math.min(s.t + 3 * 3600e3, toMs)
    if (b <= a) continue
    const m0 = (a - fromMs) / 60000, m1 = (b - fromMs) / 60000
    const last = runs.at(-1)
    if (last && last.kind === s.kind && Math.abs(last.m1 - m0) < 1) { last.m1 = m1; last.slots.push(s) }
    else runs.push({ kind: s.kind, m0, m1, slots: [s], forecast: true })
  }
  return runs
}

export const slotAt = (slots, t) => slots.find(s => s.t <= t && t < s.t + 3 * 3600e3) || null

// ── Whole-day strip (v1.9.0): every hour gets an icon ─────────────────────────────────────────────
// Priority: observed weather; else the JMA forecast for that hour (past or to come, dashed); else, for a
// night hour, a moon meaning "night: sky not observed" (dry night or no data); else "unknown".
export const NIGHT_UNKNOWN = { icon: '🌙', label: 'Night (sky not observed)' }
export const UNKNOWN = { icon: '❔', label: 'No data' }

export function dayCells(hours, slots, dayMs, isNight) {
  const cells = []
  for (let i = 0; i < 24; i++) {
    const t = dayMs + i * 3600e3
    const h = hours.find(x => x.t === t)
    const night = isNight(t + 1800e3)
    if (h?.kind) cells.push({ i, t: t + 1800e3, src: 'obs', kind: h.kind, isDay: h.isDay !== false && !night, hour: h })
    else {
      const s = slotAt(slots || [], t)
      if (s) cells.push({ i, t: t + 1800e3, src: 'fc', kind: s.kind, isDay: !night, slot: s, hour: h || null })
      else cells.push({ i, t: t + 1800e3, src: night ? 'night' : 'unknown', kind: null, isDay: !night, hour: h || null })
    }
  }
  return cells
}

// One observed hour of a dry kind between two observed hours of another, same kind (v1.25.0): shown as its
// neighbours' kind, so the strip is not cut into one-hour periods too narrow for their values. AMeDAS gives
// the sky from the hour's sunshine, which swings clear / partly cloudy from one hour to the next (the same rule
// as dayKinds: a single hour of partly cloudy between two clear hours is noise). The observed kind stays in
// kind0, for the hour's tooltip. Wet hours (rain, snow...) are never absorbed.
export function smoothCells(cells) {
  return cells.map((c, i) => {
    const a = cells[i - 1], b = cells[i + 1]
    if (c.src !== 'obs' || !a || !b || a.src !== 'obs' || b.src !== 'obs' || WEATHER_KINDS[c.kind]?.wet) return c
    if (a.kind !== b.kind || a.kind === c.kind || a.isDay !== c.isDay || b.isDay !== c.isDay) return c
    return { ...c, kind: a.kind, kind0: c.kind }
  })
}

// Consecutive cells with the same source, kind and day/night -> runs, in minutes from midnight
// v1.26.0: cells showing the same icon make one period whatever their source (observed then forecast, the
// same weather is one period). src of the run: 'obs' when any hour of it is observed, else its first cell's;
// the forecast hours inside it are in cells (src 'fc'), for their dashed outline.
export function cellRuns(cells) {
  const runs = []
  for (const c of cells) {
    const last = runs.at(-1)
    if (last && cellIcon(last.cells[0]) === cellIcon(c)) {
      last.m1 = (c.i + 1) * 60; last.cells.push(c)
      if (c.src === 'obs') last.src = 'obs'
    }
    else runs.push({ src: c.src, kind: c.kind, isDay: c.isDay, m0: c.i * 60, m1: (c.i + 1) * 60, cells: [c] })
  }
  return runs
}

export const cellIcon = c => c.src === 'night' ? (c.t != null ? moonIcon(c.t) : NIGHT_UNKNOWN.icon) : c.src === 'unknown' ? UNKNOWN.icon : iconOf(c.kind, c.isDay, c.t)
export const cellLabel = c => c.src === 'night' ? NIGHT_UNKNOWN.label : c.src === 'unknown' ? UNKNOWN.label
  : `${WEATHER_KINDS[c.kind].label}${c.src === 'fc' ? ' (forecast)' : ''}`

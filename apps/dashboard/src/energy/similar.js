// Prediction from similar days (v1.9.0). Pure functions, unit-tested with node (tests/similar.test.mjs).
//
// Today is compared with each past day that has enough data (coverage), on what shapes consumption:
//   (v1.49.0: no weekday / day-off term: what kind of day it was shows in the data, the routines and the profile)
//   routines  the declared routines that day (Jaccard distance of their ids)
//   rain      hours of rain or snow in the day (today: observed so far + JMA forecast for the rest)
//   sun       hours of sunshine (today: observed + forecast, approximated per forecast kind)
//   temp      mean temperature over the hours observed today, against the same hours of that day
//   rh        the same for the outdoor humidity (v1.49.0)
//   profile   energy hour by hour up to now, against the same hours of that day (v1.49.0: the shape of the day,
//             who was home when, not only the total); soFar (the total) when only that is given
// Each term is in 0..1; a term that cannot be computed for a pair (no weather yet) is left out and the
// others are reweighted, so a day without weather is judged on the rest, not discarded.
// The prediction is today so far + the median of what the k nearest days still used after now; the band
// is their min..max; the reference curve is the one of them that used the least (what was achieved
// under similar conditions).

export const WEIGHTS = { routines: 1, rain: 1, sun: 0.7, temp: 1, rh: 0.7, soFar: 1.5, profile: 2 }
const FC_SUN = { clear: 0.8, partly: 0.4, cloudy: 0.05 }     // sunshine per daylight hour for a forecast kind
const WET = new Set(['drizzle', 'rain', 'snow', 'sleet', 'thunder'])
const H = 3600e3

const isNum = v => v != null && Number.isFinite(v)
const clamp01 = v => Math.max(0, Math.min(1, v))

// Features of one day. hours: observed weather hours {t, kind, sun, temp}; slots: forecast {t, kind} (3 h);
// routineIds: ids of the routines occurring that day; daylight(t) -> minutes of daylight in [t, t+1h).
// nowMs: today's "now" (observed before, forecast after); for a past day pass Infinity.
export function dayFeatures({ dayMs, weekend, routineIds, hours, slots = [], nowMs = Infinity, tempUptoMs, daylight }) {
  const end = dayMs + 24 * H
  const obs = hours.filter(h => h.t >= dayMs && h.t < end && h.t < nowMs)
  let rain = 0, sun = 0, sunKnown = false, rainKnown = obs.length > 0
  for (const h of obs) {
    if (h.kind && WET.has(h.kind)) rain++
    if (isNum(h.sun)) { sun += h.sun; sunKnown = true }
  }
  // The hours still to come today, from the forecast
  if (nowMs < end) {
    for (let t = Math.max(dayMs, Math.ceil(nowMs / H) * H); t < end; t += H) {
      const s = slots.find(x => x.t <= t && t < x.t + 3 * H)
      if (!s) continue
      rainKnown = true
      if (WET.has(s.kind)) rain++
      const dl = daylight ? daylight(t) / 60 : 0
      if (FC_SUN[s.kind] != null && dl > 0) { sun += FC_SUN[s.kind] * dl; sunKnown = true }
    }
  }
  const temps = obs.filter(h => isNum(h.temp) && h.t < (tempUptoMs ?? end))
  const rhs = obs.filter(h => isNum(h.rh) && h.t < (tempUptoMs ?? end))
  return {
    weekend: !!weekend,
    routines: new Set(routineIds || []),
    rain: rainKnown ? rain : null,
    sun: sunKnown ? sun : null,
    tempHours: new Map(temps.map(h => [(h.t - dayMs) / H, h.temp])),   // hour of day -> temperature
    rhHours: new Map(rhs.map(h => [(h.t - dayMs) / H, h.rh])),        // hour of day -> outdoor humidity (%)
  }
}

function jaccard(a, b) {
  if (!a.size && !b.size) return 0
  let inter = 0
  for (const x of a) if (b.has(x)) inter++
  return 1 - inter / (a.size + b.size - inter)
}

// Distance in 0..1 and the terms that were used (for the explanation)
export function distance(today, day, soFarToday, soFarDay, w = WEIGHTS) {
  const terms = {}
  terms.routines = jaccard(today.routines, day.routines)
  if (isNum(today.rain) && isNum(day.rain)) terms.rain = clamp01(Math.abs(today.rain - day.rain) / 4)
  if (isNum(today.sun) && isNum(day.sun)) terms.sun = clamp01(Math.abs(today.sun - day.sun) / 4)
  const common = [...today.tempHours.keys()].filter(h => day.tempHours.has(h))
  if (common.length >= 3) {
    const d = common.reduce((s, h) => s + today.tempHours.get(h) - day.tempHours.get(h), 0) / common.length
    terms.temp = clamp01(Math.abs(d) / 5)
  }
  const rhCommon = [...(today.rhHours || new Map()).keys()].filter(h => day.rhHours?.has(h))
  if (rhCommon.length >= 3) {
    const d = rhCommon.reduce((s, h) => s + today.rhHours.get(h) - day.rhHours.get(h), 0) / rhCommon.length
    terms.rh = clamp01(Math.abs(d) / 25)
  }
  // the day's shape: energy per hour up to now (arrays), else the total so far (numbers)
  if (Array.isArray(soFarToday) && Array.isArray(soFarDay) && soFarToday.length) {
    const n = Math.min(soFarToday.length, soFarDay.length)
    let diff = 0, scale = 0
    for (let i = 0; i < n; i++) { diff += Math.abs(soFarToday[i] - soFarDay[i]); scale += Math.max(soFarToday[i], soFarDay[i]) }
    terms.profile = clamp01(diff / Math.max(0.5, scale))
  } else if (isNum(soFarToday) && isNum(soFarDay)) terms.soFar = clamp01(Math.abs(soFarToday - soFarDay) / Math.max(0.5, soFarToday, soFarDay))
  let s = 0, ws = 0
  for (const [k, v] of Object.entries(terms)) { s += (w[k] ?? 0) * v; ws += w[k] ?? 0 }
  return { d: ws ? s / ws : 1, terms }
}

// candidates: [{day, f, soFar}] -> the k nearest, sorted by distance. soFar: the energy so far, a number, or
// its hour-by-hour profile, an array (v1.49.0)
export function nearest(today, soFarToday, candidates, k = 5) {
  return candidates
    .map(c => ({ ...c, ...distance(today, c.f, soFarToday, c.soFar) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, k)
}

const median = a => { const s = [...a].sort((x, y) => x - y), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2 }

// Prediction curve from the similar days. cumAt(day, minute) -> kWh of that day before minute.
export function similarPrediction(similar, todayKwh, nowMin, cumAt, dayMin = 1440, step = 5) {
  if (!similar.length || !isNum(todayKwh)) return null
  const inc = (d, m) => cumAt(d, m) - cumAt(d, nowMin)
  const curve = [{ m: nowMin, mid: todayKwh, lo: todayKwh, hi: todayKwh }]
  for (let m = Math.ceil(nowMin / step) * step; m <= dayMin; m += step) {
    if (m <= nowMin) continue
    const v = similar.map(s => inc(s.day, m))
    curve.push({ m, mid: todayKwh + median(v), lo: todayKwh + Math.min(...v), hi: todayKwh + Math.max(...v) })
  }
  const rem = similar.map(s => inc(s.day, dayMin))
  const best = similar.reduce((b, s) => (!b || s.day.total < b.day.total) ? s : b, null)
  return { total: todayKwh + median(rem), lo: todayKwh + Math.min(...rem), hi: todayKwh + Math.max(...rem), n: similar.length, curve, best: best.day }
}

// Similar days on whole-day totals (month chart, v1.12.0). For each target day: the k nearest of the poolDays
// days before it (before today for a day still to come) that have enough data, compared on weekday or
// routines and that day's weather when it is known (no energy term: the total is what is compared).
//   targets: [{key, ms}] (ms = local midnight); pool: [{key, ms, kwh}] eligible days (coverage ok, before today)
//   featuresOf(day) -> dayFeatures(...) of that day (cache it: it is called for every pair)
// -> Map key -> { best, bestKey, median, n } ; best = the lowest total among them (the day's limit)
export function similarTotals({ targets, pool, featuresOf, todayMs, poolDays = 28, k = 5, dayMs = 24 * H }) {
  const out = new Map()
  for (const t of targets) {
    const end = Math.min(t.ms, todayMs), start = end - poolDays * dayMs
    const cands = pool.filter(p => p.ms >= start && p.ms < end).map(p => ({ day: p, f: featuresOf(p), soFar: null }))
    if (!cands.length) continue
    const near = nearest(featuresOf(t), null, cands, k)
    const best = near.reduce((b, c) => (!b || c.day.kwh < b.day.kwh) ? c : b, null)
    out.set(t.key, { best: best.day.kwh, bestKey: best.day.key, median: median(near.map(c => c.day.kwh)), n: near.length })
  }
  return out
}

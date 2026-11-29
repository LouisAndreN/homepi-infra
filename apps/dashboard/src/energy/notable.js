// Notable outdoor conditions, hour by hour (v1.16.0): shown as icons in the weather strip of the day chart.
// Pure, tested (tests/notable.test.mjs). The strip is the weather outside, so only JMA AMeDAS observations
// (v1.21.0: the indoor icons are gone), only what is measured, never guessed:
//   wind   10-minute mean wind at the hour end >= 10 m/s (JMA: やや強い風 from 10, 強い風 from 15)
//   heat   temperature >= 30 °C (JMA: 真夏日), frost <= 0 °C
export const NOTABLE = {
  wind:  { icon: '💨', label: 'Strong wind',      unit: 'm/s', worst: Math.max },
  heat:  { icon: '🥵', label: 'Hot (30 °C+)',     unit: '°C',  worst: Math.max },
  frost: { icon: '🧊', label: 'Frost (0 °C or below)', unit: '°C', worst: Math.min },
}
export const LIMITS = { wind: 10, heat: 30, frost: 0 }
const H = 3600e3
const isNum = v => v != null && Number.isFinite(v)

// hours: [{t, temp, wind}] (outdoor, hour start) -> Map hourStart -> [{key, value}] in the order of NOTABLE
export function hourBadges(hours) {
  const out = new Map()
  const add = (t, key, v) => {
    const h = Math.floor(t / H) * H, list = out.get(h) || []
    const cur = list.find(b => b.key === key)
    if (cur) cur.value = NOTABLE[key].worst(cur.value, v); else list.push({ key, value: v })
    out.set(h, list)
  }
  for (const h of hours || []) {
    if (isNum(h.wind) && h.wind >= LIMITS.wind) add(h.t, 'wind', h.wind)
    if (isNum(h.temp) && h.temp >= LIMITS.heat) add(h.t, 'heat', h.temp)
    if (isNum(h.temp) && h.temp <= LIMITS.frost) add(h.t, 'frost', h.temp)
  }
  const order = Object.keys(NOTABLE)
  for (const [h, list] of out) out.set(h, list.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)))
  return out
}

// One period of the weather strip [m0, m1) minutes of the day starting at dayMs: its badges (worst value
// of each), and its mean outdoor temperature and humidity over the observed hours (null when none)
export function periodSummary(dayMs, m0, m1, hours, badges) {
  const t0 = dayMs + m0 * 60000, t1 = dayMs + m1 * 60000
  const inP = (hours || []).filter(h => h.t >= t0 && h.t < t1)
  const mean = f => { const v = inP.map(f).filter(isNum); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null }
  const merged = []
  for (let t = Math.floor(t0 / H) * H; t < t1; t += H) {
    for (const b of badges.get(t) || []) {
      const cur = merged.find(x => x.key === b.key)
      if (cur) cur.value = NOTABLE[b.key].worst(cur.value, b.value); else merged.push({ ...b })
    }
  }
  const order = Object.keys(NOTABLE)
  return { temp: mean(h => h.temp), rh: mean(h => h.rh), badges: merged.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)) }
}

export const badgeText = b => `${NOTABLE[b.key].icon} ${NOTABLE[b.key].label}: ${b.key === 'wind' ? b.value.toFixed(1) : Math.round(b.value)}${NOTABLE[b.key].unit ? ' ' + NOTABLE[b.key].unit : ''}`

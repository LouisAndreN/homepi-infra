// Notable conditions, hour by hour (v1.16.0): shown as icons in the weather strip of the day chart.
// Pure, tested (tests/notable.test.mjs). Only what is measured, never guessed:
//   outdoors (JMA AMeDAS, hours from energy/weather.js parseWeather)
//     wind   10-minute mean wind at the hour end >= 10 m/s (JMA: やや強い風 from 10, 強い風 from 15)
//     heat   temperature >= 30 °C (JMA: 真夏日), frost <= 0 °C
//   indoors (the home's own sensors, the highest room of the hour)
//     co2    >= 1000 ppm (the building hygiene standard in Japan, 建築物衛生法)
//     iaq    Bosch IAQ index >= 151 (BSEC scale: moderately polluted or worse)
//     damp   relative humidity >= 70 % (mould), dry <= 30 % (winter)
export const NOTABLE = {
  wind:  { icon: '💨', label: 'Strong wind',      unit: 'm/s', worst: Math.max },
  heat:  { icon: '🥵', label: 'Hot (30 °C+)',     unit: '°C',  worst: Math.max },
  frost: { icon: '🧊', label: 'Frost (0 °C or below)', unit: '°C', worst: Math.min },
  co2:   { icon: '🫁', label: 'Indoor CO₂ high',  unit: 'ppm', worst: Math.max },
  iaq:   { icon: '😷', label: 'Indoor air poor (IAQ)', unit: '', worst: Math.max },
  damp:  { icon: '🍄', label: 'Indoor air damp (mould risk)', unit: '%RH', worst: Math.max },   // 💧 = the outdoor humidity (v1.20.0)
  dry:   { icon: '🏜️', label: 'Indoor air dry',   unit: '%RH', worst: Math.min },
}
export const LIMITS = { wind: 10, heat: 30, frost: 0, co2: 1000, iaq: 151, damp: 70, dry: 30 }
const H = 3600e3
const isNum = v => v != null && Number.isFinite(v)

// hours: [{t, temp, wind}] (outdoor, hour start); indoor: {co2: [{t, v}], iaq: [...], rh: [...]} (any room)
// -> Map hourStart -> [{key, value}] in the order of NOTABLE
export function hourBadges(hours, indoor = {}) {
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
  for (const p of indoor.co2 || []) if (isNum(p.v) && p.v >= LIMITS.co2) add(p.t, 'co2', p.v)
  for (const p of indoor.iaq || []) if (isNum(p.v) && p.v >= LIMITS.iaq) add(p.t, 'iaq', p.v)
  for (const p of indoor.rh || []) {
    if (isNum(p.v) && p.v >= LIMITS.damp) add(p.t, 'damp', p.v)
    if (isNum(p.v) && p.v <= LIMITS.dry) add(p.t, 'dry', p.v)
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

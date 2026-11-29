import { dayFeatures, distance, nearest, similarPrediction } from '../src/energy/similar.js'
import { dayCells, cellRuns, cellIcon, cellLabel, smoothCells, moonIcon } from '../src/energy/weather.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const H = 3600e3, D0 = new Date(2026, 10, 29).getTime(), DAY = 24 * H

// A synthetic day: kWh in 5-min slots, cum, total (as buildDays makes them)
const mkDay = (key, perSlot) => { const kwh = Array.from({ length: 288 }, (_, i) => perSlot(i)); const cum = [0]; kwh.forEach((v, i) => cum.push(cum[i] + v)); return { key, step: 5, kwh, cum, total: cum[288] } }
const cumAt = (d, m) => { const i = Math.max(0, Math.min(288, Math.floor(m / 5))); return i >= 288 ? d.cum[288] : d.cum[i] + d.kwh[i] * ((m - i * 5) / 5) }
const daylight = t => { const h = new Date(t).getHours(); return h >= 7 && h < 16 ? 60 : 0 }

// Features: observed rain and sun before now, forecast after, temperature by hour of day
const hours = [{ t: D0 + 8 * H, kind: 'rain', sun: 0, temp: 8 }, { t: D0 + 9 * H, kind: 'cloudy', sun: 0.1, temp: 9 }, { t: D0 + 10 * H, kind: 'clear', sun: 0.9, temp: 10 }]
const slots = [{ t: D0 + 12 * H, kind: 'rain' }, { t: D0 + 15 * H, kind: 'clear' }]
const ft = dayFeatures({ dayMs: D0, weekend: true, routineIds: ['sleep', 'meal'], hours, slots, nowMs: D0 + 11 * H, daylight })
ok(ft.rain === 1 + 3 && Math.abs(ft.sun - (1.0 + 0.8)) < 1e-9, `today: rain ${ft.rain} h (1 observed + 3 forecast), sun ${ft.sun.toFixed(2)} h (observed + forecast clear at 15:00)`)
ok(ft.tempHours.get(8) === 8 && ft.tempHours.size === 3, 'temperature by hour of day')
const fNone = dayFeatures({ dayMs: D0 - DAY, weekend: true, routineIds: ['sleep', 'meal'], hours: [] })
ok(fNone.rain === null && fNone.sun === null, 'a day without weather: no rain or sun value (not zero)')

// Distance: the terms that cannot be computed are left out, not counted as zero
const d1 = distance(ft, fNone, 3, 3)
ok(d1.d === 0 && !('rain' in d1.terms) && d1.terms.soFar === 0, 'same type, routines and energy so far, weather unknown: distance 0 on what is known')
const fWeekday = dayFeatures({ dayMs: D0 - 2 * DAY, weekend: false, routineIds: ['work'], hours: [{ t: D0 - 2 * DAY + 8 * H, kind: 'clear', sun: 1, temp: 15 }, { t: D0 - 2 * DAY + 9 * H, kind: 'clear', sun: 1, temp: 15 }, { t: D0 - 2 * DAY + 10 * H, kind: 'clear', sun: 1, temp: 15 }] })
const d2 = distance(ft, fWeekday, 3, 6)
ok(d2.terms.type === 1 && d2.terms.routines === 1 && d2.terms.temp === 1 && d2.d > 0.7, `weekday, other routines, 6 °C warmer: far (${d2.d.toFixed(2)})`)

// Nearest days and the prediction from them
const days = [mkDay('a', () => 0.04), mkDay('b', () => 0.03), mkDay('c', () => 0.05), mkDay('far', () => 0.2)]
const feats = { a: fNone, b: fNone, c: fNone, far: fWeekday }
const cands = days.map(day => ({ day, f: feats[day.key], soFar: cumAt(day, 660) }))
const near = nearest(ft, cumAt(days[0], 660), cands, 3)
ok(near.map(n => n.day.key).sort().join() === 'a,b,c', `the 3 nearest leave the weekday out (${near.map(n => n.day.key)})`)
const p = similarPrediction(near, 5, 660, cumAt)
const rem = k => ({ a: 0.04, b: 0.03, c: 0.05 })[k] * (288 - 132)
ok(Math.abs(p.total - (5 + rem('a'))) < 1e-9 && Math.abs(p.lo - (5 + rem('b'))) < 1e-9 && Math.abs(p.hi - (5 + rem('c'))) < 1e-9,
  `prediction ${p.total.toFixed(2)} = today + median of what similar days still used; band ${p.lo.toFixed(2)}..${p.hi.toFixed(2)}`)
ok(p.best.key === 'b' && p.n === 3, 'reference curve: the similar day that used the least')
ok(p.curve[0].m === 660 && p.curve.at(-1).m === 1440 && p.curve.every(c => c.lo <= c.mid && c.mid <= c.hi), 'curve from now to midnight, mid inside the band')
ok(similarPrediction([], 5, 660, cumAt) === null, 'no similar day: no prediction')

// Whole-day strip: observed, else forecast, else night or unknown
const isNight = t => { const h = new Date(t).getHours(); return h < 6 || h >= 17 }
const cells = dayCells([{ t: D0 + 2 * H, kind: null }, { t: D0 + 9 * H, kind: 'clear', isDay: true }], [{ t: D0 + 12 * H, kind: 'rain' }], D0, isNight)
ok(cells.length === 24 && cells[2].src === 'night' && cells[9].src === 'obs' && cells[12].src === 'fc' && cells[14].src === 'fc' && cells[15].src === 'unknown' && cells[20].src === 'night',
  'every hour has a cell: dry night = night, observed, forecast slot (3 h), daytime without data = unknown, night without data = night')
ok(cellIcon(cells[2]) === moonIcon(D0 + 2.5 * H) && cellIcon(cells[15]) === '❔' && cellLabel(cells[12]) === 'Rain (forecast)', 'icons and labels (a dry night: the moon of that hour, v1.32.0)')
const runs = cellRuns(cells)
ok(runs[0].src === 'night' && runs[0].m0 === 0 && runs[0].m1 === 360 && runs.at(-1).m1 === 1440 && runs.reduce((s, r) => s + r.m1 - r.m0, 0) === 1440, 'runs cover the whole day')

console.log(f ? `${f} FAILED` : 'all ok'); 
// smoothCells (v1.25.0): one dry observed hour between two of another kind takes theirs; wet hours stay
{
  const c = (i, kind, src = 'obs', isDay = true) => ({ i, src, kind, isDay })
  const sm = smoothCells([c(9, 'cloudy'), c(10, 'clear'), c(11, 'partly'), c(12, 'clear'), c(13, 'clear'), c(14, 'rain'), c(15, 'clear'), c(16, 'clear', 'fc')])
  ok(sm[2].kind === 'clear' && sm[2].kind0 === 'partly', 'a partly cloudy hour between two clear hours shows as clear, observed kind kept')
  ok(sm[1].kind === 'clear' && !sm[1].kind0, 'an hour between two different kinds is left alone')
  ok(sm[5].kind === 'rain', 'a wet hour is never absorbed')
  ok(cellRuns(sm).filter(r => r.kind === 'clear' && r.src === 'obs')[0].m1 - cellRuns(sm).filter(r => r.kind === 'clear' && r.src === 'obs')[0].m0 === 240, '10:00-14:00 one clear period')
  const sm2 = smoothCells([c(1, 'clear'), c(2, 'partly'), c(3, 'clear', 'fc')])
  ok(sm2[1].kind === 'partly', 'a forecast neighbour does not count')
}
console.log(f ? `${f} FAILED` : 'all ok');
process.exit(f ? 1 : 0)

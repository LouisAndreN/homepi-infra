import { dayFeatures, similarTotals } from '../src/energy/similar.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const DAY = 86400e3, T0 = new Date(2026, 10, 1).getTime()
const ms = i => T0 + i * DAY, key = i => `d${i}`
// 30 days: weekends (i % 7 in 5,6) use 15 kWh, weekdays 10 kWh; day 15 is a cheap weekday (7 kWh). v1.49.0: the
// kind of day is not a term itself, it shows through the data: here the routines (work on weekdays only)
const pool = Array.from({ length: 29 }, (_, i) => ({ key: key(i), ms: ms(i), kwh: [5, 6].includes(i % 7) ? 15 : (i === 15 ? 7 : 10) }))
const isWe = d => [5, 6].includes(Math.round((d.ms - T0) / DAY) % 7)
const feat = d => dayFeatures({ dayMs: d.ms, weekend: isWe(d), routineIds: isWe(d) ? [] : ['work'], hours: [] })
const todayMs = ms(29)
const r = similarTotals({ targets: [{ key: 'd20', ms: ms(20) }, { key: 'd26', ms: ms(26) }, { key: 'd33', ms: ms(33) }, { key: 'd0', ms: ms(0) }], pool, featuresOf: feat, todayMs, k: 5 })
// one week before d16 holds exactly 5 weekdays (9, 10, 11, 14, 15)
const w = similarTotals({ targets: [{ key: 'd16', ms: ms(16) }], pool, featuresOf: feat, todayMs, poolDays: 7, k: 5 }).get('d16')
ok(w && w.n === 5, 'weekday target: 5 similar days')
ok(w.best === 7 && w.bestKey === 'd15', 'best = the cheapest similar weekday (d15, 7 kWh)')
ok(w.median === 10, 'median of similar weekdays = 10')
ok(r.get('d26').best === 15, 'weekend target compared with weekends, through the routines (15 kWh)')
ok(r.get('d33') && r.get('d33').n === 5, 'future day: pool taken before today')
ok(!r.has('d0'), 'first day: no earlier day, no limit')
const early = similarTotals({ targets: [{ key: 'd3', ms: ms(3) }], pool, featuresOf: feat, todayMs })
ok(early.get('d3').n === 3, 'only days before the target are used (3 available)')
console.log(f ? `${f} FAILED` : 'all ok'); process.exit(f ? 1 : 0)

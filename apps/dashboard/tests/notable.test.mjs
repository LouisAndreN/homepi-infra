import { hourBadges, periodSummary, badgeText } from '../src/energy/notable.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const H = 3600e3, D = new Date(2026, 10, 29).getTime(), h = n => D + n * H
const hours = [{ t: h(9), temp: 12, rh: 50, wind: 4 }, { t: h(10), temp: 13, rh: 60, wind: 11.2 }, { t: h(11), temp: 31, rh: 40, wind: 15.5 }, { t: h(2), temp: -1, rh: 90 }]
const b = hourBadges(hours)
ok(b.get(h(10)).map(x => x.key).join() === 'wind', 'hour 10: strong wind')
ok(b.get(h(11)).map(x => x.key).join() === 'wind,heat', 'hour 11: wind and heat, in a fixed order')
ok(b.get(h(2)).map(x => x.key).join() === 'frost', 'night: frost')
ok(!b.has(h(9)), 'nothing notable at 9:00 (4 m/s, 12 °C)')
const p = periodSummary(D, 9 * 60, 12 * 60, hours, b)
ok(Math.round(p.temp) === 19 && Math.round(p.rh) === 50, `period 9-12: mean temperature and humidity (${p.temp}, ${p.rh})`)
ok(p.badges.map(x => x.key).join() === 'wind,heat' && p.badges[0].value === 15.5, 'period: each badge once, the worst value')
ok(periodSummary(D, 13 * 60, 15 * 60, hours, b).temp === null, 'a period without observation: no values')
ok(badgeText(p.badges[0]) === '💨 Strong wind: 15.5 m/s', badgeText(p.badges[0]))
console.log(f ? `${f} FAILED` : 'all ok'); process.exit(f ? 1 : 0)

import { hourBadges, periodSummary, badgeText } from '../src/energy/notable.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const H = 3600e3, D = new Date(2026, 10, 29).getTime(), h = n => D + n * H
const hours = [{ t: h(9), temp: 12, rh: 50, wind: 4 }, { t: h(10), temp: 13, rh: 60, wind: 11.2 }, { t: h(11), temp: 31, rh: 40, wind: 15.5 }, { t: h(2), temp: -1, rh: 90 }]
const indoor = { co2: [{ t: h(10) + 600e3, v: 900 }, { t: h(10) + 1200e3, v: 1180 }, { t: h(10) + 1800e3, v: 1050 }], iaq: [{ t: h(11), v: 160 }], rh: [{ t: h(2), v: 72 }, { t: h(3), v: 28 }] }
const b = hourBadges(hours, indoor)
ok(b.get(h(10)).map(x => x.key).join() === 'wind,co2', 'hour 10: strong wind and indoor CO2, in a fixed order')
ok(b.get(h(10)).find(x => x.key === 'co2').value === 1180, 'CO2 of the hour = its worst sample')
ok(b.get(h(11)).map(x => x.key).join() === 'wind,heat,iaq', 'hour 11: wind, heat, poor air')
ok(b.get(h(2)).map(x => x.key).join() === 'frost,damp' && b.get(h(3))[0].key === 'dry', 'night: frost and damp; dry the hour after')
ok(!b.has(h(9)), 'nothing notable at 9:00 (4 m/s, 12 °C)')
const p = periodSummary(D, 9 * 60, 12 * 60, hours, b)
ok(Math.round(p.temp) === 19 && Math.round(p.rh) === 50, `period 9-12: mean temperature and humidity (${p.temp}, ${p.rh})`)
ok(p.badges.map(x => x.key).join() === 'wind,heat,co2,iaq' && p.badges[0].value === 15.5, 'period: each badge once, the worst value')
ok(periodSummary(D, 13 * 60, 15 * 60, hours, b).temp === null, 'a period without observation: no values')
ok(badgeText(p.badges[0]) === '💨 Strong wind: 15.5 m/s', badgeText(p.badges[0]))
console.log(f ? `${f} FAILED` : 'all ok'); process.exit(f ? 1 : 0)

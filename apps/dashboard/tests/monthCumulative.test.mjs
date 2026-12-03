import { monthCumulative } from '../src/energy/monthCumulative.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const L = (best, median) => ({ best, median })
const rows = monthCumulative([
  { kwh: 8, lim: L(7, 9) }, { kwh: 10, lim: L(8, 9) }, { kwh: 3, lim: L(8, 9), today: true },
  { kwh: null, lim: L(7, 10), future: true }, { kwh: null, lim: L(7, 10), future: true },
])
ok(rows.map(r => r.cum).join() === '8,18,21,,', 'energy accumulates day after day, nothing for days to come')
ok(rows.map(r => r.cumLim).join() === '7,15,23,30,37', 'limit accumulates over every day of the month')
ok(rows[2].cumProj === 27, 'today counts at least its similar days median (18 + 9)')
ok(rows[4].cumProj === 47, 'days to come at their median (27 + 10 + 10)')
const gap = monthCumulative([{ kwh: 5 }, { kwh: 6, lim: L(5, 6) }])
ok(gap[0].cumLim === null && gap[1].cumLim === null, 'a day without limit: no cumulative limit from there on')
const noMed = monthCumulative([{ kwh: 5, lim: L(5, 6), today: true }, { future: true }])
ok(noMed[1].cumProj === null, 'a day to come without similar days: no projection')
ok(monthCumulative([{ kwh: null, lim: L(4, 5) }])[0].cum === 0, 'a day without data adds nothing (lower bound)')
// v1.62.0: today at the day chart's prediction, a day to come without similar days at the fallback
const p2 = monthCumulative([{ kwh: 8, lim: L(7, 9) }, { kwh: 3, lim: L(8, 9), today: true, pred: 11.5 }, { future: true, fallback: 9.5 }, { future: true, lim: L(7, 10) }])
ok(p2[1].cumProj === 19.5 && p2[1].dayProj === 11.5, `today at its prediction (8 + 11.5 = ${p2[1].cumProj})`)
ok(p2[2].cumProj === 29 && p2[2].dayProj === 9.5 && p2[3].cumProj === 39, 'a day to come without similar days at the fallback, the next at its median')
ok(monthCumulative([{ kwh: 7, today: true, pred: 5 }])[0].dayProj === 7, 'today never below what it has used')
console.log(f ? `${f} FAILED` : 'all ok'); process.exit(f ? 1 : 0)

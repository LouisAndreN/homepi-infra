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
console.log(f ? `${f} FAILED` : 'all ok'); process.exit(f ? 1 : 0)

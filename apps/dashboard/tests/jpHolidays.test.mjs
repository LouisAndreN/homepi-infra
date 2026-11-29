import { isJapaneseHoliday, isOffDay } from '../src/energy/jpHolidays.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const D = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
// 2026 national holidays (内閣府), with the substitute of May 6 and the citizens' holiday of Sep 22
const h2026 = ['2026-01-01', '2026-01-12', '2026-02-11', '2026-02-23', '2026-03-20', '2026-04-29', '2026-05-03', '2026-05-04', '2026-05-05', '2026-05-06',
  '2026-07-20', '2026-08-11', '2026-09-21', '2026-09-22', '2026-09-23', '2026-10-12', '2026-11-03', '2026-11-23']
const all = []; for (let d = new Date(2026, 0, 1); d.getFullYear() === 2026; d.setDate(d.getDate() + 1)) if (isJapaneseHoliday(d)) all.push(`2026-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)
ok(all.join() === h2026.join(), `2026 holidays: ${all.join(' ')}`)
ok(isJapaneseHoliday(D('2027-03-21')) && isJapaneseHoliday(D('2027-03-22')), '2027 vernal equinox on a Sunday, substitute on Monday')
ok(isOffDay(D('2026-11-28').getTime()) && isOffDay(D('2026-11-29').getTime()) && !isOffDay(D('2026-11-30').getTime()), 'weekend off, Monday on')
ok(isOffDay(D('2026-11-23').getTime()) && !isOffDay(D('2026-11-24').getTime()), 'Labour Thanksgiving Day off')
ok(isOffDay(D('2026-12-30').getTime()) && isOffDay(D('2027-01-02').getTime()) && !isOffDay(D('2026-12-28').getTime()), 'year-end break Dec 29 - Jan 3')
console.log(f ? `${f} FAILED` : 'all ok'); process.exit(f ? 1 : 0)

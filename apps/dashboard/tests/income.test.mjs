import { salaryDate, bonusDate, payments, duePayments, withAmount, isBusinessDay } from '../src/energy/income.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const ms = (y, m, d) => new Date(y, m - 1, d).getTime(), ymd = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}` }

// pay days
ok(ymd(salaryDate(2026, 10, { mode: 'last' })) === '11/30', 'last business day of Nov 2026: Mon 11/30')
ok(ymd(salaryDate(2026, 4, { mode: 'last' })) === '5/29', 'last business day of May 2026: Fri 5/29 (5/30-31 weekend)')
ok(ymd(salaryDate(2026, 0, { mode: 'day', day: 25 })) === '1/23', 'the 25th on a Sunday (Jan 2026): Fri 1/23')
ok(ymd(salaryDate(2026, 1, { mode: 'day', day: 31 })) === '2/27', 'the 31st in February: 2/28 is a Saturday, so Fri 2/27')
ok(ymd(salaryDate(2026, 8, { mode: 'day', day: 21 })) === '9/18', 'the 21st (Respect for the Aged Day, Mon): Fri 9/18')
ok(salaryDate(2026, 0, { mode: 'day' }) === null, 'no day set: no pay day')
ok(ymd(bonusDate(2026, { month: 6, day: null })) === '6/30', 'a bonus in June without a day: the last business day, Tue 6/30')
ok(ymd(bonusDate(2026, { month: 12, day: 10 })) === '12/10', 'a bonus on Dec 10 (Thu)')
ok(!isBusinessDay(ms(2026, 11, 3)) && isBusinessDay(ms(2026, 11, 4)), 'Culture Day is not a business day')

// due payments
const inc = { salary: { enabled: true, startDate: '2026-09-01', payDay: { mode: 'last' }, amounts: { '2026-09': 310000 } },
  bonuses: { enabled: true, startDate: '2026-01-01', items: [{ id: 'summer', label: 'Summer bonus', month: 6, day: 30 }, { id: 'winter', label: 'Winter bonus', month: 12, day: 10 }], amounts: {} } }
const p = payments(inc, ms(2026, 12, 3))
ok(p.filter(x => x.kind === 'salary').map(x => x.key).join() === '2026-11,2026-10,2026-09', `salaries from the start date, newest first: ${p.filter(x => x.kind === 'salary').map(x => x.key)}`)
ok(p.some(x => x.key === '2026:summer') && !p.some(x => x.key === '2026:winter'), 'the summer bonus is due, the winter one (12/10) not yet')
const due = duePayments(inc, ms(2026, 12, 3))
ok(due.length === 3 && due[0].key === '2026-11', `due: Nov and Oct salaries and the summer bonus (${due.map(d => d.key)})`)
const inc2 = withAmount(inc, due[0], 325000)
ok(inc2.salary.amounts['2026-11'] === 325000 && inc.salary.amounts['2026-11'] === undefined, 'an amount saved, the input untouched')
ok(duePayments(withAmount(inc2, { kind: 'bonus', key: '2026:summer' }, 400000), ms(2026, 12, 3)).length === 1, 'the bonus amount saved: one left due')
ok(payments({ salary: { enabled: false } }, ms(2026, 12, 3)).length === 0, 'income off: nothing due')

// upcoming pay days (v1.61.0): enterable ahead, never due
const up = payments(inc, ms(2026, 12, 3), 24, { upcoming: true }).filter(x => x.upcoming)
ok(up.some(x => x.key === '2026-12' && x.kind === 'salary') && up.some(x => x.key === '2026:winter'), `next salary (Dec) and the winter bonus are upcoming (${up.map(x => x.key)})`)
const fresh = { salary: { enabled: true, startDate: '2026-12-01', payDay: { mode: 'last' }, amounts: {} } }
ok(payments(fresh, ms(2026, 12, 3), 12, { upcoming: true }).length === 1 && duePayments(fresh, ms(2026, 12, 3)).length === 0, 'a salary starting this month: its first pay day can be entered, nothing due yet')
ok(payments({ bonuses: { enabled: true, items: [{ id: 'b1', month: 6 }] } }, ms(2026, 12, 3))[0].label === 'Bonus Jun 2026', 'a bonus without a name: "Bonus Jun 2026"')

// a fixed salary (v1.62.0): entered once, every pay day has it, nothing due
const fx = { salary: { enabled: true, startDate: '2026-09-01', payDay: { mode: 'last' }, fixed: true, fixedAmount: 300000, amounts: {} } }
ok(payments(fx, ms(2026, 12, 3)).every(x => x.amount === 300000) && duePayments(fx, ms(2026, 12, 3)).length === 0, 'fixed salary: every pay day at the fixed amount, nothing to enter')
ok(duePayments({ salary: { ...fx.salary, fixedAmount: null } }, ms(2026, 12, 3)).length === 3, 'fixed without its amount: the pay days are due')

console.log('FAILS:', f); process.exit(f ? 1 : 0)

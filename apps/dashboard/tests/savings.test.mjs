import { salaryByMonth, spentOfDay, salaryOfDay, savingsOverDays, yearForecast } from '../src/energy/savings.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const near = (a, b) => Math.abs(a - b) < 1e-6, ms = (y, m, d) => new Date(y, m - 1, d).getTime()
const income = { salary: { enabled: true, startDate: '2026-10-01', payDay: { mode: 'last' }, amounts: { '2026-10': 310000, '2026-11': 300000 } } }
const S = salaryByMonth(income, ms(2026, 12, 3))
ok(S.get('2026-11') === 310000 && S.get('2026-12') === 300000, 'the pay of a month funds the next one')
ok(near(salaryOfDay(ms(2026, 12, 5), S), 300000 / 31) && salaryOfDay(ms(2026, 10, 5), S) === null, 'a day: its month\'s salary / days; unknown before')
const C = { utilities: { electricity: { enabled: true, standingChargePerDay: 30, tiers: [{ from: 0, to: null, ratePerKwh: 30 }] },
  rent: { enabled: true, amountPerMonth: 93000 } }, subscriptions: [{ id: 's', name: 'X', amountPerMonth: 3100 }] }
ok(near(spentOfDay(ms(2026, 12, 5), 400, C), 400 + 3000 + 100), 'spent: the bill + rent + subscriptions')
ok(near(spentOfDay(ms(2026, 12, 5), null, C), 30 + 3000 + 100), 'no data: the fixed parts and the standing charge only')
const r = savingsOverDays(ms(2026, 12, 1), ms(2026, 12, 3), k => k === '2026-12-02' ? null : 400, C, S)
ok(near(r.salary, 3 * 300000 / 31) && near(r.spent, 2 * 3500 + 3130) && r.missing === 1 && near(r.saved, r.salary - r.spent), `3 days: saved ¥${Math.round(r.saved)}, 1 without data`)
ok(near(r.days.get('2026-12-01').saved, 300000 / 31 - 3500), 'a day saved = salary share - spent')
// the year predicted (v1.67.0): Nov known, Dec at its salary, the rest of December at the average bill
const inc2 = { ...income, bonuses: { enabled: true, items: [{ id: 'w', month: 12, day: 10 }], amounts: { '2026:w': 400000 } } }
const yf = yearForecast(ms(2026, 12, 3), () => 400, C, S, inc2)
ok(near(yf.salary, 310000 + 300000) && yf.bonuses === 400000 && yf.from === ms(2026, 11, 1), `income: Nov and Dec salaries and the December bonus (from ${new Date(yf.from).toDateString()})`)
ok(near(yf.spent, 61 * 400 + 2 * 93000 + 2 * 3100) && near(yf.saved, yf.income - yf.spent), `spent over Nov-Dec ¥${Math.round(yf.spent)}, saved ¥${Math.round(yf.saved)}`)
ok(yearForecast(ms(2026, 12, 3), () => 400, C, new Map(), {}) === null, 'no salary: no year figures')

console.log('FAILS:', f); process.exit(f ? 1 : 0)

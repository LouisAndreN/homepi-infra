import { salaryByMonth, spentOfDay, salaryOfDay, savingsOverDays, yearForecast, avgElec, savingsMargins, categoryDays, monthTotals } from '../src/energy/savings.js'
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
// v1.68.0: a day without energy data at its fixed parts plus an estimated electricity; flagged estimated
ok(near(spentOfDay(ms(2026, 12, 5), null, C, 250), 250 + 3000 + 100), 'no data, estimated electricity: it replaces the standing charge')
const r2 = savingsOverDays(ms(2026, 12, 1), ms(2026, 12, 2), k => k === '2026-12-02' ? null : 400, C, S, 250)
ok(near(r2.days.get('2026-12-02').spent, 3350) && r2.days.get('2026-12-02').estimated && !r2.days.get('2026-12-01').estimated, 'the day without data: estimated, at ¥250 of electricity')
ok(avgElec(ms(2026, 12, 3), k => k >= '2026-11-29' ? 300 : null) === 300 && avgElec(ms(2026, 12, 3), () => null) === null, 'avgElec: over the measured days only')
// the year predicted (v1.68.0): every day from January 1st; Nov and Dec salaries known, Jan-Oct listed as missing
const inc2 = { ...income, bonuses: { enabled: true, items: [{ id: 'w', month: 12, day: 10 }], amounts: { '2026:w': 400000 } } }
const measured = k => k >= '2026-11-01' && k <= '2026-12-02'
const yf = yearForecast(ms(2026, 12, 3), k => measured(k) ? 400 : null, C, S, inc2, k => measured(k) ? 370 : null)
ok(yf.from === ms(2026, 1, 1) && near(yf.salary, 310000 + 300000) && yf.bonuses === 400000, 'from January 1st; income: Nov and Dec salaries and the December bonus')
ok(yf.noSalary.length === 10 && yf.noSalary[0] === '2026-01' && yf.noSalary.at(-1) === '2026-10', `months without a salary: ${yf.noSalary.join(' ')}`)
const unmeasured = 365 - 32
ok(yf.noData === 337 - 32 - 1 && near(yf.estElec, 370), `days gone without energy data: ${yf.noData}`)
ok(near(yf.spent, 32 * 400 + unmeasured * 370 + 12 * 93000 + 12 * 3100) && near(yf.saved, yf.income - yf.spent), `spent over the year ¥${Math.round(yf.spent)} (unmeasured and future days at ¥370)`)
ok(yearForecast(ms(2026, 12, 3), () => 400, C, new Map(), {}) === null, 'no salary: no year figures')

// v1.69.0: the margins (months, weekdays)
const rr = savingsOverDays(ms(2026, 11, 30), ms(2026, 12, 6), k => k === '2026-12-05' ? null : 400, C, S, 250)
const mg = savingsMargins(rr.days, k => ({ coverage: k === '2026-12-02' ? 0.5 : 1 }))
ok(mg.months.length === 2 && mg.months[0].key === '2026-11' && mg.months[0].days === 1 && !mg.months[0].complete, 'months: November has 1 day, not complete')
ok(mg.months[1].partial && near(mg.months[1].saved, [...rr.days].filter(([k]) => k >= '2026-12').reduce((a, [, d]) => a + d.saved, 0)), 'December: partial (a day partial, a day without data), its savings summed')
ok(mg.weekdays[2].n === 0 && mg.weekdays[5].n === 0 && mg.weekdays[3].n === 1 && near(mg.weekdays[3].avg, 300000 / 31 - 3500), 'weekdays: the partial Wed and the unmeasured Sat left out; Thu its saving')
// v1.70.0: a month's electricity bill entered by hand: the days without data share it, and are not a gap
const CB = { ...C, utilities: { ...C.utilities, electricity: { ...C.utilities.electricity, payment: { method: 'auto', bills: { '2026-06': 9000 } } } } }
ok(near(spentOfDay(ms(2026, 6, 10), null, CB, 250), 300 + 93000 / 30 + 3100 / 30), 'a June day without data: its share of the June bill, not the estimate')
const rb = savingsOverDays(ms(2026, 6, 1), ms(2026, 6, 30), () => null, CB, new Map([['2026-06', 300000]]), 250)
ok(rb.missing === 0 && !rb.days.get('2026-06-10').estimated && near([...rb.days.values()].reduce((a, d) => a + d.spent, 0), 9000 + 93000 + 3100), 'June billed: no gap, the month adds up to its bill')
const yb = yearForecast(ms(2026, 12, 3), k => measured(k) ? 400 : null, CB, S, inc2, k => measured(k) ? 370 : null)
ok(yb.noData === yf.noData - 30, `the billed June is no longer missing: ${yb.noData} days`)
// v1.72.0: one category day by day, and by month
{ const CE = { utilities: { electricity: { enabled: true, startDate: '2026-11-01', baseFeePerMonth: 900, tiers: [{ from: 0, to: null, ratePerKwh: 30 }], payment: { bills: { '2026-11': 9000 } } },
    gas: { enabled: true, startDate: '2026-11-01', payment: { method: 'paper', bills: { '2026-11': 3000 } } } } }
  const el = categoryDays('electricity', ms(2026, 10, 31), ms(2026, 12, 3), { elecOf: k => k === '2026-12-02' ? 333 : null, coverageOf: k => k === '2026-12-02' ? 1 : null, contract: CE, estElec: 250 })
  ok(el.get('2026-10-31').v === null && near(el.get('2026-11-10').v, 300) && !el.get('2026-11-10').partial, 'electricity: nothing before its start; November from its bill, not partial')
  ok(el.get('2026-12-02').v === 333 && el.get('2026-12-01').v === 250 && el.get('2026-12-01').partial, 'December: the measured day, else the estimate (partial)')
  const g = categoryDays('gas', ms(2026, 11, 29), ms(2026, 12, 3), { contract: CE })
  ok(near(g.get('2026-11-29').v, 100) && !g.get('2026-11-29').partial && near(g.get('2026-12-01').v, 3000 / 31) && !g.get('2026-12-01').partial, 'gas: its bill / days; December estimated but not a gap yet')
  const mt = monthTotals(el)
  ok(mt.length === 3 && mt[1].key === '2026-11' && near(mt[1].v, 9000) && mt[1].complete && !mt[1].partial && mt[2].partial && !mt[2].complete && mt[0].partial,
    'monthTotals: November whole = its bill; December partial, not whole; October without values partial') }
console.log('FAILS:', f); process.exit(f ? 1 : 0)

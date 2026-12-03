import { gasOfMonth, gasOfDay, phoneOfMonth, dueBills, withBill, paperBill, billRows, variableEstimated } from '../src/energy/bills.js'
import { internetOfDay, waterOfDay, waterPeriodOf, monthCost, dailyCosts, monthExtras, rentOfDay } from '../src/energy/tariff.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const near = (a, b) => Math.abs(a - b) < 1e-6, ms = (y, m, d) => new Date(y, m - 1, d).getTime()
// gas: the month's bill, else the average of the last 3 bills, else the base fee
const G = { utilities: { gas: { enabled: true, startDate: '2026-04-01', baseFeePerMonth: 1000, payment: { method: 'paper', bills: { '2026-08': 2000, '2026-09': 3000, '2026-10': 4000, '2026-11': 5000 } } } } }
ok(gasOfMonth(ms(2026, 11, 15), G).amount === 5000 && !gasOfMonth(ms(2026, 11, 15), G).estimated, 'gas: the entered bill')
ok(gasOfMonth(ms(2026, 12, 1), G).amount === 5000 && gasOfMonth(ms(2026, 12, 1), G).estimated, 'gas to come: v1.73.0 the latest bill before it (November), estimated')
ok(gasOfMonth(ms(2026, 5, 1), G).amount === 1000, 'gas without earlier bills: the base fee')
ok(gasOfMonth(ms(2026, 3, 1), G).amount === null && gasOfDay(ms(2026, 3, 5), G) === 0, 'before the start: nothing')
ok(near(gasOfDay(ms(2026, 11, 5), G), 5000 / 30), 'a day: the month\'s bill / days')
ok(near(monthExtras(ms(2026, 11, 1), 30, G).gas, 5000) && near(monthExtras(ms(2026, 11, 1), 30, G).total, 5000), 'the month\'s extras count the gas')
// paper categories: the entered bill replaces the contract amount
const N = { utilities: { internet: { enabled: true, amountPerMonth: 6000, payment: { method: 'paper', bills: { '2026-11': 9000 } } },
  rent: { enabled: true, amountPerMonth: 90000, payment: { method: 'auto', account: 'SMBC', bills: { '2026-11': 1 } } } } }
ok(near(internetOfDay(ms(2026, 11, 3), N), 300) && near(internetOfDay(ms(2026, 10, 3), N), 6000 / 31), 'internet on paper: the bill for its month, the contract amount otherwise')
ok(near(rentOfDay(ms(2026, 11, 3), N), 3000), 'rent debited: a bill entered is ignored (auto)')
// water on paper: by billing period, keyed by its first month
const W = { utilities: { water: { enabled: true, amount: 6000, everyMonths: 2, billDate: '2026-09-10', payment: { method: 'paper', bills: { '2026-09': 6100 } } } } }
const per = waterPeriodOf(ms(2026, 10, 1), W)
ok(near(waterOfDay(ms(2026, 10, 1), W), 6100 / 61) && near(waterOfDay(ms(2026, 12, 1), W), 6000 / 61), `water: the period's bill (${new Date(per.start).toDateString()} → ${new Date(per.end).toDateString()})`)
// electricity on paper: scaled to the bill
const E = { utilities: { electricity: { enabled: true, standingChargePerDay: 10, tiers: [{ from: 0, to: null, ratePerKwh: 30 }], payment: { method: 'paper', bills: { '2026-11': 12000 } } } } }
const full = monthCost(300, 30, E, ms(2026, 11, 1), 300)
ok(near(full.elec, 12000) && full.billed, 'electricity: the whole month equals the bill')
ok(near(monthCost(150, 15, E, ms(2026, 11, 1), 300).elec, (150 * 30 + 150) * 12000 / 9300), 'half the month: its share at the bill\'s factor')
const dc = dailyCosts(Array.from({ length: 30 }, (_, i) => ({ key: `2026-11-${String(i + 1).padStart(2, '0')}`, t: ms(2026, 11, i + 1), kwh: 10 })), E)
ok(near([...dc.values()].reduce((a, c) => a + c.elec, 0), 12000) && dc.get('2026-11-05').billed, 'dailyCosts: the days of a billed month add up to the bill')
// v1.70.0: an electricity bill entered while debited counts too; a month not wholly measured gets it evenly
const ED = { utilities: { electricity: { ...E.utilities.electricity, payment: { method: 'auto', bills: { '2026-11': 12000 } } } } }
ok(near(monthCost(300, 30, ED, ms(2026, 11, 1), 300).elec, 12000), 'debited: an entered bill replaces the computed electricity')
const dc2 = dailyCosts([1, 2].map(d => ({ key: `2026-11-0${d}`, t: ms(2026, 11, d), kwh: 10 + d * 20 })), ED)
ok(near(dc2.get('2026-11-01').elec, 400) && near(dc2.get('2026-11-02').elec, 400), 'a month partly measured: the bill / its days, each day the same')
// the bills to enter
const due = dueBills({ ...G, utilities: { ...G.utilities, ...N.utilities, ...W.utilities } }, ms(2026, 12, 3), 12, { waterPeriodOf })
ok(due.filter(b => b.cat === 'gas').map(b => b.key).join() === '2026-07,2026-06,2026-05,2026-04', 'gas: the months gone since the start without a bill')
ok(due.some(b => b.cat === 'internet' && b.key === '2026-10') && !due.some(b => b.cat === 'rent'), 'internet on paper asked for, the debited rent not')
ok(due.some(b => b.cat === 'water' && b.key === '2026-07') && !due.some(b => b.cat === 'water' && b.key === '2026-09'), 'water: the periods ended without a bill (the current one not yet)')
const G2 = withBill(G, { cat: 'gas', key: '2026-07' }, 2500)
ok(G2.utilities.gas.payment.bills['2026-07'] === 2500 && G.utilities.gas.payment.bills['2026-07'] === undefined && paperBill(G2.utilities.gas, '2026-07') === 2500, 'withBill: a new contract')
// v1.71.0: the phone, a variable bill like the gas; bill rows back to the start date
const P = { utilities: { phone: { enabled: true, startDate: '2024-03-15', baseFeePerMonth: 3000, payment: { method: 'auto', bills: { '2026-10': 4200 } } } } }
ok(phoneOfMonth(ms(2026, 10, 1), P).amount === 4200 && phoneOfMonth(ms(2026, 11, 1), P).amount === 4200 && phoneOfMonth(ms(2026, 11, 1), P).estimated, 'phone: its bill, then the latest bill before')
ok(variableEstimated(ms(2026, 11, 1), P) && !variableEstimated(ms(2026, 10, 1), P), 'variableEstimated: November\'s phone missing, October\'s entered')
ok(dueBills(P, ms(2026, 12, 3)).some(b => b.cat === 'phone' && b.key === '2026-11'), 'the phone bills are asked for')
const rowsP = billRows(P, 'phone', P.utilities.phone, ms(2026, 12, 3), 12, { name: 'Phone', toStart: true })
ok(rowsP.length === 33 && rowsP.at(-1).key === '2024-03', `rows back to the start date: ${rowsP.length}, the oldest ${rowsP.at(-1).key}`)
console.log('FAILS:', f); process.exit(f ? 1 : 0)

import { energyCost, dayCost, monthCost, waterPeriodOf, waterOfDay, waterOfDays, dailyCosts, elecOn, cumulativeYen, internetOfDay, monthExtras, rentOfDay, standingOfDay } from '../src/energy/tariff.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const near = (a, b) => Math.abs(a - b) < 1e-6
const ms = (y, m, d) => new Date(y, m - 1, d).getTime()
const C = (water = {}, elec = {}) => ({ utilities: {
  electricity: { enabled: true, standingChargePerDay: 50, tiers: [{ from: 0, to: 120, ratePerKwh: 30 }, { from: 120, to: null, ratePerKwh: 40 }], ...elec },
  water: { enabled: true, amount: 6100, everyMonths: 2, billDate: '2026-11-20', ...water } } })

// electricity, unchanged without a date
ok(near(energyCost(100, 130, C()), 20 * 30 + 10 * 40), `tiers across the 120 kWh band: ${energyCost(100, 130, C())}`)
ok(near(dayCost(10, 0, C()), 350), `a day without date has no water: ${dayCost(10, 0, C())}`)
ok(near(energyCost(0, 10, C({}, { adjustPerKwh: -2.5 })), 300), 'v1.71.0: no per-kWh adjustment any more (a stored one is ignored)')

// water: bimonthly bills on the 20th, from the reference 2026-11-20
const p = waterPeriodOf(ms(2026, 12, 1), C())
ok(p.start === ms(2026, 11, 20) && p.end === ms(2027, 1, 20), `period holding 12/1: 11/20 -> 1/20 (${new Date(p.start).toDateString()} -> ${new Date(p.end).toDateString()})`)
const p0 = waterPeriodOf(ms(2026, 10, 3), C())
ok(p0.start === ms(2026, 9, 20) && p0.end === ms(2026, 11, 20), 'period before the reference date: 9/20 -> 11/20')
ok(waterPeriodOf(ms(2026, 11, 20), C()).start === ms(2026, 11, 20), 'the billing day starts its period')
ok(near(waterOfDay(ms(2026, 12, 1), C()), 6100 / 61), `a day = amount / days of its period (61): ${waterOfDay(ms(2026, 12, 1), C()).toFixed(2)}`)
const sum = waterOfDays(ms(2026, 11, 20), 61, C())
ok(near(sum, 6100), `a whole period adds up to the bill: ${sum.toFixed(2)}`)
const m31 = C({ billDate: '2026-01-31', everyMonths: 1 })
ok(waterPeriodOf(ms(2026, 2, 15), m31).end === ms(2026, 2, 28) && waterPeriodOf(ms(2026, 3, 1), m31).start === ms(2026, 2, 28), 'a bill on the 31st falls on the last day of a short month')
ok(waterOfDay(ms(2026, 12, 1), C({ startDate: '2026-12-02' })) === 0 && waterOfDay(ms(2026, 12, 2), C({ startDate: '2026-12-02' })) > 0, 'no water before its start date')
ok(waterOfDay(ms(2026, 12, 1), C({ enabled: false })) === 0 && waterOfDay(ms(2026, 12, 1), C({ amount: 0 })) === 0 && waterOfDay(ms(2026, 12, 1), C({ billDate: '' })) === 0, 'no water when off, no amount or no billing date')
ok(waterOfDay(ms(2026, 12, 1), { utilities: { water: { enabled: true, ratePerM3: 300, standingChargePerDay: 10 } } }) === 0, 'an old contract (rate per m3, never measured) adds no water')

// a day with its date: electricity + its water; electricity before its start is not priced
ok(near(dayCost(10, 0, C(), ms(2026, 12, 1)), 350 + 6100 / 61), 'dated day: electricity + water')
ok(dayCost(10, 0, C({}, { startDate: '2026-12-05' }), ms(2026, 12, 1)) === null && elecOn(C({}, { startDate: '2026-12-05' }), ms(2026, 12, 5)), 'electricity not priced before its start date')

// a month: standing charge only from the electricity start, water of its days
const mc = monthCost(100, 31, C({}, { startDate: '2026-12-11' }), ms(2026, 12, 1))
ok(near(mc.standing, 21 * 50) && near(mc.water, waterOfDays(ms(2026, 12, 1), 31, C())) && near(mc.total, mc.energy + mc.standing + mc.water), `month from the 11th: 21 days of standing charge, water ¥${mc.water.toFixed(0)}`)
ok(near(monthCost(100, 31, C()).total, 3000 + 1550) && monthCost(100, 31, C()).water === 0, 'month without its date: no water (as before)')

// every day of a list, each on top of its month
const days = [{ key: '2026-11-30', t: ms(2026, 11, 30), kwh: 130 }, { key: '2026-12-01', t: ms(2026, 12, 1), kwh: 100 }, { key: '2026-12-02', t: ms(2026, 12, 2), kwh: 30 }]
const dc = dailyCosts(days, C())
ok(near(dc.get('2026-12-02').elec, 20 * 30 + 10 * 40 + 50), `12/2 priced above the 100 kWh of 12/1 (new month, 11/30 not counted): ${dc.get('2026-12-02').elec}`)
ok(near(dc.get('2026-12-01').total, 100 * 30 + 50 + 6100 / 61), 'total = electricity + water')
ok(dailyCosts(days, C({}, { startDate: '2026-12-01' })).get('2026-11-30').total === null, 'a day before the electricity start: no total')

// the day accumulated in yen (day chart): standing charge and water spread over the day, the bill at 24:00
const c0 = cumulativeYen(0, 0, 50, C(), ms(2026, 12, 1)), c12 = cumulativeYen(720, 4, 50, C(), ms(2026, 12, 1)), c24 = cumulativeYen(1440, 10, 50, C(), ms(2026, 12, 1))
ok(c0.total === 0, 'midnight: nothing yet')
ok(near(c12.water, 50) && near(c12.elec, 4 * 30 + 25), `noon: half the water and standing charge, ¥${c12.total}`)
ok(near(c24.total, dayCost(10, 50, C(), ms(2026, 12, 1))), `24:00 = the day's bill ¥${c24.total.toFixed(0)}`)
ok(cumulativeYen(600, 3, 0, C({}, { enabled: false }), ms(2026, 12, 1)) === null, 'no electricity contract: not in yen')

// internet (v1.60.0): a fixed amount per month, spread over its days
const N = C({}, {}); N.utilities.internet = { enabled: true, startDate: '2026-12-10', amountPerMonth: 6200 }
ok(internetOfDay(ms(2026, 12, 9), N) === 0 && near(internetOfDay(ms(2026, 12, 10), N), 200), 'internet: nothing before its start, then ¥6200 / 31 days')
ok(near(monthCost(0, 31, N, ms(2026, 12, 1)).internet, 22 * 200), 'month: internet from its start date')
ok(near(cumulativeYen(1440, 10, 50, N, ms(2026, 12, 10)).total, dayCost(10, 50, N, ms(2026, 12, 10))) && near(cumulativeYen(720, 0, 0, N, ms(2026, 12, 10)).internet, 100), 'day in yen: internet spread over the day')

// rent and subscriptions (v1.64.0): in the month, not in the day
const RS = C(); RS.utilities.rent = { enabled: true, startDate: '2026-12-01', amountPerMonth: 93000 }
RS.subscriptions = [{ id: 's1', name: 'Netflix', amountPerMonth: 1490 }, { id: 's2', name: 'Gym', amountPerMonth: 7700, startDate: '2026-12-16' }]
const ex = monthExtras(ms(2026, 12, 1), 31, RS)
ok(near(ex.rent, 93000) && near(ex.subs.find(x => x.id === 's1').amount, 1490) && near(ex.subs.find(x => x.id === 's2').amount, 7700 * 16 / 31), `month: rent, a subscription, another from the 16th (¥${ex.total.toFixed(0)})`)
ok(near(dayCost(10, 0, RS, ms(2026, 12, 5)), dayCost(10, 0, C(), ms(2026, 12, 5))) && rentOfDay(ms(2026, 11, 30), RS) === 0, 'not in the day; no rent before its start')

// v1.71.0: a monthly base fee, a day carrying base / days of its month; it replaces the standing charge per day
{ const B = { utilities: { electricity: { enabled: true, standingChargePerDay: 50, baseFeePerMonth: 930, tiers: [{ from: 0, to: null, ratePerKwh: 30 }] } } }
  ok(near(standingOfDay(B.utilities.electricity, new Date(2026, 10, 5).getTime()), 31) && near(monthCost(0, 30, B, new Date(2026, 10, 1).getTime()).standing, 930), 'base fee: ¥930 in November, ¥31 a day')
  ok(near(standingOfDay({ standingChargePerDay: 50 }, 0), 50), 'without a base fee: the old standing charge per day') }
console.log('FAILS:', f); process.exit(f ? 1 : 0)

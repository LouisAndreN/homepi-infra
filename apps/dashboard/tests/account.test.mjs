import assert from 'node:assert/strict'
import { accountNow, ymdOf } from '../src/energy/account.js'
import { withAmount, payments } from '../src/energy/income.js'
const at = (m, d, h = 15) => new Date(2026, m - 1, d, h).getTime()
const contract = { utilities: { electricity: { enabled: false }, rent: { enabled: true, amountPerMonth: 62000, startDate: '2026-01-01' } }, subscriptions: [] }   // ¥2,000 a day in December
const income = { salary: { enabled: true, startDate: '2026-01-01', payDay: { mode: 'day', day: 25 }, amounts: {} },
  bonuses: { enabled: true, startDate: '2026-01-01', items: [{ id: 'b1', month: 12, day: 10 }], amounts: { '2026:b1': 400000 } },
  account: { balance: 1000000, asOf: '2026-12-08' } }
const today = at(12, 28)
let a = accountNow(income, contract, today)
assert.equal(a.days, 20); assert.equal(Math.round(a.spent), 40000); assert.equal(a.received, 400000, 'the bonus since the date')
assert.equal(Math.round(a.now), 1360000); assert.deepEqual(a.missing.map(p => p.key), ['2026-12'], 'the December salary is asked for, not guessed')
// the bug of 2026-12-28: entering the salary must move the account
const pay = payments(income, today).find(p => p.key === '2026-12')
a = accountNow(withAmount(income, pay, 300000), contract, today)
assert.equal(Math.round(a.now), 1660000); assert.equal(a.missing.length, 0)
// a payment on or before the balance's date is already in it
const after = { ...withAmount(income, pay, 300000), account: { balance: 1000000, asOf: '2026-12-25' } }
a = accountNow(after, contract, today); assert.equal(a.received, 0); assert.equal(a.days, 3); assert.equal(Math.round(a.now), 994000)
// a measured day counts its bill (plus the rent)
a = accountNow(after, contract, today, k => k === '2026-12-27' ? 500 : null); assert.equal(Math.round(a.spent), 6500)
// nothing computed: entered today, in the future, without a date; no balance
for (const asOf of ['2026-12-28', '2027-01-05', '']) { a = accountNow({ ...income, account: { balance: 5, asOf } }, contract, today); assert.equal(a.now, 5); assert.equal(a.days, 0) }
assert.equal(accountNow({}, contract, today), null)
assert.equal(accountNow({ account: { balance: 100, asOf: '2026-12-27' } }, null, today).now, 100, 'no contract')
assert.equal(ymdOf(at(12, 28, 1)), '2026-12-28', 'the local day at 1:00')
// several years back
a = accountNow({ ...income, salary: { ...income.salary, startDate: '2023-01-01', fixed: true, fixedAmount: 1 }, bonuses: {}, account: { balance: 0, asOf: '2023-12-31' } }, null, today)
assert.equal(a.received, 36)
console.log('account: ok')

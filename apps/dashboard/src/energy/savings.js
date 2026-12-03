// Savings day by day (v1.66.0, the year calendar): the salary received the month before, spread over the days of the
// month it pays for, less that day's spending (energy/tariff.js: electricity, water, internet, rent, subscriptions).
// Pure functions, unit-tested with node (tests/savings.test.mjs). What a day "saves" is an allocation: the salary and
// the fixed parts are the same every day of a month, so from one day to the next only the electricity changes it.
import { payments, bonusDate, bonusKey } from './income.js'
import { rentOfDay, subscriptionsOfDay, waterOfDay, internetOfDay, elecOn } from './tariff.js'

const pad2 = n => String(n).padStart(2, '0')
const keyOfDay = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` }

// 'YYYY-MM' of the month paid for -> the salary received (the pay of the month before), from the entered amounts
export function salaryByMonth(income, todayMs) {
  const out = new Map()
  for (const p of payments(income, todayMs, 36)) {
    if (p.kind !== 'salary' || p.amount == null) continue
    const [y, m] = p.key.split('-').map(Number), next = new Date(y, m, 1)   // m is 1-based: new Date(y, m) is the next month
    out.set(`${next.getFullYear()}-${pad2(next.getMonth() + 1)}`, p.amount)
  }
  return out
}

// The spending of a day: its bill when measured (dailyCosts total: electricity with its standing charge, water,
// internet), else its fixed parts only; plus the rent and the subscriptions
export function spentOfDay(dayMs, bill, contract) {
  const el = contract?.utilities?.electricity
  const base = bill != null ? bill : waterOfDay(dayMs, contract) + internetOfDay(dayMs, contract) + (elecOn(contract, dayMs) ? el.standingChargePerDay || 0 : 0)
  return base + rentOfDay(dayMs, contract) + subscriptionsOfDay(dayMs, contract).reduce((a, x) => a + x.amount, 0)
}

// The salary's share of a day, or null when the month's salary is unknown
export function salaryOfDay(dayMs, salMap) {
  const d = new Date(dayMs), s = salMap.get(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`)
  return s == null ? null : s / new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
}

// Every day from fromMs to toMs (local days): salary share, spending, saved (null without a salary), and the totals.
// billOf(key) -> the day's measured bill or null. missing: the days without energy data (their electricity unknown).
export function savingsOverDays(fromMs, toMs, billOf, contract, salMap) {
  const days = new Map(); let salary = 0, spent = 0, missing = 0, withSalary = 0
  for (let d = new Date(fromMs); d.getTime() <= toMs; d.setDate(d.getDate() + 1)) {
    const t = d.getTime(), key = keyOfDay(t), bill = billOf(key)
    if (bill == null) missing++
    const s = salaryOfDay(t, salMap), x = spentOfDay(t, bill, contract)
    days.set(key, { salary: s, spent: x, saved: s == null ? null : s - x })
    spent += x
    if (s != null) { salary += s; withSalary++ }
  }
  return { days, salary, spent, saved: salary - spent, missing, withSalary }
}

// The calendar year predicted (v1.67.0): what is known up to today, then the rest of the year projected.
// Income: the salary shares (the last known salary for the months not entered yet) and the bonuses of the year
// (their entered amounts; a bonus to come without an amount counts nothing). Spending: the days so far as in
// savingsOverDays, the days to come at their fixed parts plus the average measured bill of the last 30 days.
// From the salary's start only when it starts this year (from = its first known day).
export function yearForecast(todayMs, billOf, contract, salMap, income) {
  const t0 = new Date(todayMs), y = t0.getFullYear()
  const start = new Date(y, 0, 1).getTime(), end = new Date(y, 11, 31).getTime()
  const today = new Date(y, t0.getMonth(), t0.getDate()).getTime()
  const lastSalary = [...salMap.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).at(-1)?.[1] ?? null
  // the average measured bill of the last 30 days
  let n = 0, sum = 0
  for (let i = 1; i <= 30; i++) { const d = new Date(today); d.setDate(d.getDate() - i); const b = billOf(keyOfDay(d.getTime())); if (b != null) { sum += b; n++ } }
  const avgBill = n ? sum / n : null
  let salary = 0, spent = 0, from = null
  for (let d = new Date(start); d.getTime() <= end; d.setDate(d.getDate() + 1)) {
    const t = d.getTime(), future = t > today
    let s = salaryOfDay(t, salMap)
    if (s == null && future && lastSalary != null) s = lastSalary / new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
    if (s == null) continue                      // before the salary's start: outside the year's figures
    from = from ?? t
    salary += s
    spent += spentOfDay(t, future ? avgBill : billOf(keyOfDay(t)), contract)
  }
  let bonuses = 0
  const bon = income?.bonuses
  if (bon?.enabled) for (const b of bon.items || []) {
    const dt = bonusDate(y, b), a = bon.amounts?.[bonusKey(y, b.id)]
    if (dt != null && a > 0 && (from == null || dt >= from)) bonuses += a
  }
  return from == null ? null : { year: y, from, income: salary + bonuses, salary, bonuses, spent, saved: salary + bonuses - spent }
}

// Savings day by day (v1.66.0, the year calendar): the salary received the month before, spread over the days of the
// month it pays for, less that day's spending (energy/tariff.js: electricity, water, internet, rent, subscriptions).
// Pure functions, unit-tested with node (tests/savings.test.mjs). What a day "saves" is an allocation: the salary and
// the fixed parts are the same every day of a month, so from one day to the next only the electricity changes it.
import { payments, bonusDate, bonusKey } from './income.js'
import { elecBill, variableEstimated } from './bills.js'
import { rentOfDay, subscriptionsOfDay, waterOfDay, internetOfDay, elecOn, gasOfDay, phoneOfDay, standingOfDay } from './tariff.js'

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
// internet), else its fixed parts with the electricity at estElec when given (v1.68.0: the average of recent
// measured days, see avgElec) or at its standing charge alone; plus the rent and the subscriptions
export function spentOfDay(dayMs, bill, contract, estElec = null) {
  const el = contract?.utilities?.electricity, mb = elecOn(contract, dayMs) ? elecBill(contract, dayMs) : null
  // v1.70.0: a month's electricity bill entered by hand: its share of the day (the months before the measurements)
  const elec = !elecOn(contract, dayMs) ? 0 : mb != null ? mb / new Date(new Date(dayMs).getFullYear(), new Date(dayMs).getMonth() + 1, 0).getDate() : estElec ?? standingOfDay(el, dayMs)
  const base = bill != null ? bill : waterOfDay(dayMs, contract) + internetOfDay(dayMs, contract) + elec
  // v1.69.0: plus the gas; v1.71.0: and the phone (its month's bill, or its estimate, spread over the month)
  return base + rentOfDay(dayMs, contract) + gasOfDay(dayMs, contract) + phoneOfDay(dayMs, contract) + subscriptionsOfDay(dayMs, contract).reduce((a, x) => a + x.amount, 0)
}

// The average electricity (with its standing charge) of the days measured among the 30 before todayMs, or null.
// elecOf(key) -> the day's electricity when measured and complete, else null (v1.68.0)
export function avgElec(todayMs, elecOf) {
  const t0 = new Date(todayMs); let n = 0, sum = 0
  for (let i = 1; i <= 30; i++) {
    const d = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() - i), e = elecOf(keyOfDay(d.getTime()))
    if (e != null) { sum += e; n++ }
  }
  return n ? sum / n : null
}

// The salary's share of a day, or null when the month's salary is unknown
export function salaryOfDay(dayMs, salMap) {
  const d = new Date(dayMs), s = salMap.get(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`)
  return s == null ? null : s / new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
}

// Every day from fromMs to toMs (local days): salary share, spending, saved (null without a salary), and the totals.
// billOf(key) -> the day's measured bill or null. missing: the days without energy data, their electricity at estElec
// (v1.68.0; null: the standing charge alone). Each day: estimated (no energy data) to be shown as partial.
export function savingsOverDays(fromMs, toMs, billOf, contract, salMap, estElec = null) {
  const days = new Map(); let salary = 0, spent = 0, missing = 0, withSalary = 0
  for (let d = new Date(fromMs); d.getTime() <= toMs; d.setDate(d.getDate() + 1)) {
    const t = d.getTime(), key = keyOfDay(t), bill = billOf(key)
    const est = bill == null && !(elecOn(contract, t) && elecBill(contract, t) != null)   // v1.70.0: a bill entered is data
    if (est) missing++
    const s = salaryOfDay(t, salMap), x = spentOfDay(t, bill, contract, estElec)
    // gasEstimated (v1.69.0; v1.71.0: gas or phone): a month gone whose variable bill is not entered (its estimate counts): shown as partial;
    // the current month's bill cannot have come yet, its estimate is not a gap
    days.set(key, { salary: s, spent: x, saved: s == null ? null : s - x, estimated: est, gasEstimated: new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() <= toMs && variableEstimated(t, contract) })
    spent += x
    if (s != null) { salary += s; withSalary++ }
  }
  return { days, salary, spent, saved: salary - spent, missing, withSalary }
}

// The calendar year predicted (v1.67.0; v1.68.0: every day from January 1st, what is missing reported).
// Income: the salary shares (the last known salary for the months to come not entered yet) and the bonuses of the
// year with an amount (a bonus to come without one counts nothing). A month gone without a salary counts nothing
// and is listed in noSalary ('YYYY-MM'). Spending: the measured bill of each day so far; a day without energy data
// (counted in noData) and every day to come at its fixed parts plus the average electricity of the last 30 measured
// days (elecOf, see avgElec; without it, the days to come at the average bill and the days gone unmeasured at the
// standing charge alone). Null without any salary known.
export function yearForecast(todayMs, billOf, contract, salMap, income, elecOf = null) {
  if (!salMap.size) return null
  const t0 = new Date(todayMs), y = t0.getFullYear()
  const start = new Date(y, 0, 1).getTime(), end = new Date(y, 11, 31).getTime()
  const today = new Date(y, t0.getMonth(), t0.getDate()).getTime()
  const lastSalary = [...salMap.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).at(-1)?.[1] ?? null
  const estElec = elecOf ? avgElec(todayMs, elecOf) : null
  // without elecOf (v1.67.0): the average measured bill of the last 30 days for the days to come
  let n = 0, sum = 0
  for (let i = 1; i <= 30; i++) { const d = new Date(today); d.setDate(d.getDate() - i); const b = billOf(keyOfDay(d.getTime())); if (b != null) { sum += b; n++ } }
  const avgBill = n ? sum / n : null
  let salary = 0, spent = 0, noData = 0
  const noSalary = new Set(), noGas = new Set()   // v1.69.0: the months gone whose gas bill is not entered
  for (let d = new Date(start); d.getTime() <= end; d.setDate(d.getDate() + 1)) {
    const t = d.getTime(), future = t > today, key = keyOfDay(t)
    let s = salaryOfDay(t, salMap)
    if (s == null && future && lastSalary != null) s = lastSalary / new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
    if (s == null) noSalary.add(key.slice(0, 7)); else salary += s
    const bill = future ? null : billOf(key)
    const billed = elecOn(contract, t) && elecBill(contract, t) != null
    if (!future && bill == null && !billed && t !== today) noData++
    if (!future && variableEstimated(t, contract) && new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() <= today) noGas.add(key.slice(0, 7))
    // v1.70.0: today counts at least its estimate (its bill so far grows all day; without this the year would dip
    // every morning and climb back by midnight)
    if (t === today) spent += Math.max(spentOfDay(t, bill, contract, estElec), estElec == null && avgBill != null ? spentOfDay(t, avgBill, contract) : spentOfDay(t, null, contract, estElec))
    else spent += future && estElec == null ? spentOfDay(t, avgBill, contract) : spentOfDay(t, bill, contract, estElec)
  }
  let bonuses = 0
  const bon = income?.bonuses
  if (bon?.enabled) for (const b of bon.items || []) {
    const dt = bonusDate(y, b), a = bon.amounts?.[bonusKey(y, b.id)]
    if (dt != null && a > 0) bonuses += a
  }
  return { year: y, from: start, income: salary + bonuses, salary, bonuses, spent, saved: salary + bonuses - spent,
    noSalary: [...noSalary], noGas: [...noGas], noData, estElec }
}

// The year calendar's margins (v1.69.0). days: savingsOverDays(...).days; dayInfo(key) -> { coverage } or null.
// months: 'YYYY-MM' -> { saved, days, complete (every day of the month in the range), partial (a day without a
// salary, without energy data, partial, or with its gas estimated) }, the months in order.
// weekdays: Monday first, the average saved over the complete measured days with a salary (the only days whose
// differences mean something: the salary and the fixed parts are the same every day of a month), and their count.
export function savingsMargins(days, dayInfo) {
  const months = new Map(), wd = Array.from({ length: 7 }, () => ({ sum: 0, n: 0 }))
  for (const [key, d] of days) {
    const mk = key.slice(0, 7), info = dayInfo(key), [y, m, dd] = key.split('-').map(Number)
    const o = months.get(mk) || { key: mk, saved: 0, days: 0, complete: false, partial: false }
    // v1.70.0: a day without energy data but with its month's electricity bill entered is complete
    const clean = d.salary != null && !d.estimated && (info ? info.coverage >= 0.8 : true) && !d.gasEstimated
    if (d.saved != null) o.saved += d.saved
    o.days++; if (!clean) o.partial = true
    o.complete = o.days === new Date(y, m, 0).getDate()
    months.set(mk, o)
    if (clean) { const w = (new Date(y, m - 1, dd).getDay() + 6) % 7; wd[w].sum += d.saved; wd[w].n++ }
  }
  return { months: [...months.values()], weekdays: wd.map(x => ({ avg: x.n ? x.sum / x.n : null, n: x.n })) }
}

// ── The year calendar's filter (v1.72.0): one category's spending day by day, to see how what varies varies.
// cat: 'electricity' (measured days: their electricity; days without data: their month's entered bill / days, else
// the estimate, partial), 'gas' or 'phone' (their month's bill / days; a month gone whose bill is missing is
// partial). Map key -> { v (¥, null when the category is off or not started), partial }.
export function categoryDays(cat, fromMs, toMs, { elecOf, coverageOf, contract, estElec = null }) {
  const out = new Map(), el = contract?.utilities?.electricity, u = contract?.utilities?.[cat]
  for (let d = new Date(fromMs); d.getTime() <= toMs; d.setDate(d.getDate() + 1)) {
    const t = d.getTime(), key = keyOfDay(t), nd = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
    const monthGone = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() <= toMs
    let v = null, partial = false
    if (cat === 'electricity') {
      if (elecOn(contract, t)) {
        const e = elecOf(key), b = elecBill(contract, t)
        if (e != null) { v = e; const c = coverageOf(key); partial = c != null && c < 0.8 }
        else if (b != null) v = b / nd
        else { v = estElec ?? standingOfDay(el, t); partial = true }
      }
    } else if (u?.enabled && (!u.startDate || key >= u.startDate)) {
      v = (cat === 'gas' ? gasOfDay : phoneOfDay)(t, contract)
      partial = monthGone && variableEstimated(t, { utilities: { [cat]: u } })
    }
    out.set(key, { v, partial })
  }
  return out
}

// A day series (Map key -> { v, partial }) by month, in order: { key 'YYYY-MM', v (sum), days, complete (every day
// of the month in the series), partial (a day partial or without a value) }
export function monthTotals(series) {
  const months = new Map()
  for (const [key, x] of series) {
    const mk = key.slice(0, 7), [y, m] = mk.split('-').map(Number), o = months.get(mk) || { key: mk, v: 0, days: 0, complete: false, partial: false }
    if (x.v != null) o.v += x.v; else o.partial = true
    if (x.partial) o.partial = true
    o.days++; o.complete = o.days === new Date(y, m, 0).getDate()
    months.set(mk, o)
  }
  return [...months.values()]
}

import { tr, monthYear } from '../i18n/tr.js'
// Income (v1.60.0): the salary and the bonuses, entered by hand as they are received. Pure functions, unit-tested
// with node (tests/income.test.mjs). Stored on the Pi with the contracts (contracts.json "income").
//
// Salary: paid every month on a set day of the month, or on the month's last business day. Bonuses: a list of
// yearly ones, each in a month and on a day (or the month's last day when no day is set). A pay day falling on
// a weekend or a Japanese national holiday moves to the business day before, as Japanese payrolls do.
// Amounts: salary by month ('YYYY-MM'), bonuses by year and bonus id ('YYYY:id'). A pay day that has come with no
// amount is "due": the dashboard asks for it and the contract editor shows it.
import { isJapaneseHoliday } from './jpHolidays.js'

const pad2 = n => String(n).padStart(2, '0')
export const monthKey = (y, m) => `${y}-${pad2(m + 1)}`           // m: 0..11
export const bonusKey = (y, id) => `${y}:${id}`
const ymdMs = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : null }

export function isBusinessDay(ms) {
  const d = new Date(ms), w = d.getDay()
  return w !== 0 && w !== 6 && !isJapaneseHoliday(d)
}
// The business day on or before
export function businessOnOrBefore(ms) {
  const d = new Date(ms)
  while (!isBusinessDay(d.getTime())) d.setDate(d.getDate() - 1)
  return d.getTime()
}

// The salary's pay day in month m (0..11) of year y, or null when the rule is incomplete
export function salaryDate(y, m, payDay) {
  const last = new Date(y, m + 1, 0).getDate()
  if (payDay?.mode === 'last') return businessOnOrBefore(new Date(y, m, last).getTime())
  const day = Math.round(payDay?.day || 0)
  if (!(day >= 1 && day <= 31)) return null
  return businessOnOrBefore(new Date(y, m, Math.min(day, last)).getTime())
}

// A bonus's pay day in year y ({ month 1..12, day 1..31 or null })
export function bonusDate(y, b) {
  const m = Math.round(b?.month || 0) - 1
  if (!(m >= 0 && m <= 11)) return null
  const last = new Date(y, m + 1, 0).getDate()
  const day = b.day >= 1 ? Math.min(Math.round(b.day), last) : last
  return businessOnOrBefore(new Date(y, m, day).getTime())
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// v1.80.0: translated, the month in the language's format ('Bonus Jun 2026', '2026年6月の賞与')
const bonusLabel = (b, y) => tr('{what} {month}', { what: tr('Bonus'), month: monthYear(new Date(y, (b.month || 1) - 1, 1)) })   // v1.61.0: no name to type

// Salary: fixed (v1.62.0) = the same amount every pay day, entered once (fixedAmount); else entered month by month.
// Every pay day from the start dates up to today (at most `months` back), newest first:
// { kind: 'salary'|'bonus', key, date, label, amount (null when not entered) }
// upcoming (v1.61.0): also the next pay day of each, flagged upcoming, so an amount can be entered before it
// comes (not due, not highlighted)
export function payments(income, todayMs, months = 24, { upcoming = false } = {}) {
  const out = [], today = new Date(todayMs), oldest = new Date(today.getFullYear(), today.getMonth() - months + 1, 1).getTime()
  const sal = income?.salary
  // v1.62.0: a fixed salary (fixed + fixedAmount) is that amount every pay day, entered once
  const salAmount = key => sal.fixed ? (sal.fixedAmount > 0 ? sal.fixedAmount : null) : sal.amounts?.[key] ?? null
  if (sal?.enabled) {
    const from = Math.max(oldest, ymdMs(sal.startDate) ?? oldest)
    for (let i = 0; i < months; i++) {
      const y = today.getFullYear(), m = today.getMonth() - i, first = new Date(y, m, 1)
      const date = salaryDate(first.getFullYear(), first.getMonth(), sal.payDay)
      if (date == null || date > todayMs || date < from) continue
      const key = monthKey(first.getFullYear(), first.getMonth())
      out.push({ kind: 'salary', key, date, fixed: !!sal.fixed, label: tr('{what} {month}', { what: tr('Salary'), month: monthYear(first) }), amount: salAmount(key) })
    }
    if (upcoming) for (let i = 0; i <= 1; i++) {   // this month's pay day if still ahead, else next month's
      const first = new Date(today.getFullYear(), today.getMonth() + i, 1)
      const date = salaryDate(first.getFullYear(), first.getMonth(), sal.payDay)
      if (date == null || date <= todayMs || date < (ymdMs(sal.startDate) ?? 0)) continue
      const key = monthKey(first.getFullYear(), first.getMonth())
      out.push({ kind: 'salary', key, date, upcoming: true, fixed: !!sal.fixed, label: tr('{what} {month}', { what: tr('Salary'), month: monthYear(first) }), amount: salAmount(key) })
      break
    }
  }
  const bon = income?.bonuses
  if (bon?.enabled) {
    const from = Math.max(oldest, ymdMs(bon.startDate) ?? oldest)
    for (let y = today.getFullYear(); y >= new Date(oldest).getFullYear(); y--) {
      for (const b of bon.items || []) {
        const date = bonusDate(y, b)
        if (date == null || date > todayMs || date < from) continue
        const key = bonusKey(y, b.id)
        out.push({ kind: 'bonus', key, date, label: bonusLabel(b, y), amount: bon.amounts?.[key] ?? null })
      }
    }
    if (upcoming) for (const b of bon.items || []) {   // each bonus's next pay day
      for (const y of [today.getFullYear(), today.getFullYear() + 1]) {
        const date = bonusDate(y, b)
        if (date == null || date <= todayMs || date < (ymdMs(bon.startDate) ?? 0)) continue
        out.push({ kind: 'bonus', key: bonusKey(y, b.id), date, upcoming: true, label: bonusLabel(b, y), amount: bon.amounts?.[bonusKey(y, b.id)] ?? null })
        break
      }
    }
  }
  return out.sort((a, b) => b.date - a.date)
}

// The pay days with no amount yet, newest first
export const duePayments = (income, todayMs) => payments(income, todayMs).filter(p => p.amount == null && !p.upcoming)

// Income with one amount set (or removed with amount null): a new object, the input untouched
export function withAmount(income, p, amount) {
  const part = p.kind === 'salary' ? 'salary' : 'bonuses'
  const amounts = { ...(income?.[part]?.amounts || {}) }
  if (amount == null) delete amounts[p.key]; else amounts[p.key] = amount
  return { ...income, [part]: { ...(income?.[part] || {}), amounts } }
}

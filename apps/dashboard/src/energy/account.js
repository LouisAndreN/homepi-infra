// The bank account today (v1.99.0): the balance typed in the contract is a starting point, not a live figure. From
// the day after its date: plus every salary and bonus paid since with an amount, less each day's spending
// (energy/savings.js spentOfDay: the energy measured, the bills, the rent, the subscriptions). Pure function,
// unit-tested with node (tests/account.test.mjs).
//
// An estimate: a bill counts day by day, not on the day it is debited, and only what is in the contract is known
// (no shopping, no cash). Typing a new balance starts again from it.
import { payments } from './income.js'
import { spentOfDay } from './savings.js'

const pad2 = n => String(n).padStart(2, '0')
export const ymdOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` }   // the local day, not UTC
const msOf = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : null }

// -> null without a balance; else { start, asOf (ms or null), received, spent, now, days, paid: [...], missing: [...] }
// Without a date, or with one to come, nothing is computed: now = the balance typed.
// billOf(key) -> the day's measured bill or null; estElec: a day's electricity when it was not measured
export function accountNow(income, contract, todayMs, billOf = () => null, estElec = null) {
  const start = income?.account?.balance
  if (start == null) return null
  const from = msOf(income.account.asOf), t = new Date(todayMs), today = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()
  const out = { start, asOf: from, received: 0, spent: 0, now: start, days: 0, paid: [], missing: [] }
  if (from == null || from > today) return out
  const f = new Date(from), months = Math.min(120, (t.getFullYear() - f.getFullYear()) * 12 + t.getMonth() - f.getMonth() + 1)
  // paid on the balance's own date: already in it
  for (const p of payments(income, todayMs, months)) if (p.date > from) {
    if (p.amount == null) out.missing.push(p); else { out.paid.push(p); out.received += p.amount }
  }
  for (const d = new Date(f.getFullYear(), f.getMonth(), f.getDate() + 1); d.getTime() <= today; d.setDate(d.getDate() + 1)) {
    out.spent += spentOfDay(d.getTime(), billOf(ymdOf(d.getTime())), contract, estElec); out.days++
  }
  out.now = start + out.received - out.spent
  return out
}

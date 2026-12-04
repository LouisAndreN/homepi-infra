import { tr, monthYear, monthShort } from '../i18n/tr.js'   // v1.80.0: translated labels
// How each category is paid (v1.69.0), and the bills entered by hand. Pure functions, unit-tested with node
// (tests/bills.test.mjs). Stored on the Pi with the contracts (apps/api/contracts.py Payment).
//
// Every category (electricity, water, internet, rent, gas, each subscription) carries
//   payment: { method: 'auto' | 'paper', account: '<bank or card, a name only>', bills: { 'YYYY-MM': ¥ } }
// auto: debited from an account (named, never its number); the dashboard keeps computing the amount.
// paper: a paper bill paid at a konbini: its amount is entered month by month and, once entered, it replaces
// what the dashboard computed for that month (the bill is the truth). Water's bills are keyed by the first month
// of their billing period. Gas (v1.69.0) is not measured here: its amount is entered every month whatever the
// method; before the bill comes, a month is estimated (v1.73.0: the latest bill before it, else the base fee).
const pad2 = n => String(n).padStart(2, '0')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthKeyOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}` }
const ymd = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : null }
const daysIn = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() }

export const isPaper = u => u?.payment?.method === 'paper'
// The entered bill of a month (or of a water period, by its first month), or null
export const billOf = (u, key) => { const v = u?.payment?.bills?.[key]; return v != null && Number.isFinite(v) ? v : null }
// The bill that replaces the computed amount: only for a paper category
export const paperBill = (u, key) => isPaper(u) ? billOf(u, key) : null
// v1.70.0: the electricity's bill of a month, whatever the method: a month entered by hand (the months before the
// measurements, or any bill) replaces what is computed
export const elecBill = (contract, ms) => billOf(contract?.utilities?.electricity, monthKeyOf(ms))

// ── Gas and (v1.71.0) phone, the variable monthly bills: { enabled, provider, plan, startDate, baseFeePerMonth,
// payment } in contract.utilities.gas / .phone ──
const started = (u, ms) => !u?.startDate || ms >= (ymd(u.startDate) ?? -Infinity)
export const VARIABLE = ['gas', 'phone']
// The bill of a month of a variable category: { amount, estimated } (amount null when off or before its start)
export function variableOfMonth(cat, monthMs, contract) {
  const g = contract?.utilities?.[cat], d = new Date(monthMs), first = new Date(d.getFullYear(), d.getMonth(), 1).getTime()
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getTime()
  if (!g?.enabled || !started(g, last)) return { amount: null, estimated: false }
  const key = monthKeyOf(first), b = billOf(g, key)
  if (b != null) return { amount: b, estimated: false }
  // estimate (v1.73.0): the latest bill entered before this month (last month's when entered), else the base fee
  const prev = Object.entries(g.payment?.bills || {}).filter(([k, v]) => k < key && Number.isFinite(v)).sort((a, b) => a[0] < b[0] ? 1 : -1)[0]
  const amount = prev ? prev[1] : g.baseFeePerMonth > 0 ? g.baseFeePerMonth : null
  return { amount, estimated: amount != null }
}
// A day: its month's amount / days of the month (0 when off or before its start)
export function variableOfDay(cat, dayMs, contract) {
  const g = contract?.utilities?.[cat]
  if (!g?.enabled || !started(g, dayMs)) return 0
  return (variableOfMonth(cat, dayMs, contract).amount || 0) / daysIn(dayMs)
}
export const gasOfMonth = (ms, contract) => variableOfMonth('gas', ms, contract)
export const gasOfDay = (ms, contract) => variableOfDay('gas', ms, contract)
export const phoneOfMonth = (ms, contract) => variableOfMonth('phone', ms, contract)
export const phoneOfDay = (ms, contract) => variableOfDay('phone', ms, contract)
// A month whose variable bill (gas or phone) is not entered: its estimate counts
export const variableEstimated = (ms, contract) => VARIABLE.some(c => contract?.utilities?.[c]?.enabled && variableOfMonth(c, ms, contract).estimated)

// ── The bill rows of one category: every month that has ended (water: every billing period) since its start, at
// most `months` back, newest first: { cat, id (subscription id or null), key, label, end (ms), amount (null: missing) }
// v1.71.0: months = how far back without a start date; with one, every month back to it (at most 10 years)
export function billRows(contract, cat, x, todayMs, months = 12, { waterPeriodOf, id = null, name, toStart = false } = {}) {
  const out = [], t = new Date(todayMs), start = ymd(x?.startDate)
  if (toStart && start != null) months = Math.min(120, (t.getFullYear() - new Date(start).getFullYear()) * 12 + t.getMonth() - new Date(start).getMonth() + 1)
  if (cat === 'water') {
    if (!waterPeriodOf) return out
    const oldest = new Date(t.getFullYear(), t.getMonth() - months, 1).getTime()
    let p = waterPeriodOf(todayMs, contract)
    for (let n = 0; p && n < 24; n++) {
      const prev = waterPeriodOf(p.start - 864e5, contract)
      if (!prev || prev.end <= oldest || (start != null && prev.end <= start)) break
      const key = monthKeyOf(prev.start), lastMonth = new Date(prev.end - 864e5)
      out.push({ cat, id, key, end: prev.end, amount: billOf(x, key),
        label: tr('{what} {month}', { what: tr('Water'), month: `${monthShort(prev.start)}–${monthYear(lastMonth)}` }) })
      p = prev
    }
    return out
  }
  for (let i = 1; i <= months; i++) {
    const first = new Date(t.getFullYear(), t.getMonth() - i, 1), end = new Date(t.getFullYear(), t.getMonth() - i + 1, 1).getTime()
    if (start != null && end <= start) break
    const key = monthKeyOf(first.getTime())
    out.push({ cat, id, key, end, amount: billOf(x, key), label: tr('{what} {month}', { what: tr(name), month: monthYear(first) }) })
  }
  return out
}

// The categories whose bills are entered: gas always (when on), the others when paid on paper
export function billedCategories(contract) {
  const u = contract?.utilities || {}, out = []
  if (u.gas?.enabled) out.push({ cat: 'gas', x: u.gas, name: 'Gas' })
  if (u.phone?.enabled) out.push({ cat: 'phone', x: u.phone, name: 'Phone' })
  if (u.electricity && u.electricity.enabled !== false && isPaper(u.electricity)) out.push({ cat: 'electricity', x: u.electricity, name: 'Electricity' })
  if (u.water?.enabled && isPaper(u.water)) out.push({ cat: 'water', x: u.water, name: 'Water' })
  if (u.internet?.enabled && isPaper(u.internet)) out.push({ cat: 'internet', x: u.internet, name: 'Internet' })
  if (u.rent?.enabled && isPaper(u.rent)) out.push({ cat: 'rent', x: u.rent, name: 'Rent' })
  for (const s of contract?.subscriptions || []) if (isPaper(s)) out.push({ cat: 'sub', x: s, id: s.id, name: s.name || 'Subscription' })
  return out
}

// The bills to enter (missing), newest first
export function dueBills(contract, todayMs, months = 12, opts = {}) {
  return billedCategories(contract).flatMap(c => billRows(contract, c.cat, c.x, todayMs, months, { ...opts, id: c.id ?? null, name: c.name }))
    .filter(r => r.amount == null).sort((a, b) => b.end - a.end)
}

// The contract with one bill set (amount null removes it): a new object, the input untouched
export function withBill(contract, bill, amount) {
  const set = x => { const pay = { method: 'auto', account: '', ...(x?.payment || {}) }, bills = { ...(pay.bills || {}) }
    if (amount == null) delete bills[bill.key]; else bills[bill.key] = amount
    return { ...x, payment: { ...pay, bills } } }
  if (bill.cat === 'sub') return { ...contract, subscriptions: (contract.subscriptions || []).map(s => s.id === bill.id ? set(s) : s) }
  return { ...contract, utilities: { ...contract.utilities, [bill.cat]: set(contract.utilities?.[bill.cat]) } }
}

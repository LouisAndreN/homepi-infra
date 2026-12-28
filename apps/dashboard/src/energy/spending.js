// What was spent, from the imported items (v1.103.0). Pure functions, unit-tested (tests/statements.test.mjs).
// One purchase can be in two files: paid with PayPay charged to the card, or by the card debited from the account. It
// counts once, where the shop's name is; the other line counts only when the file that has the detail is missing.
const DAY = 86400000
const ms = s => Date.parse(`${s}T00:00:00Z`)

export function counted(items) {
  const pay = items.filter(x => x.source === 'paypay'), cards = items.filter(x => x.source === 'smbc_card')
  const range = a => a.length ? [Math.min(...a.map(x => ms(x.date))), Math.max(...a.map(x => ms(x.date)))] : null
  const pr = range(pay), cr = range(cards)
  // PayPay payments by amount, each matched once
  const free = new Map(); for (const x of pay) if (x.kind === 'purchase') free.set(x.amount, [...(free.get(x.amount) || []), ms(x.date)])
  const matched = x => { const l = free.get(x.amount), t = ms(x.date), i = l ? l.findIndex(d => Math.abs(d - t) <= 3 * DAY) : -1; if (i < 0) return false; l.splice(i, 1); return true }
  return items.filter(x => {
    const t = ms(x.date)
    if (x.kind === 'transfer' || x.kind === 'income') return false
    if (x.kind === 'card') return !(cr && cr[0] <= t && cr[1] >= t - 75 * DAY)      // debited up to two months after the purchases
    if (x.kind === 'paypay') return !(pr && pr[0] <= t + 31 * DAY && pr[1] >= t - 31 * DAY)
    if (x.source === 'smbc_card' && /PAYPAY|ペイペイ/i.test(x.shop)) return !matched(x)
    return true
  })
}

// -> [{ month 'YYYY-MM', total, items (newest first), shops: [{ shop, total, n }] (largest first) }], newest month first
export function byMonth(items) {
  const m = new Map()
  for (const x of counted(items)) { const k = x.date.slice(0, 7); if (!m.has(k)) m.set(k, []); m.get(k).push(x) }
  return [...m].sort((a, b) => b[0].localeCompare(a[0])).map(([month, list]) => {
    const s = new Map(); for (const x of list) { const e = s.get(x.shop) || { shop: x.shop, total: 0, n: 0 }; e.total += x.amount; e.n++; s.set(x.shop, e) }
    return { month, total: list.reduce((a, x) => a + x.amount, 0), items: [...list].sort((a, b) => b.date.localeCompare(a.date)), shops: [...s.values()].sort((a, b) => b.total - a.total) }
  })
}

// The account starts again from the bank's own balance when it is as recent as the one typed (energy/account.js)
export function withBankBalance(income, balance) {
  if (!balance) return income
  const typed = income?.account
  if (typed?.balance != null && typed.asOf && typed.asOf > balance.date) return income
  return { ...(income || {}), account: { ...(typed || {}), balance: balance.amount, asOf: balance.date, fromBank: true } }
}

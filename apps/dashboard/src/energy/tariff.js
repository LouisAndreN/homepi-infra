// Contract cost (Japanese 従量電灯 + water). Pure functions, unit-tested with node (tests/tariff.test.mjs).
//
// Electricity: tiers are MONTHLY kWh bands, plus a standing charge per day (基本料金 / 最低料金) and an optional
// per-kWh adjustment (燃料費調整額 + 再エネ賦課金, changes every month, may be negative).
// Water (v1.53.0): not measured here (no water meter), so it is the bill: an amount every N months, the bills
// falling on the day of one known billing date. The amount is spread over the days of its billing period, so a
// day costs amount / days of that period (the bill paid in a lump on its day would tell nothing about the day).
// Start dates (v1.53.0): a utility costs nothing before its startDate; electricity before it is not priced (null).
const isNum = v => v != null && Number.isFinite(v)
const DAY = 864e5

// 'YYYY-MM-DD' -> local midnight ms (null when empty or invalid)
export function msOfYmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '')
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : null
}
const midnight = ms => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime() }
const started = (u, dayMs) => !isNum(dayMs) || !u?.startDate || midnight(dayMs) >= (msOfYmd(u.startDate) ?? -Infinity)

// Electricity is priced on this day (enabled and started)
export function elecOn(contract, dayMs) {
  const el = contract?.utilities?.electricity
  return !!el?.enabled && started(el, dayMs)
}

// Cost of the energy between fromKwh and toKwh of the month (the marginal rate depends on where the month stands)
export function energyCost(fromKwh, toKwh, contract) {
  const el = contract?.utilities?.electricity
  if (!el?.enabled || !(toKwh > fromKwh)) return 0
  let c = 0
  for (const t of el.tiers || []) {
    const lo = Math.max(fromKwh, t.from || 0), hi = Math.min(toKwh, t.to ?? Infinity)
    if (hi > lo) c += (hi - lo) * t.ratePerKwh
  }
  return c + (toKwh - fromKwh) * (el.adjustPerKwh || 0)
}

// ── Water ──
// Billing date k (k may be negative) from the reference billing date, every `months` months, its day kept
// (clamped to the month's length: a bill on the 31st falls on the 30th in a 30-day month)
function billDate(ref, months, k) {
  const r = new Date(ref), y = r.getFullYear(), m = r.getMonth() + k * months
  const last = new Date(y, m + 1, 0).getDate()
  return new Date(y, m, Math.min(r.getDate(), last)).getTime()
}

// The billing period [start, end) holding the day, or null when water is not set
export function waterPeriodOf(dayMs, contract) {
  const w = contract?.utilities?.water, ref = msOfYmd(w?.billDate), n = Math.round(w?.everyMonths || 0)
  if (!w?.enabled || !isNum(ref) || !(n >= 1) || !isNum(dayMs)) return null
  const t = midnight(dayMs)
  let k = Math.floor(((new Date(t).getFullYear() - new Date(ref).getFullYear()) * 12 + new Date(t).getMonth() - new Date(ref).getMonth()) / n)
  while (billDate(ref, n, k) > t) k--
  while (billDate(ref, n, k + 1) <= t) k++
  return { start: billDate(ref, n, k), end: billDate(ref, n, k + 1) }
}

// Water of one day (¥): the bill spread over its period; 0 when water is off, unset or before its start
export function waterOfDay(dayMs, contract) {
  const w = contract?.utilities?.water
  if (!w?.enabled || !(w.amount > 0) || !started(w, dayMs)) return 0
  const p = waterPeriodOf(dayMs, contract)
  return p ? w.amount / Math.round((p.end - p.start) / DAY) : 0
}

// Water from the day of startMs for `days` days
export function waterOfDays(startMs, days, contract) {
  let s = 0
  for (let i = 0; i < days; i++) { const d = new Date(startMs); d.setDate(d.getDate() + i); s += waterOfDay(d.getTime(), contract) }
  return s
}

// ── Internet (v1.60.0): a fixed amount per month from its start date, a day costing that amount / days of its
// month
export function internetOfDay(dayMs, contract) {
  const n = contract?.utilities?.internet
  if (!n?.enabled || !(n.amountPerMonth > 0) || !isNum(dayMs) || !started(n, dayMs)) return 0
  const d = new Date(dayMs)
  return n.amountPerMonth / new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
}
// ── Rent and subscriptions (v1.64.0): fixed amounts per month, like the internet. Counted in the month (its bars,
// its total, what is left of the salary), not in the day: some five times a day's electricity, they would flatten it.
const perDayOfMonth = (amount, dayMs) => { const d = new Date(dayMs); return amount / new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() }
export function rentOfDay(dayMs, contract) {
  const r = contract?.utilities?.rent
  if (!r?.enabled || !(r.amountPerMonth > 0) || !isNum(dayMs) || !started(r, dayMs)) return 0
  return perDayOfMonth(r.amountPerMonth, dayMs)
}
export function subscriptionsOfDay(dayMs, contract) {
  return (contract?.subscriptions || []).filter(x => x.amountPerMonth > 0 && isNum(dayMs) && started(x, dayMs))
    .map(x => ({ id: x.id, name: x.name, amount: perDayOfMonth(x.amountPerMonth, dayMs) }))
}
// The month's rent and subscriptions from monthStartMs over `days` days: { rent, subs: [{ id, name, amount }], subsTotal, total }
export function monthExtras(monthStartMs, days, contract) {
  let rent = 0; const subs = new Map()
  for (let i = 0; i < days; i++) {
    const d = new Date(monthStartMs); d.setDate(d.getDate() + i); const t = d.getTime()
    rent += rentOfDay(t, contract)
    for (const x of subscriptionsOfDay(t, contract)) { const o = subs.get(x.id) || { id: x.id, name: x.name, amount: 0 }; o.amount += x.amount; subs.set(x.id, o) }
  }
  const list = [...subs.values()], subsTotal = list.reduce((a, x) => a + x.amount, 0)
  return { rent, subs: list, subsTotal, total: rent + subsTotal }
}

// The fixed parts of a day (¥): water + internet, each 0 when off
export const fixedOfDay = (dayMs, contract) => ({ water: waterOfDay(dayMs, contract), internet: internetOfDay(dayMs, contract) })

// One day: its energy priced on top of what the month already used, one day of standing charge, and (with
// dayMs) that day's water and internet. Null when electricity is off or, with dayMs, before its start.
export function dayCost(kwh, monthBefore, contract, dayMs) {
  const el = contract?.utilities?.electricity
  if (!el?.enabled || !isNum(kwh) || !isNum(monthBefore) || !started(el, dayMs)) return null
  return energyCost(monthBefore, monthBefore + kwh, contract) + (el.standingChargePerDay || 0) + (isNum(dayMs) ? waterOfDay(dayMs, contract) + internetOfDay(dayMs, contract) : 0)
}

// A month (or the part of it so far): energy from 0 to kwh, the standing charge of `days` days and, with the
// month's first day (monthStartMs), the water of those days; days before the electricity start have no
// standing charge.
export function monthCost(kwh, days, contract, monthStartMs) {
  const el = contract?.utilities?.electricity
  if (!el?.enabled || !isNum(kwh)) return null
  let elecDays = days
  if (isNum(monthStartMs)) {
    elecDays = 0
    for (let i = 0; i < days; i++) { const d = new Date(monthStartMs); d.setDate(d.getDate() + i); if (started(el, d.getTime())) elecDays++ }
  }
  const energy = elecDays ? energyCost(0, kwh, contract) : 0, standing = (el.standingChargePerDay || 0) * elecDays
  const water = isNum(monthStartMs) ? waterOfDays(monthStartMs, days, contract) : 0
  let internet = 0
  if (isNum(monthStartMs)) for (let i = 0; i < days; i++) { const d = new Date(monthStartMs); d.setDate(d.getDate() + i); internet += internetOfDay(d.getTime(), contract) }
  return { energy, standing, water, internet, elec: energy + standing, total: energy + standing + water + internet }
}

// Cost of every day of a list ({key 'YYYY-MM-DD', t, kwh}), each priced on top of the earlier days of its month
// in the list (a missing day counts as 0 there). Map key -> { elec, water, total }, or total null when not priced.
export function dailyCosts(days, contract) {
  const out = new Map(), month = new Map()
  for (const d of [...days].sort((a, b) => a.t - b.t)) {
    const mk = d.key.slice(0, 7), before = month.get(mk) || 0
    const water = waterOfDay(d.t, contract), internet = internetOfDay(d.t, contract), all = dayCost(d.kwh, before, contract, d.t)
    out.set(d.key, isNum(all) ? { elec: all - water - internet, water, internet, total: all } : { elec: null, water, internet, total: null })
    month.set(mk, before + (d.kwh || 0))
  }
  return out
}

// The day's bill accumulated up to minute m (0..1440) with kwh used by then (v1.54.0, the day chart in ¥): the
// energy priced on top of the month so far, the standing charge and the day's water and internet (v1.60.0) spread
// evenly over the day. At 1440 it equals dayCost(kwh, monthBefore, contract, dayMs). Null when electricity is not priced.
export function cumulativeYen(m, kwh, monthBefore, contract, dayMs) {
  const el = contract?.utilities?.electricity
  if (!el?.enabled || !isNum(kwh) || !isNum(monthBefore) || !started(el, dayMs)) return null
  const f = Math.max(0, Math.min(1, m / 1440))
  const elec = energyCost(monthBefore, monthBefore + kwh, contract) + (el.standingChargePerDay || 0) * f
  const water = waterOfDay(dayMs, contract) * f, internet = internetOfDay(dayMs, contract) * f
  return { elec, water, internet, total: elec + water + internet }
}

export function tierAt(kwh, contract) {
  const tiers = contract?.utilities?.electricity?.tiers || []
  return tiers.find(t => kwh >= (t.from || 0) && kwh < (t.to ?? Infinity)) || tiers.at(-1) || null
}

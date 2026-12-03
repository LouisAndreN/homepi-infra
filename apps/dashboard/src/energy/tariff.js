// Contract cost (Japanese 従量電灯 + water). Pure functions, unit-tested with node (tests/tariff.test.mjs).
//
// Electricity: tiers are MONTHLY kWh bands, plus a standing charge per day (基本料金 / 最低料金) and an optional
// per-kWh adjustment (燃料費調整額 + 再エネ賦課金, changes every month, may be negative).
// Water (v1.53.0): not measured here (no water meter), so it is the bill: an amount every N months, the bills
// falling on the day of one known billing date. The amount is spread over the days of its billing period, so a
// day costs amount / days of that period (the bill paid in a lump on its day would tell nothing about the day).
// Start dates (v1.53.0): a utility costs nothing before its startDate; electricity before it is not priced (null).
// v1.69.0: a category paid on paper (energy/bills.js) uses its entered bill for the month instead of the computed
// amount: water (by billing period), internet, rent, each subscription, and the electricity (spread over the
// month's days in proportion to their kWh). Gas: a monthly amount, counted in the month like the rent.
import { paperBill, monthKeyOf, gasOfDay, gasOfMonth, phoneOfDay, phoneOfMonth, elecBill } from './bills.js'
export { gasOfDay, gasOfMonth, phoneOfDay, phoneOfMonth }
const isNum = v => v != null && Number.isFinite(v)
const DAY = 864e5

// 'YYYY-MM-DD' -> local midnight ms (null when empty or invalid)
export function msOfYmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '')
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : null
}
const midnight = ms => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime() }
const started = (u, dayMs) => !isNum(dayMs) || !u?.startDate || midnight(dayMs) >= (msOfYmd(u.startDate) ?? -Infinity)

// v1.71.0: the electricity's base fee is monthly (基本料金, baseFeePerMonth), a day carrying base / days of its
// month; a contract from before keeps its standing charge per day until a base fee is entered. No per-kWh
// adjustment any more (removed from the contract by the user's choice: the bill's 燃料費調整額 and 再エネ賦課金 are then
// not in the computed amounts).
export function standingOfDay(el, dayMs) {
  if (el?.baseFeePerMonth != null && el.baseFeePerMonth >= 0) {
    if (!isNum(dayMs)) return el.baseFeePerMonth / 30
    const d = new Date(dayMs); return el.baseFeePerMonth / new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  }
  return el?.standingChargePerDay || 0
}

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
  return c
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
  if (!w?.enabled || !(w.amount > 0 || w.payment?.method === 'paper') || !started(w, dayMs)) return 0
  const p = waterPeriodOf(dayMs, contract)
  if (!p) return 0
  const b = paperBill(w, monthKeyOf(p.start))
  return (b ?? w.amount) / Math.round((p.end - p.start) / DAY)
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
  if (!n?.enabled || !isNum(dayMs) || !started(n, dayMs)) return 0
  const d = new Date(dayMs), a = paperBill(n, monthKeyOf(dayMs)) ?? n.amountPerMonth
  return a > 0 ? a / new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() : 0
}
// ── Rent and subscriptions (v1.64.0): fixed amounts per month, like the internet. Counted in the month (its bars,
// its total, what is left of the salary), not in the day: some five times a day's electricity, they would flatten it.
const perDayOfMonth = (amount, dayMs) => { const d = new Date(dayMs); return amount / new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() }
export function rentOfDay(dayMs, contract) {
  const r = contract?.utilities?.rent
  if (!r?.enabled || !isNum(dayMs) || !started(r, dayMs)) return 0
  const a = paperBill(r, monthKeyOf(dayMs)) ?? r.amountPerMonth
  return a > 0 ? perDayOfMonth(a, dayMs) : 0
}
export function subscriptionsOfDay(dayMs, contract) {
  if (!isNum(dayMs)) return []
  return (contract?.subscriptions || []).map(x => ({ x, a: paperBill(x, monthKeyOf(dayMs)) ?? x.amountPerMonth }))
    .filter(({ x, a }) => a > 0 && started(x, dayMs))
    .map(({ x, a }) => ({ id: x.id, name: x.name, amount: perDayOfMonth(a, dayMs) }))
}
// The month's rent, subscriptions and (v1.69.0) gas from monthStartMs over `days` days:
// { rent, gas, gasEstimated, subs: [{ id, name, amount }], subsTotal, total }
export function monthExtras(monthStartMs, days, contract) {
  let rent = 0, gas = 0, phone = 0; const subs = new Map()
  for (let i = 0; i < days; i++) {
    const d = new Date(monthStartMs); d.setDate(d.getDate() + i); const t = d.getTime()
    rent += rentOfDay(t, contract); gas += gasOfDay(t, contract); phone += phoneOfDay(t, contract)
    for (const x of subscriptionsOfDay(t, contract)) { const o = subs.get(x.id) || { id: x.id, name: x.name, amount: 0 }; o.amount += x.amount; subs.set(x.id, o) }
  }
  const list = [...subs.values()], subsTotal = list.reduce((a, x) => a + x.amount, 0)
  const gasEstimated = gas > 0 && gasOfMonth(monthStartMs, contract).estimated
  const phoneEstimated = phone > 0 && phoneOfMonth(monthStartMs, contract).estimated   // v1.71.0
  return { rent, gas, gasEstimated, phone, phoneEstimated, subs: list, subsTotal, total: rent + gas + phone + subsTotal }
}

// The fixed parts of a day (¥): water + internet, each 0 when off
export const fixedOfDay = (dayMs, contract) => ({ water: waterOfDay(dayMs, contract), internet: internetOfDay(dayMs, contract) })

// One day: its energy priced on top of what the month already used, one day of standing charge, and (with
// dayMs) that day's water and internet. Null when electricity is off or, with dayMs, before its start.
export function dayCost(kwh, monthBefore, contract, dayMs) {
  const el = contract?.utilities?.electricity
  if (!el?.enabled || !isNum(kwh) || !isNum(monthBefore) || !started(el, dayMs)) return null
  return energyCost(monthBefore, monthBefore + kwh, contract) + standingOfDay(el, dayMs) + (isNum(dayMs) ? waterOfDay(dayMs, contract) + internetOfDay(dayMs, contract) : 0)
}

// A month (or the part of it so far): energy from 0 to kwh, the standing charge of `days` days and, with the
// month's first day (monthStartMs), the water of those days; days before the electricity start have no
// standing charge.
// v1.69.0: with fullKwh (the month's whole kWh) and a paper bill entered for the month, the electricity (energy and
// standing charge) is scaled to the bill: the part so far gets the bill's share of its kWh.
export function monthCost(kwh, days, contract, monthStartMs, fullKwh = null) {
  const el = contract?.utilities?.electricity
  if (!el?.enabled || !isNum(kwh)) return null
  let elecDays = days, standing = standingOfDay(el, null) * days
  if (isNum(monthStartMs)) {
    elecDays = 0; standing = 0
    for (let i = 0; i < days; i++) { const d = new Date(monthStartMs); d.setDate(d.getDate() + i); if (started(el, d.getTime())) { elecDays++; standing += standingOfDay(el, d.getTime()) } }
  }
  const energy = elecDays ? energyCost(0, kwh, contract) : 0
  const water = isNum(monthStartMs) ? waterOfDays(monthStartMs, days, contract) : 0
  let internet = 0
  if (isNum(monthStartMs)) for (let i = 0; i < days; i++) { const d = new Date(monthStartMs); d.setDate(d.getDate() + i); internet += internetOfDay(d.getTime(), contract) }
  const f = isNum(fullKwh) ? elecBillFactor(contract, monthStartMs, fullKwh) : 1
  return { energy: energy * f, standing: standing * f, water, internet, elec: (energy + standing) * f, total: (energy + standing) * f + water + internet, billed: f !== 1 }
}

// The factor taking the computed electricity of a whole month to its paper bill (1 without a bill): the bill over
// the month priced at fullKwh. The days so far scaled by it add up to the bill once the month is whole.
export function elecBillFactor(contract, monthStartMs, fullKwh) {
  const el = contract?.utilities?.electricity
  if (!isNum(monthStartMs) || !(fullKwh >= 0)) return 1
  const b = elecBill(contract, monthStartMs)   // v1.70.0: any entered bill, debited or paper
  if (b == null) return 1
  const d = new Date(monthStartMs), full = monthCost(fullKwh, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(), contract, new Date(d.getFullYear(), d.getMonth(), 1).getTime())
  return full && full.elec > 0 ? b / full.elec : 1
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
  // v1.69.0: a month with an electricity bill entered: its days' electricity scaled to the bill when every day of
  // the month is measured; v1.70.0: else the bill spread evenly over the month's days (the days without data get
  // the same share, energy/savings.js spentOfDay), so the month adds up to the bill either way
  const count = new Map()
  for (const k of out.keys()) count.set(k.slice(0, 7), (count.get(k.slice(0, 7)) || 0) + 1)
  for (const [mk, kwh] of month) {
    const [yy, mm] = mk.split('-').map(Number), first = new Date(yy, mm - 1, 1).getTime(), nd = new Date(yy, mm, 0).getDate()
    const b = elecBill(contract, first)
    if (b == null || !elecOn(contract, first + (nd - 1) * DAY)) continue
    const f = count.get(mk) === nd ? elecBillFactor(contract, first, kwh) : null
    for (const [k, c] of out) if (k.startsWith(mk) && isNum(c.elec)) { c.elec = f != null ? c.elec * f : b / nd; c.total = c.elec + c.water + c.internet; c.billed = true }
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
  const elec = energyCost(monthBefore, monthBefore + kwh, contract) + standingOfDay(el, dayMs) * f
  const water = waterOfDay(dayMs, contract) * f, internet = internetOfDay(dayMs, contract) * f
  return { elec, water, internet, total: elec + water + internet }
}

export function tierAt(kwh, contract) {
  const tiers = contract?.utilities?.electricity?.tiers || []
  return tiers.find(t => kwh >= (t.from || 0) && kwh < (t.to ?? Infinity)) || tiers.at(-1) || null
}

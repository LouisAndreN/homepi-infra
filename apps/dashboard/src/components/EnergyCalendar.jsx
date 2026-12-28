import { tr, locale, monthShort, monthYear } from '../i18n/tr.js'   // v1.80.0: translated texts, dates in the language
import { useMemo, useState, useEffect } from 'react'
import { calendarGrid } from '../energy/calendar.js'
import { iconOf, WEATHER_KINDS } from '../energy/weather.js'
import { useStore } from '../store/index.jsx'
import { useChartTextK } from '../hooks/usePhone.js'
import { dailyCosts } from '../energy/tariff.js'
import { salaryByMonth, savingsOverDays, yearForecast, avgElec, categoryDays, monthTotals } from '../energy/savings.js'
import { accountNow } from '../energy/account.js'
import { withBankBalance, byMonth } from '../energy/spending.js'
import { useExpenses } from '../hooks/useExpenses.js'
import { Expenses } from './Expenses.jsx'
import { useExpenseFolder } from '../hooks/expenseFolder.js'
import { MASK, moneyMasked } from '../money.js'

// GitHub-style calendar of the daily bill over a year: one cell per day, columns are weeks (Monday first).
// Colour (v1.53.0) = the day's cost, electricity + water (energy/tariff.js dailyCosts), on a continuous scale
// from the cheapest to the most expensive complete day recorded so far (sequential, one hue, brighter = more);
// it follows the bill, so a new record stretches the scale. From the cheapest, not from ¥0: the standing charge
// and the water are paid every day, so a ¥0 floor would leave every day in the upper half of the scale. Without a priced day (no contract, or before its
// start) the scale is the day's kWh. Partial days (data coverage < 80%) are outlined; days without data stay
// empty. Data: hooks/useDailyEnergy.js.
// v1.99.0: two scales: a day's cell in its category's colour (savings green), a month's total in blue, each with its
// key; the account is computed from the balance entered (energy/account.js), no longer that balance as typed.
// v1.73.0: the colours of the month chart: savings in its green (the salary's), each category in its own; the
// account's balance at the top of the page, large, with today's saving beside it (what the account gains a day),
// no change beside the year's figures any more; no "saved a month" nor partial key under the scale.
// v1.72.0: a filter (Savings, Electricity, Gas, Phone): the cells and the month band show that category's spending
// day by day and month by month, in its own colour, to see how what varies varies; the month band is a band (one
// height, the colour alone carries the value), the scale with its min and max right under it, then the year's
// figures; the account's balance at the top, centred.
// v1.70.0: no weekday averages (they meant little); the month bars coloured on a blue scale from the lowest to the
// highest whole month, the legend being that scale with the two values; the year's figures without title or
// missing list (the dashed outline says partial, the tooltip what is missing), each with its change since
// yesterday's figures (+/−, coloured), and the account's balance beside them.
// v1.69.0: margins: under the grid each month's savings as a bar spanning its weeks (dashed when partial or not
// whole), on the right each weekday's average saving (complete measured days only); the colour legend has no ¥
// (a day's saving is an allocation, its yen meant little), the range is of the whole months instead.
// v1.68.0: with a salary, every day of the grid up to today (not only the days with energy data): a day without
// energy data has its fixed parts and the average electricity of the last 30 measured days; it is outlined as
// partial, like a day with partial data or without a salary entered for its month. The year predicted runs from
// January 1st and says what is missing.
// v1.67.0: green; under the grid the calendar year predicted (income, spending, savings), not the subtraction.
// v1.66.0: with a salary entered, the colour is what each day saves (energy/savings.js: the salary received the
// month before, spread over its days, less the day's spending), brighter = more saved, and under the grid the
// year's salary, spending and savings over the days with a known salary.
// The weather of each day is in the tooltip: an 11 px cell cannot carry icons (the month view does).
// v1.14.0: the grid fits the width it is given (no sideways scrolling, so a swipe over it changes tab).

// level 0..4, one hue light to bright on the dark background; v1.67.0: green (savings), was blue
export const SEQ = ['var(--bg3)', '#163a26', '#1f6138', '#2e9150', '#6fdc94']
const CELL = 11, GAP = 3
// v1.80.0: month and weekday names in the language's format, read when shown
const MONTHS = new Proxy([], { get: (t, k) => /^\d+$/.test(String(k)) ? monthShort(new Date(2026, +k, 1)) : t[k] })
const dayName = r => new Date(2026, 0, 5 + r).toLocaleDateString(locale(), { weekday: 'short' })   // 2026-01-05 is a Monday
const DAYS = { map: f => [0, 1, 2, 3, 4, 5, 6].map(r => f(r % 2 === 0 && r < 6 ? dayName(r) : '', r)) }

// Continuous colour along the validated stops SEQ[1..4] (t in 0..1; 0 = nothing measured)
const STOPS = SEQ.slice(1).map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)))
export function seqColor(t) {
  if (!(t > 0)) return SEQ[0]
  const x = Math.min(1, t) * (STOPS.length - 1), i = Math.min(STOPS.length - 2, Math.floor(x)), f = x - i
  return `rgb(${STOPS[i].map((c, j) => Math.round(c + (STOPS[i + 1][j] - c) * f)).join(',')})`
}
const yen = v => moneyMasked() ? MASK : `¥${Math.round(v).toLocaleString()}`   // v1.84.0: ¥•••• in presentation
// a category's colour scale (v1.72.0): from a dark tint to its hue
const DARK = [30, 34, 44]
const rampColor = (hex, t) => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)), f = 0.12 + 0.88 * Math.max(0, Math.min(1, t))
  return `rgb(${c.map((x, j) => Math.round(DARK[j] + (x - DARK[j]) * f)).join(',')})` }
const CATS = [
  { id: 'saved', get label() { return tr('Savings') }, color: '#3DDC84' },   // v1.73.0: the month chart's salary and savings green
  { id: 'electricity', get label() { return tr('⚡ Electricity') }, color: '#FFD54F' },
  { id: 'gas', get label() { return tr('🔥 Gas') }, color: '#F472B6' },
  { id: 'phone', get label() { return tr('📱 Phone') }, color: '#94A3B8' },
]
// the month bars' blue scale (v1.70.0), dark to light on the dark background
const BLUE = ['#163657', '#1f5a92', '#3383d0', '#7cbcff'].map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)))
export function blueColor(t) {
  const x = Math.max(0, Math.min(1, t)) * (BLUE.length - 1), i = Math.min(BLUE.length - 2, Math.floor(x)), f = x - i
  return `rgb(${BLUE[i].map((c, j) => Math.round(c + (BLUE[i + 1][j] - c) * f)).join(',')})`
}
// a change in yen (v1.70.0): sign always shown; colour: better green, 0 white, worse yellow / orange / red by size
export const fmtDelta = v => { if (moneyMasked()) return MASK; const r = Math.round(v); return r === 0 ? '±¥0' : `${r > 0 ? '+' : '−'}¥${Math.abs(r).toLocaleString()}` }
export function deltaColor(v, goodUp) {
  const r = Math.round(v); if (r === 0) return 'var(--text)'
  if (goodUp ? r > 0 : r < 0) return 'var(--ok)'
  const a = Math.abs(r); return a < 1000 ? '#E3C341' : a < 5000 ? 'var(--warn)' : 'var(--danger)'
}
// 'YYYY-MM' list -> "Jan–Mar, May" (consecutive months as a range)
export function monthRanges(keys) {
  const idx = [...keys].sort().map(k => +k.slice(5, 7) - 1), out = []
  for (let i = 0; i < idx.length; i++) {
    let j = i; while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1) j++
    out.push(j > i ? `${MONTHS[idx[i]]}–${MONTHS[idx[j]]}` : MONTHS[idx[i]]); i = j
  }
  return out.join(', ')
}

// compact (v1.94.0, the phone's portrait page): the account on one line and the calendar only; the scales and the
// year's figures are in the large view (a double tap)
export function EnergyCalendar({ energy, weatherKinds, contract, compact = false }) {
  const { days, byKey } = energy
  // v1.103.0: the expenses imported from files; the account starts again from the bank's own balance
  const { income: typedIncome, presenting } = useStore(), expenses = useExpenses(!presenting), [showExpenses, setShowExpenses] = useState(false)
  const income = useMemo(() => withBankBalance(typedIncome, expenses.balance), [typedIncome, expenses.balance])
  const watch = useExpenseFolder(), folderAsks = !!watch.name && (watch.access !== 'granted' || !!watch.error || !!watch.last?.lines.some(l => l.error || l.unread || l.kept))
  const spentMonth = useMemo(() => byMonth(expenses.items)[0] || null, [expenses.items])
  const costs = useMemo(() => dailyCosts(days, contract), [days, contract])
  // the savings of every day of the grid (v1.66.0), when a salary is known
  const grid0 = useMemo(() => calendarGrid(Date.now()), [days.length]) // eslint-disable-line react-hooks/exhaustive-deps
  // v1.77.0: what the category filter needs without a salary (presentation mode, or no salary entered)
  const base = useMemo(() => {
    const elecOf = k => byKey.get(k)?.coverage >= 0.8 ? costs.get(k)?.elec ?? null : null
    return { from: grid0.flat().find(Boolean).t, estElec: avgElec(Date.now(), elecOf) }
  }, [costs, byKey, grid0])
  const sav = useMemo(() => {
    const salMap = salaryByMonth(income, Date.now())
    if (!salMap.size) return null
    const billOf = k => costs.get(k)?.total ?? null
    // a complete measured day's electricity: what a day without data is estimated at (v1.68.0)
    const elecOf = k => byKey.get(k)?.coverage >= 0.8 ? costs.get(k)?.elec ?? null : null
    const estElec = avgElec(Date.now(), elecOf)
    const r = savingsOverDays(grid0.flat().find(Boolean).t, Date.now(), billOf, contract, salMap, estElec)
    if (!r.withSalary) return null
    // the year's figures now and as they stood yesterday (v1.70.0): their change since, computed, never stored
    return { days: r.days, estElec, from: grid0.flat().find(Boolean).t, elecOf,
      year: yearForecast(Date.now(), billOf, contract, salMap, income, elecOf),
      yearBefore: yearForecast(Date.now() - 864e5, billOf, contract, salMap, income, elecOf) }
  }, [income, days, costs, contract, grid0, byKey])
  // the filter (v1.72.0), kept across reloads; only the categories that are on
  const cats = CATS.filter(c => c.id === 'saved' ? !!sav : (c.id === 'electricity' ? contract?.utilities?.electricity?.enabled !== false : contract?.utilities?.[c.id]?.enabled))
  const [catId, setCatId] = useState(() => { try { return sessionStorage.getItem('homepi_year_cat') || 'saved' } catch { return 'saved' } })
  useEffect(() => { try { sessionStorage.setItem('homepi_year_cat', catId) } catch {} }, [catId])
  const cat = cats.find(c => c.id === catId) || cats[0]
  const priced0 = days.some(d => costs.get(d.key)?.elec != null)
  // the series shown: each day { v, partial } of the grid up to today
  const series = useMemo(() => {
    if (!cat) return null
    if (cat.id === 'saved') {
      const m = new Map()
      for (const [key, sd] of sav.days) { const d = byKey.get(key)
        m.set(key, { v: sd.saved, partial: sd.estimated || (d && d.coverage < 0.8) || sd.salary == null || sd.gasEstimated }) }
      return m
    }
    // electricity measured: the complete days' and the partial ones' (marked partial by their coverage)
    if (!priced0) return null   // nothing priced: the kWh calendar as before
    return categoryDays(cat.id, base.from, Date.now(), { elecOf: k => costs.get(k)?.elec ?? null, coverageOf: k => byKey.get(k)?.coverage ?? null, contract, estElec: base.estElec })
  }, [sav, cat?.id, costs, byKey, contract, base]) // eslint-disable-line react-hooks/exhaustive-deps
  // a day in its category's colour (v1.73.0: savings green); a month in blue whatever the category (v1.99.0)
  const colorOf = (t, neg) => neg ? 'var(--danger)' : rampColor(cat.color, t)
  const bandColor = (t, neg) => neg ? 'var(--danger)' : blueColor(t)
  // the cells' scale: the lowest and the highest day shown, partial ones included (scaled on the complete days
  // only, every estimated day above them had the same top colour)
  const [sLo, sHi] = useMemo(() => { if (!series) return [null, null]; let lo = null, hi = null
    for (const x of series.values()) if (x.v != null) { lo = lo == null ? x.v : Math.min(lo, x.v); hi = hi == null ? x.v : Math.max(hi, x.v) }
    return [lo, hi] }, [series])
  const tS = v => v == null || sHi == null ? 0 : sHi > sLo ? Math.max(0.04, (v - sLo) / (sHi - sLo)) : 1
  // the scale: what the day saved when a salary is known (v1.66.0), else the day's bill when any day is priced, else
  // its kWh; top = the highest complete day so far
  const priced = days.some(d => costs.get(d.key)?.total != null)
  const mode = sav ? 'saved' : priced ? 'bill' : 'kwh'
  const valueOf = d => !d ? null : mode === 'saved' ? sav.days.get(d.key)?.saved ?? null : mode === 'bill' ? costs.get(d.key)?.total ?? null : d.kwh
  const [low, top] = useMemo(() => {
    let lo = null, hi = null
    for (const d of days) {
      const v = valueOf(d); if (!(d.coverage >= 0.8 && v != null && (mode === 'saved' || v > 0))) continue
      if (!hi || v > hi.v) hi = { v, key: d.key }
      if (!lo || v < lo.v) lo = { v, key: d.key }
    }
    return [lo, hi]
  }, [days, costs, priced, sav]) // eslint-disable-line react-hooks/exhaustive-deps
  // position on the scale; a partial day below the cheapest complete one keeps the faintest step
  const tOf = v => !top || v == null || (mode !== 'saved' && !(v > 0)) ? 0 : top.v > low.v ? Math.max(0.04, (v - low.v) / (top.v - low.v)) : 1
  const fmtV = v => v == null ? '—' : mode === 'kwh' ? `${v.toFixed(1)} kWh` : yen(v)
  const grid = grid0
  const [tip, setTip] = useState(null)
  // labels grow with the chart text size of Settings (v1.16.0)
  const k = useChartTextK(), LEFT = Math.round(10 + 14 * k), TOP = Math.round(4 + 9 * k)
  // v1.69.0: the margins, with a salary: weekday averages on the right, month bars under the grid
  const mg = series ? { months: monthTotals(series).map(m => ({ ...m, saved: m.v })) } : null, RIGHT = 0, BARS = mg ? Math.round(24 + 9 * k) : 0
  const GW = LEFT + grid.length * (CELL + GAP), GH = TOP + 7 * (CELL + GAP)
  const W = GW + RIGHT, H = GH + BARS
  const kYen = v => v == null ? '—' : moneyMasked() ? MASK : `${v < 0 ? '−' : ''}¥${Math.abs(v) >= 1e4 ? `${Math.round(Math.abs(v) / 1000)}k` : (Math.abs(v) / 1000).toFixed(1) + 'k'}`
  // each month's span in the grid: from its first day's column to its last's; a column shared with the next or the
  // previous month is split in its middle so two bars never overlap
  const monthSpans = useMemo(() => {
    if (!mg) return []
    const at = new Map()
    grid.forEach((col, i) => col.forEach((c, r) => { if (!c) return; const mk = c.key.slice(0, 7), o = at.get(mk) || { i0: i, r0: r, i1: i, r1: r }; o.i1 = i; o.r1 = r; at.set(mk, o) }))
    return mg.months.map(m => { const a = at.get(m.key); if (!a) return null
      const x0 = LEFT + a.i0 * (CELL + GAP) + (a.r0 > 0 ? (CELL + GAP) / 2 : 0), x1 = LEFT + a.i1 * (CELL + GAP) + (a.r1 < 6 ? (CELL + GAP) / 2 : CELL)
      return { ...m, x0: x0 + 1, x1: x1 - 1 } }).filter(Boolean)
  }, [series, grid, LEFT]) // eslint-disable-line react-hooks/exhaustive-deps
  const wholeMonths = monthSpans.filter(m => m.complete)
  // the blue scale: from the lowest to the highest whole month (all the months when none is whole yet)
  const scaleMonths = wholeMonths.length ? wholeMonths : monthSpans.filter(m => m.saved > 0)
  const bLo = scaleMonths.length ? Math.min(...scaleMonths.map(m => m.saved)) : null, bHi = scaleMonths.length ? Math.max(...scaleMonths.map(m => m.saved)) : null
  const tBlue = v => bHi > bLo ? (v - bLo) / (bHi - bLo) : 1
  const monthLabels = []
  grid.forEach((col, i) => { const first = col.find(Boolean); if (first && first.date <= 7) monthLabels.push({ i, m: first.month }) })
  const fmt = v => v == null ? '—' : `${v.toFixed(1)} kWh`

  const acc = useMemo(() => accountNow(income, contract, Date.now(), k => costs.get(k)?.total ?? null, base.estElec), [income, contract, costs, base])
  const dayMonth = t => new Date(t).toLocaleDateString(locale(), { month: 'short', day: 'numeric' })
  const todayKey = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })()
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
      {/* v1.73.0: the account's balance at the top of the page, large; beside it, small, today's saving (what the
          account gains a day, energy/savings.js: today's salary share less its spending), signed and coloured */}
      {acc && (() => { const td = sav?.days.get(todayKey), computed = acc.days > 0
        return (
          <div style={{ textAlign: 'center', marginBottom: compact ? 'var(--sp-1)' : 'var(--sp-3)' }}>
            <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)' }}>{tr('Account')}{computed ? ` · ${tr('estimated today')}` : acc.asOf ? ` · ${dayMonth(acc.asOf)}` : ''}</div>
            <div style={{ display: 'inline-flex', alignItems: 'baseline', gap: 'var(--sp-3)' }}>
              <span style={{ fontFamily: 'var(--mono)', fontSize: compact ? 'var(--fs-xl)' : 'clamp(2rem, 5vw, 3.2rem)', fontWeight: 800, letterSpacing: '-0.02em' }}>{yen(acc.now)}</span>
              {td?.saved != null && <span style={{ fontFamily: 'var(--mono)', fontSize: 'var(--fs-md)', fontWeight: 700, color: deltaColor(td.saved, true) }}
                title={tr('Today\'s saving: today\'s share of the salary less today\'s spending')}>{tr('{v}/day', { v: fmtDelta(td.saved) })}</span>}
            </div>
            {/* v1.99.0: how the figure is made, so it can be checked against the bank */}
            {computed && <div style={{ fontFamily: 'var(--mono)', fontSize: 'var(--fs-xs)', color: 'var(--text2)' }}
              title={[tr('Bills, rent and subscriptions count day by day, not on the day they are debited; shopping is not known here.'), ...acc.paid.map(p => `${p.label}: ${yen(p.amount)}`)].join('\n')}>
              {tr('{v} on {date}', { v: yen(acc.start), date: dayMonth(acc.asOf) })} · {tr('+{v} received', { v: yen(acc.received) })} · {tr('−{v} spent', { v: yen(acc.spent) })}</div>}
            {acc.missing.length > 0 && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--warn)' }}>⚠ {tr('Amount to enter: {what}', { what: acc.missing.map(p => p.label).join(', ') })}</div>}
          </div>) })()}
      {!presenting && <div style={{ textAlign: 'center', marginBottom: compact ? 'var(--sp-1)' : 'var(--sp-3)' }}>
        <button onClick={() => setShowExpenses(true)} className="hp-focus-visible" style={{ padding: '6px 14px', borderRadius: 999, border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text)', fontSize: 'var(--fs-xs)', cursor: 'pointer' }}>
          {spentMonth ? <>{tr('Spent in {month}', { month: monthYear(new Date(+spentMonth.month.slice(0, 4), +spentMonth.month.slice(5) - 1, 1)) })} <b style={{ fontFamily: 'var(--mono)' }}>{yen(spentMonth.total)}</b> ›</> : `📁 ${tr('Import expenses')}`}{folderAsks && <span style={{ color: 'var(--warn)' }}> · ⚠ {tr('folder')}</span>}</button>
      </div>}
      {showExpenses && <Expenses data={expenses} onClose={() => setShowExpenses(false)} />}
      {/* the rest centred in the page below the account */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
      {!compact && series && cats.length > 1 && <div role="tablist" aria-label={tr('Category')} style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 'var(--sp-2)' }}>
        {cats.map(c => <button key={c.id} role="tab" aria-selected={c.id === cat.id} onClick={() => setCatId(c.id)} className="hp-focus-visible"
          style={{ padding: '3px 10px', borderRadius: 999, border: '0.5px solid var(--border)', fontSize: 'var(--fs-xs)', cursor: 'pointer',
            background: c.id === cat.id ? 'var(--bg3)' : 'transparent', color: c.id === cat.id ? 'var(--text)' : 'var(--text3)', fontWeight: c.id === cat.id ? 700 : 400 }}>{c.label}</button>)}
      </div>}
      <div style={{ position: 'relative', ...(compact ? { flex: 1, minHeight: 0 } : {}) }}>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={compact ? { display: 'block', height: '100%' } : { display: 'block', maxHeight: '40vh' }} role="img"
          aria-label={`Daily energy calendar, ${days.length} days with data`} onPointerLeave={() => setTip(null)}>
          {monthLabels.map(({ i, m }) => <text key={i} x={LEFT + i * (CELL + GAP)} y={TOP - 4} fontSize={7 * k} fill="var(--text3)">{MONTHS[m]}</text>)}
          {DAYS.map((d, r) => d && <text key={r} x={0} y={TOP + r * (CELL + GAP) + CELL - 2} fontSize={7 * k} fill="var(--text3)">{d}</text>)}
          {grid.map((col, i) => col.map((c, r) => {
            if (!c) return null
            const d = byKey.get(c.key), sx = series?.get(c.key)
            // v1.68.0: with a salary every day has a value; partial = no energy data, partial data or no salary
            // v1.70.0: a day without data but with its month's electricity entered is not partial
            // v1.72.0: the series of the filter (savings or one category)
            const v = series ? sx?.v ?? null : valueOf(d), empty = series ? !sx : !d
            const partial = series ? !!sx && sx.partial : d && d.coverage < 0.8
            return (
              <rect key={c.key} x={LEFT + i * (CELL + GAP)} y={TOP + r * (CELL + GAP)} width={CELL} height={CELL} rx="2"
                fill={empty ? 'var(--bg2)' : v == null ? 'var(--bg3)' : series ? colorOf(tS(v)) : seqColor(tOf(v))} stroke={partial ? 'var(--text2)' : 'var(--border)'} strokeWidth={partial ? 1 : 0.5}
                strokeDasharray={partial ? '2 1.5' : 'none'}
                onPointerEnter={() => !compact && setTip({ c, d, x: LEFT + i * (CELL + GAP), y: TOP + r * (CELL + GAP) })} />
            )
          }))}
          {/* v1.69.0: each month's savings, a bar spanning its weeks; dashed when the month is partial or not whole */}
          {/* v1.72.0: a band, one height: the colour alone carries the month's value */}
          {monthSpans.map(m => { const BH = 12, base = GH + 2 + BH, h = BH, neg = cat.id === 'saved' && m.saved < 0
            const dashed = m.partial || !m.complete
            return (
              <g key={`m${m.key}`}>
                <title>{`${monthYear(new Date(+m.key.slice(0, 4), +m.key.slice(5) - 1, 1))}: ${yen(m.saved)} · ${tr('{n} days', { n: m.days })}${!m.complete ? ` · ${tr('not the whole month')}` : ''}${m.partial ? ` · ${tr('partial: some days estimated or without a salary')}` : ''}`}</title>
                <rect x={m.x0} y={base - h} width={Math.max(1, m.x1 - m.x0)} height={h} rx="2"
                  fill={bandColor(tBlue(m.saved), neg)}
                  stroke={dashed ? 'var(--text)' : 'none'} strokeWidth={dashed ? 1 : 0} strokeDasharray={dashed ? '2 1.5' : 'none'} />
                {m.x1 - m.x0 > 14 * k && <text x={(m.x0 + m.x1) / 2} y={base + 8 * k} textAnchor="middle" fontSize={6.5 * k} fontFamily="monospace"
                  fill={neg ? 'var(--danger)' : dashed ? 'var(--text3)' : 'var(--text)'}>{kYen(m.saved)}</text>}
              </g>) })}
        </svg>
        {tip && (
          <div style={{ position: 'absolute', left: `${tip.x / W * 100}%`, top: `${(tip.y + CELL) / H * 100}%`, marginTop: 4, transform: tip.x > W * 0.6 ? 'translateX(-100%)' : 'none',
            pointerEvents: 'none', background: 'var(--bg2)', border: '0.5px solid var(--border)', borderRadius: 'var(--r-sm)', padding: '5px 8px',
            fontSize: 'var(--fs-2xs)', whiteSpace: 'nowrap', boxShadow: 'var(--shadow-3)', zIndex: 2 }}>
            <div style={{ fontWeight: 700 }}>{new Date(tip.c.t).toLocaleDateString(locale(), { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' })}</div>
            <div style={{ fontFamily: 'var(--mono)' }}>{tip.d ? fmt(tip.d.kwh) : 'no energy data'}{tip.d ? ` · coverage ${Math.round(tip.d.coverage * 100)}%` : ''}</div>
            {sav && !tip.d && sav.days.get(tip.c.key) && <div style={{ color: 'var(--text3)' }}>{!sav.days.get(tip.c.key).estimated
              ? "electricity: its share of the month's amount entered" : sav.estElec != null
              ? `electricity estimated at ${yen(sav.estElec)} (last 30 days' average)` : 'electricity: standing charge only'}</div>}
            {sav?.days.get(tip.c.key)?.gasEstimated && <div style={{ color: 'var(--warn)' }}>{tr('gas bill not entered: estimated')}</div>}
            {sav?.days.get(tip.c.key) && sav.days.get(tip.c.key).salary == null && <div style={{ color: 'var(--warn)' }}>no salary entered for this month
              (the {new Date(new Date(tip.c.t).getFullYear(), new Date(tip.c.t).getMonth() - 1, 1).toLocaleDateString(locale(), { month: 'short', year: 'numeric' })} pay)</div>}
            {sav?.days.get(tip.c.key)?.saved != null && (() => { const x = sav.days.get(tip.c.key)
              return <div style={{ fontFamily: 'var(--mono)' }}>{tr('saved')} <b style={{ color: x.saved >= 0 ? 'var(--ok)' : 'var(--danger)' }}>{yen(x.saved)}</b> · 💴{yen(x.salary)} − {yen(x.spent)}</div> })()}
            {tip.d && priced && (() => { const k = costs.get(tip.c.key); return k?.total != null
              ? <div style={{ fontFamily: 'var(--mono)' }}><b>{yen(k.total)}</b>{k.water > 0 ? ` · ⚡${yen(k.elec)} + 💧${yen(k.water)}` : ''}</div>
              : <div style={{ color: 'var(--text3)' }}>{tr('not priced (before the contract start)')}</div> })()}
            {series && cat.id !== 'saved' && series.get(tip.c.key)?.v != null && <div style={{ fontFamily: 'var(--mono)' }}>{cat.label.split(' ')[0]} <b>{yen(series.get(tip.c.key).v)}</b>{series.get(tip.c.key).partial ? ' (estimated)' : ''}</div>}
            {weatherKinds?.get(tip.c.key) && <div>{weatherKinds.get(tip.c.key).map(k => `${iconOf(k)} ${WEATHER_KINDS[k].label}`).join(' · ')}</div>}
          </div>
        )}
      </div>
      {/* v1.99.0: the two keys. Days: the category's colour, no yen (v1.69.0: a day's saving is an allocation);
          months: blue, from the lowest to the highest whole month */}
      {!compact && series && <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 'var(--sp-2) var(--sp-5)', flexWrap: 'wrap', marginTop: 'var(--sp-3)', fontSize: 'var(--fs-xs)', color: 'var(--text2)' }}>
        {[{ id: 'd', name: tr('Days'), lo: tr('less'), hi: tr('more'), c: t => colorOf(t) },
          bLo != null && { id: 'm', name: tr('Months'), lo: yen(bLo), hi: yen(bHi), c: t => bandColor(t), yen: true }].filter(Boolean).map(k => (
          <span key={k.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--sp-2)' }}>
            <span style={{ color: 'var(--text3)' }}>{k.name}</span>
            <span style={k.yen ? { fontFamily: 'var(--mono)', fontWeight: 700, color: 'var(--text)' } : undefined} title={k.yen ? tr('The lowest whole month') : undefined}>{k.lo}</span>
            <span aria-hidden="true" style={{ width: 110, height: 12, borderRadius: 3, border: '0.5px solid var(--border)', display: 'inline-block', background: `linear-gradient(90deg, ${[0, 0.33, 0.66, 1].map(t => k.c(t)).join(', ')})` }} />
            <span style={k.yen ? { fontFamily: 'var(--mono)', fontWeight: 700, color: 'var(--text)' } : undefined} title={k.yen ? tr('The highest whole month') : undefined}>{k.hi}</span>
          </span>))}
      </div>}
      {/* the calendar year predicted (v1.67.0, energy/savings.js yearForecast): income, spending, savings, each named
          (the "salary − spending = savings" line of v1.66.0 was unclear) */}
      {!compact && sav?.year && (() => { const f = sav.year, f0 = sav.yearBefore, partial = f.noSalary.length > 0 || f.noData > 0 || f.noGas?.length > 0
        const stat = (label, v, color, v0, goodUp, title) => (
          <div style={{ textAlign: 'center', minWidth: 120 }} title={title}>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>{label}</div>
            <div style={{ fontFamily: 'var(--mono)', fontSize: 'var(--fs-lg)', fontWeight: 700, color: color || 'var(--text)' }}>{yen(v)}
</div>
          </div>)
        // v1.70.0: what is missing in the tooltip only; the dashed outline says partial
        const missing = [
          f.noSalary.length && `no salary for ${monthRanges(f.noSalary)}`,
          f.noGas?.length && `gas or phone bill missing for ${monthRanges(f.noGas)}`,
          f.noData && `${f.noData} day${f.noData > 1 ? 's' : ''} without energy data nor a monthly electricity amount (estimated)`,
        ].filter(Boolean)
        return (
          <div style={{ marginTop: 'var(--sp-3)', display: 'flex', justifyContent: 'center', alignItems: 'stretch', gap: 'var(--sp-4)', flexWrap: 'wrap' }}>
            <div title={`${f.year} predicted${missing.length ? ` · partial: ${missing.join(' · ')}` : ''}`}
              style={{ display: 'flex', justifyContent: 'center', gap: 'var(--sp-5)', flexWrap: 'wrap', padding: '4px var(--sp-3)',
              border: partial ? '1px dashed var(--text3)' : '1px solid transparent', borderRadius: 'var(--r-sm)' }}>
              {stat(f.bonuses > 0 ? tr('Income (salary + bonuses)') : tr('Income (salary)'), f.income, null, f0?.income, true)}
              {stat(tr('Spending'), f.spent, 'var(--text2)', f0?.spent, false)}
              {stat(tr('Savings'), f.saved, f.saved >= 0 ? 'var(--ok)' : 'var(--danger)', f0?.saved, true)}
            </div>
          </div>)
      })()}
      {/* the colour scale alone (v1.55.0), centred under the grid: the lowest and the highest day so far, large;
          their dates in the tooltip. v1.69.0, savings: no ¥ on the days (an allocation), "less / more saved", and
          the range of the whole months under it */}
      {!compact && top && !series && <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 'var(--sp-3)', marginTop: 'var(--sp-3)',
        fontFamily: 'var(--mono)', fontSize: 'var(--fs-md)', fontWeight: 700, color: 'var(--text)' }}>
        <span title={`Lowest complete day so far: ${low.key}`}>{fmtV(low.v)}</span>
        <span style={{ width: 160, height: 12, borderRadius: 3, border: '0.5px solid var(--border)', display: 'inline-block',
          background: `linear-gradient(90deg, ${[0.02, 0.33, 0.66, 1].map(seqColor).join(', ')})` }} />
        <span title={`Highest complete day so far: ${top.key}`}>{fmtV(top.v)}</span>
      </div>}
      </div>
    </div>
  )
}

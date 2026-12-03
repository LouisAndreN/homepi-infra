import { useMemo, useState } from 'react'
import { calendarGrid } from '../energy/calendar.js'
import { iconOf, WEATHER_KINDS } from '../energy/weather.js'
import { useStore } from '../store/index.jsx'
import { dailyCosts } from '../energy/tariff.js'
import { salaryByMonth, savingsOverDays, yearForecast, avgElec, savingsMargins } from '../energy/savings.js'

// GitHub-style calendar of the daily bill over a year: one cell per day, columns are weeks (Monday first).
// Colour (v1.53.0) = the day's cost, electricity + water (energy/tariff.js dailyCosts), on a continuous scale
// from the cheapest to the most expensive complete day recorded so far (sequential, one hue, brighter = more);
// it follows the bill, so a new record stretches the scale. From the cheapest, not from ¥0: the standing charge
// and the water are paid every day, so a ¥0 floor would leave every day in the upper half of the scale. Without a priced day (no contract, or before its
// start) the scale is the day's kWh. Partial days (data coverage < 80%) are outlined; days without data stay
// empty. Data: hooks/useDailyEnergy.js.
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
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Mon', '', 'Wed', '', 'Fri', '', '']

// Continuous colour along the validated stops SEQ[1..4] (t in 0..1; 0 = nothing measured)
const STOPS = SEQ.slice(1).map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)))
export function seqColor(t) {
  if (!(t > 0)) return SEQ[0]
  const x = Math.min(1, t) * (STOPS.length - 1), i = Math.min(STOPS.length - 2, Math.floor(x)), f = x - i
  return `rgb(${STOPS[i].map((c, j) => Math.round(c + (STOPS[i + 1][j] - c) * f)).join(',')})`
}
const yen = v => `¥${Math.round(v).toLocaleString()}`
// 'YYYY-MM' list -> "Jan–Mar, May" (consecutive months as a range)
export function monthRanges(keys) {
  const idx = [...keys].sort().map(k => +k.slice(5, 7) - 1), out = []
  for (let i = 0; i < idx.length; i++) {
    let j = i; while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1) j++
    out.push(j > i ? `${MONTHS[idx[i]]}–${MONTHS[idx[j]]}` : MONTHS[idx[i]]); i = j
  }
  return out.join(', ')
}

export function EnergyCalendar({ energy, weatherKinds, contract }) {
  const { days, byKey } = energy
  const { income } = useStore()
  const costs = useMemo(() => dailyCosts(days, contract), [days, contract])
  // the savings of every day of the grid (v1.66.0), when a salary is known
  const grid0 = useMemo(() => calendarGrid(Date.now()), [days.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const sav = useMemo(() => {
    const salMap = salaryByMonth(income, Date.now())
    if (!salMap.size) return null
    const billOf = k => costs.get(k)?.total ?? null
    // a complete measured day's electricity: what a day without data is estimated at (v1.68.0)
    const elecOf = k => byKey.get(k)?.coverage >= 0.8 ? costs.get(k)?.elec ?? null : null
    const estElec = avgElec(Date.now(), elecOf)
    const r = savingsOverDays(grid0.flat().find(Boolean).t, Date.now(), billOf, contract, salMap, estElec)
    if (!r.withSalary) return null
    return { days: r.days, estElec, year: yearForecast(Date.now(), billOf, contract, salMap, income, elecOf),
      margins: savingsMargins(r.days, k => byKey.get(k) || null) }
  }, [income, days, costs, contract, grid0, byKey])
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
  const k = useStore().state.settings.chartText ?? 1.3, LEFT = Math.round(10 + 14 * k), TOP = Math.round(4 + 9 * k)
  // v1.69.0: the margins, with a salary: weekday averages on the right, month bars under the grid
  const mg = sav?.margins, RIGHT = mg ? Math.round(14 + 22 * k) : 0, BARS = mg ? Math.round(34 + 9 * k) : 0
  const GW = LEFT + grid.length * (CELL + GAP), GH = TOP + 7 * (CELL + GAP)
  const W = GW + RIGHT, H = GH + BARS
  const kYen = v => v == null ? '—' : `${v < 0 ? '−' : ''}¥${Math.abs(v) >= 1e4 ? `${Math.round(Math.abs(v) / 1000)}k` : (Math.abs(v) / 1000).toFixed(1) + 'k'}`
  // each month's span in the grid: from its first day's column to its last's; a column shared with the next or the
  // previous month is split in its middle so two bars never overlap
  const monthSpans = useMemo(() => {
    if (!mg) return []
    const at = new Map()
    grid.forEach((col, i) => col.forEach((c, r) => { if (!c) return; const mk = c.key.slice(0, 7), o = at.get(mk) || { i0: i, r0: r, i1: i, r1: r }; o.i1 = i; o.r1 = r; at.set(mk, o) }))
    return mg.months.map(m => { const a = at.get(m.key); if (!a) return null
      const x0 = LEFT + a.i0 * (CELL + GAP) + (a.r0 > 0 ? (CELL + GAP) / 2 : 0), x1 = LEFT + a.i1 * (CELL + GAP) + (a.r1 < 6 ? (CELL + GAP) / 2 : CELL)
      return { ...m, x0: x0 + 1, x1: x1 - 1 } }).filter(Boolean)
  }, [mg, grid, LEFT])
  const mMax = Math.max(1, ...monthSpans.map(m => Math.abs(m.saved)))
  const wholeMonths = monthSpans.filter(m => m.complete && !m.partial)
  const wd = mg?.weekdays, wdVals = wd?.filter(x => x.avg != null).map(x => x.avg) || []
  const wdHi = wdVals.length ? Math.max(...wdVals) : null, wdLo = wdVals.length ? Math.min(...wdVals) : null
  const monthLabels = []
  grid.forEach((col, i) => { const first = col.find(Boolean); if (first && first.date <= 7) monthLabels.push({ i, m: first.month }) })
  const fmt = v => v == null ? '—' : `${v.toFixed(1)} kWh`

  return (
    <div>
      <div style={{ position: 'relative' }}>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block', maxHeight: '40vh' }} role="img"
          aria-label={`Daily energy calendar, ${days.length} days with data`} onPointerLeave={() => setTip(null)}>
          {monthLabels.map(({ i, m }) => <text key={i} x={LEFT + i * (CELL + GAP)} y={TOP - 4} fontSize={7 * k} fill="var(--text3)">{MONTHS[m]}</text>)}
          {DAYS.map((d, r) => d && <text key={r} x={0} y={TOP + r * (CELL + GAP) + CELL - 2} fontSize={7 * k} fill="var(--text3)">{d}</text>)}
          {grid.map((col, i) => col.map((c, r) => {
            if (!c) return null
            const d = byKey.get(c.key), sd = sav?.days.get(c.key)
            // v1.68.0: with a salary every day has a value; partial = no energy data, partial data or no salary
            const v = sav ? sd?.saved ?? null : valueOf(d), empty = sav ? !sd : !d
            const partial = sav ? !!sd && (!d || d.coverage < 0.8 || sd.salary == null || sd.gasEstimated) : d && d.coverage < 0.8
            return (
              <rect key={c.key} x={LEFT + i * (CELL + GAP)} y={TOP + r * (CELL + GAP)} width={CELL} height={CELL} rx="2"
                fill={empty ? 'var(--bg2)' : v == null ? 'var(--bg3)' : seqColor(tOf(v))} stroke={partial ? 'var(--text2)' : 'var(--border)'} strokeWidth={partial ? 1 : 0.5}
                strokeDasharray={partial ? '2 1.5' : 'none'}
                onPointerEnter={() => setTip({ c, d, x: LEFT + i * (CELL + GAP), y: TOP + r * (CELL + GAP) })} />
            )
          }))}
          {/* v1.69.0: each weekday's average saving (the best in green, the lowest in the text colour) */}
          {wd && wd.map((x, r) => x.avg != null && (
            <text key={`wd${r}`} x={GW + 2} y={TOP + r * (CELL + GAP) + CELL - 2} fontSize={6.5 * k} fontFamily="monospace"
              fill={wdVals.length > 1 && x.avg === wdHi ? 'var(--ok)' : 'var(--text2)'} fontWeight={wdVals.length > 1 && (x.avg === wdHi || x.avg === wdLo) ? 700 : 400}>
              <title>{`${['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'][r]}: ${yen(x.avg)} saved a day on average (${x.n} complete measured days)`}</title>{yen(x.avg)}</text>))}
          {wd && <text x={GW + 2} y={TOP - 4} fontSize={6 * k} fill="var(--text3)">avg/day</text>}
          {/* v1.69.0: each month's savings, a bar spanning its weeks; dashed when the month is partial or not whole */}
          {monthSpans.map(m => { const BH = 22, base = GH + 2 + BH, h = Math.max(1, Math.abs(m.saved) / mMax * BH), neg = m.saved < 0
            const dashed = m.partial || !m.complete
            return (
              <g key={`m${m.key}`}>
                <title>{`${MONTHS[+m.key.slice(5) - 1]} ${m.key.slice(0, 4)}: ${yen(m.saved)} saved over ${m.days} day${m.days > 1 ? 's' : ''}${!m.complete ? ' (not the whole month)' : ''}${m.partial ? ' · partial: some days estimated or without a salary' : ''}`}</title>
                <rect x={m.x0} y={neg ? base : base - h} width={Math.max(1, m.x1 - m.x0)} height={neg ? Math.min(h, 4) : h} rx="2"
                  fill={neg ? 'var(--danger)' : SEQ[3]} opacity={dashed ? 0.45 : 0.9}
                  stroke={dashed ? 'var(--text2)' : 'none'} strokeWidth={dashed ? 0.8 : 0} strokeDasharray={dashed ? '2 1.5' : 'none'} />
                {m.x1 - m.x0 > 14 * k && <text x={(m.x0 + m.x1) / 2} y={base + 8 * k} textAnchor="middle" fontSize={6.5 * k} fontFamily="monospace"
                  fill={neg ? 'var(--danger)' : dashed ? 'var(--text3)' : 'var(--text)'}>{kYen(m.saved)}</text>}
              </g>) })}
        </svg>
        {tip && (
          <div style={{ position: 'absolute', left: `${tip.x / W * 100}%`, top: `${(tip.y + CELL) / H * 100}%`, marginTop: 4, transform: tip.x > W * 0.6 ? 'translateX(-100%)' : 'none',
            pointerEvents: 'none', background: 'var(--bg2)', border: '0.5px solid var(--border)', borderRadius: 'var(--r-sm)', padding: '5px 8px',
            fontSize: 'var(--fs-2xs)', whiteSpace: 'nowrap', boxShadow: 'var(--shadow-3)', zIndex: 2 }}>
            <div style={{ fontWeight: 700 }}>{new Date(tip.c.t).toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' })}</div>
            <div style={{ fontFamily: 'var(--mono)' }}>{tip.d ? fmt(tip.d.kwh) : 'no energy data'}{tip.d ? ` · coverage ${Math.round(tip.d.coverage * 100)}%` : ''}</div>
            {sav && !tip.d && sav.days.get(tip.c.key) && <div style={{ color: 'var(--text3)' }}>{sav.estElec != null
              ? `electricity estimated at ${yen(sav.estElec)} (last 30 days' average)` : 'electricity: standing charge only'}</div>}
            {sav?.days.get(tip.c.key)?.gasEstimated && <div style={{ color: 'var(--warn)' }}>gas bill not entered: estimated</div>}
            {sav?.days.get(tip.c.key) && sav.days.get(tip.c.key).salary == null && <div style={{ color: 'var(--warn)' }}>no salary entered for this month
              (the {new Date(new Date(tip.c.t).getFullYear(), new Date(tip.c.t).getMonth() - 1, 1).toLocaleDateString('en', { month: 'short', year: 'numeric' })} pay)</div>}
            {sav?.days.get(tip.c.key)?.saved != null && (() => { const x = sav.days.get(tip.c.key)
              return <div style={{ fontFamily: 'var(--mono)' }}>saved <b style={{ color: x.saved >= 0 ? 'var(--ok)' : 'var(--danger)' }}>{yen(x.saved)}</b> · 💴{yen(x.salary)} − {yen(x.spent)}</div> })()}
            {tip.d && priced && (() => { const k = costs.get(tip.c.key); return k?.total != null
              ? <div style={{ fontFamily: 'var(--mono)' }}><b>{yen(k.total)}</b>{k.water > 0 ? ` · ⚡${yen(k.elec)} + 💧${yen(k.water)}` : ''}</div>
              : <div style={{ color: 'var(--text3)' }}>not priced (before the contract start)</div> })()}
            {weatherKinds?.get(tip.c.key) && <div>{weatherKinds.get(tip.c.key).map(k => `${iconOf(k)} ${WEATHER_KINDS[k].label}`).join(' · ')}</div>}
          </div>
        )}
      </div>
      {/* the calendar year predicted (v1.67.0, energy/savings.js yearForecast): income, spending, savings, each named
          (the "salary − spending = savings" line of v1.66.0 was unclear) */}
      {sav?.year && (() => { const f = sav.year, partial = f.noSalary.length > 0 || f.noData > 0 || f.noGas?.length > 0
        const stat = (label, v, color) => (
          <div style={{ textAlign: 'center', minWidth: 120 }}>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>{label}</div>
            <div style={{ fontFamily: 'var(--mono)', fontSize: 'var(--fs-lg)', fontWeight: 700, color: color || 'var(--text)' }}>{yen(v)}</div>
          </div>)
        // v1.68.0: from January 1st; what is missing is said, and the figures are outlined dashed like a partial day
        const missing = [
          f.noSalary.length && `no salary for ${monthRanges(f.noSalary)}`,
          f.noGas?.length && `gas estimated for ${monthRanges(f.noGas)}`,
          f.noData && `${f.noData} day${f.noData > 1 ? 's' : ''} without energy data (${f.estElec != null ? 'electricity at the last 30 days\' average' : 'standing charge only'})`,
        ].filter(Boolean)
        return (
          <div style={{ marginTop: 'var(--sp-3)', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginBottom: 4 }}>{f.year} predicted{partial ? ' · partial' : ''}</div>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 'var(--sp-5)', flexWrap: 'wrap', padding: '4px var(--sp-3)',
              border: partial ? '1px dashed var(--text3)' : '1px solid transparent', borderRadius: 'var(--r-sm)' }}>
              {stat(f.bonuses > 0 ? 'Income (salary + bonuses)' : 'Income (salary)', f.income)}
              {stat('Spending', f.spent, 'var(--text2)')}
              {stat('Savings', f.saved, f.saved >= 0 ? 'var(--ok)' : 'var(--danger)')}
            </div>
            {missing.length > 0 && <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', marginTop: 4, textAlign: 'center' }}>{missing.join(' · ')}</div>}
          </div>)
      })()}
      {/* the colour scale alone (v1.55.0), centred under the grid: the lowest and the highest day so far, large;
          their dates in the tooltip. v1.69.0, savings: no ¥ on the days (an allocation), "less / more saved", and
          the range of the whole months under it */}
      {top && mode !== 'saved' && <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 'var(--sp-3)', marginTop: 'var(--sp-3)',
        fontFamily: 'var(--mono)', fontSize: 'var(--fs-md)', fontWeight: 700, color: 'var(--text)' }}>
        <span title={`Lowest complete day so far: ${low.key}`}>{fmtV(low.v)}</span>
        <span style={{ width: 160, height: 12, borderRadius: 3, border: '0.5px solid var(--border)', display: 'inline-block',
          background: `linear-gradient(90deg, ${[0.02, 0.33, 0.66, 1].map(seqColor).join(', ')})` }} />
        <span title={`Highest complete day so far: ${top.key}`}>{fmtV(top.v)}</span>
      </div>}
      {mode === 'saved' && <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 'var(--sp-4)', flexWrap: 'wrap', marginTop: 'var(--sp-3)', fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>Less
          <span style={{ width: 90, height: 10, borderRadius: 3, border: '0.5px solid var(--border)', display: 'inline-block',
            background: `linear-gradient(90deg, ${[0.02, 0.33, 0.66, 1].map(seqColor).join(', ')})` }} />more saved a day</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><span style={{ width: 10, height: 10, borderRadius: 2, border: '1px dashed var(--text2)', display: 'inline-block' }} />partial</span>
        {wholeMonths.length > 0 && <span>Whole months: <b style={{ fontFamily: 'var(--mono)', fontSize: 'var(--fs-md)', color: 'var(--text)' }}>
          {wholeMonths.length > 1 ? `${yen(Math.min(...wholeMonths.map(m => m.saved)))} – ${yen(Math.max(...wholeMonths.map(m => m.saved)))}` : yen(wholeMonths[0].saved)}</b> saved a month</span>}
      </div>}
    </div>
  )
}

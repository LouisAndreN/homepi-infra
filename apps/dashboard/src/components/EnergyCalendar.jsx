import { useMemo, useState } from 'react'
import { calendarGrid } from '../energy/calendar.js'
import { iconOf, WEATHER_KINDS } from '../energy/weather.js'
import { useStore } from '../store/index.jsx'
import { dailyCosts } from '../energy/tariff.js'

// GitHub-style calendar of the daily bill over a year: one cell per day, columns are weeks (Monday first).
// Colour (v1.53.0) = the day's cost, electricity + water (energy/tariff.js dailyCosts), on a continuous scale
// from the cheapest to the most expensive complete day recorded so far (sequential, one hue, brighter = more);
// it follows the bill, so a new record stretches the scale. From the cheapest, not from ¥0: the standing charge
// and the water are paid every day, so a ¥0 floor would leave every day in the upper half of the scale. Without a priced day (no contract, or before its
// start) the scale is the day's kWh. Partial days (data coverage < 80%) are outlined; days without data stay
// empty. Data: hooks/useDailyEnergy.js.
// The weather of each day is in the tooltip: an 11 px cell cannot carry icons (the month view does).
// v1.14.0: the grid fits the width it is given (no sideways scrolling, so a swipe over it changes tab).

export const SEQ = ['var(--bg3)', '#173a61', '#1f5a9c', '#2f7fd8', '#7fb8ff']   // level 0..4, validated hue (blue)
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

export function EnergyCalendar({ energy, weatherKinds, contract }) {
  const { days, byKey, ww } = energy
  const costs = useMemo(() => dailyCosts(days, contract), [days, contract])
  // the scale: the day's bill when any day is priced, else its kWh; top = the highest complete day so far
  const priced = days.some(d => costs.get(d.key)?.total != null)
  const valueOf = d => d ? (priced ? costs.get(d.key)?.total ?? null : d.kwh) : null
  const [low, top] = useMemo(() => {
    let lo = null, hi = null
    for (const d of days) {
      const v = valueOf(d); if (!(d.coverage >= 0.8 && v > 0)) continue
      if (!hi || v > hi.v) hi = { v, key: d.key }
      if (!lo || v < lo.v) lo = { v, key: d.key }
    }
    return [lo, hi]
  }, [days, costs, priced]) // eslint-disable-line react-hooks/exhaustive-deps
  // position on the scale; a partial day below the cheapest complete one keeps the faintest step
  const tOf = v => !top || !(v > 0) ? 0 : top.v > low.v ? Math.max(0.04, (v - low.v) / (top.v - low.v)) : 1
  const fmtV = v => v == null ? '—' : priced ? yen(v) : `${v.toFixed(1)} kWh`
  const grid = useMemo(() => calendarGrid(Date.now()), [days.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const [tip, setTip] = useState(null)
  // labels grow with the chart text size of Settings (v1.16.0)
  const k = useStore().state.settings.chartText ?? 1.3, LEFT = Math.round(10 + 14 * k), TOP = Math.round(4 + 9 * k)

  const W = LEFT + grid.length * (CELL + GAP), H = TOP + 7 * (CELL + GAP)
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
            const d = byKey.get(c.key), v = valueOf(d)
            const partial = d && d.coverage < 0.8
            return (
              <rect key={c.key} x={LEFT + i * (CELL + GAP)} y={TOP + r * (CELL + GAP)} width={CELL} height={CELL} rx="2"
                fill={!d ? 'var(--bg2)' : v == null ? 'var(--bg3)' : seqColor(tOf(v))} stroke={partial ? 'var(--text2)' : 'var(--border)'} strokeWidth={partial ? 1 : 0.5}
                strokeDasharray={partial ? '2 1.5' : 'none'}
                onPointerEnter={() => setTip({ c, d, x: LEFT + i * (CELL + GAP), y: TOP + r * (CELL + GAP) })} />
            )
          }))}
        </svg>
        {tip && (
          <div style={{ position: 'absolute', left: `${tip.x / W * 100}%`, top: `${(tip.y + CELL) / H * 100}%`, marginTop: 4, transform: tip.x > W * 0.6 ? 'translateX(-100%)' : 'none',
            pointerEvents: 'none', background: 'var(--bg2)', border: '0.5px solid var(--border)', borderRadius: 'var(--r-sm)', padding: '5px 8px',
            fontSize: 'var(--fs-2xs)', whiteSpace: 'nowrap', boxShadow: 'var(--shadow-3)', zIndex: 2 }}>
            <div style={{ fontWeight: 700 }}>{new Date(tip.c.t).toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' })}</div>
            <div style={{ fontFamily: 'var(--mono)' }}>{tip.d ? fmt(tip.d.kwh) : 'no data'}{tip.d ? ` · coverage ${Math.round(tip.d.coverage * 100)}%` : ''}</div>
            {tip.d && priced && (() => { const k = costs.get(tip.c.key); return k?.total != null
              ? <div style={{ fontFamily: 'var(--mono)' }}><b>{yen(k.total)}</b>{k.water > 0 ? ` · ⚡${yen(k.elec)} + 💧${yen(k.water)}` : ''}</div>
              : <div style={{ color: 'var(--text3)' }}>not priced (before the contract start)</div> })()}
            {weatherKinds?.get(tip.c.key) && <div>{weatherKinds.get(tip.c.key).map(k => `${iconOf(k)} ${WEATHER_KINDS[k].label}`).join(' · ')}</div>}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-3)', flexWrap: 'wrap', marginTop: 'var(--sp-2)', fontSize: 'var(--fs-2xs)', color: 'var(--text3)' }}>
        {top && <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontFamily: 'var(--mono)' }}>
          {fmtV(low.v)}
          <span style={{ width: 90, height: 10, borderRadius: 2, border: '0.5px solid var(--border)', display: 'inline-block',
            background: `linear-gradient(90deg, ${[0.02, 0.33, 0.66, 1].map(seqColor).join(', ')})` }} />
          {fmtV(top.v)}
          <span style={{ fontFamily: 'var(--sans, inherit)' }}>{priced ? 'daily bill' : 'per day'}, from the lowest ({low.key.slice(5).replace('-', '/')}) to the highest day so far ({top.key.slice(5).replace('-', '/')})</span>
        </span>}
        <span><span style={{ display: 'inline-block', width: 10, height: 10, border: '1px dashed var(--text2)', borderRadius: 2, verticalAlign: 'middle', marginRight: 3 }} />partial day</span>
        {(ww.weekday != null || ww.weekend != null) && (
          <span style={{ color: 'var(--text2)' }}>Weekdays <b style={{ fontFamily: 'var(--mono)' }}>{fmt(ww.weekday)}</b> ({ww.nWeekday} d) · Weekend <b style={{ fontFamily: 'var(--mono)' }}>{fmt(ww.weekend)}</b> ({ww.nWeekend} d)</span>
        )}
      </div>
    </div>
  )
}

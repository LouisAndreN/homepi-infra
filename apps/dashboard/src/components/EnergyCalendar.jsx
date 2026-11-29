import { useMemo, useState } from 'react'
import { calendarGrid } from '../energy/calendar.js'
import { iconOf, WEATHER_KINDS } from '../energy/weather.js'
import { useStore } from '../store/index.jsx'

// GitHub-style calendar of daily whole-home energy over a year: one cell per day, columns are weeks
// (Monday first). Colour = quartile of the complete days (sequential, one hue, brighter = more). Partial
// days (data coverage < 80%) are outlined; days without data stay empty. Data: hooks/useDailyEnergy.js.
// The weather of each day is in the tooltip: an 11 px cell cannot carry icons (the month view does).
// v1.14.0: the grid fits the width it is given (no sideways scrolling, so a swipe over it changes tab).

export const SEQ = ['var(--bg3)', '#173a61', '#1f5a9c', '#2f7fd8', '#7fb8ff']   // level 0..4, validated hue (blue)
const CELL = 11, GAP = 3
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Mon', '', 'Wed', '', 'Fri', '', '']

export function EnergyCalendar({ energy, weatherKinds }) {
  const { days, byKey, lv, ww } = energy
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
            const d = byKey.get(c.key)
            const l = d ? lv.levelOf(d.kwh) : 0
            const partial = d && d.coverage < 0.8
            return (
              <rect key={c.key} x={LEFT + i * (CELL + GAP)} y={TOP + r * (CELL + GAP)} width={CELL} height={CELL} rx="2"
                fill={d ? SEQ[l] : 'var(--bg2)'} stroke={partial ? 'var(--text2)' : 'var(--border)'} strokeWidth={partial ? 1 : 0.5}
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
            {weatherKinds?.get(tip.c.key) && <div>{weatherKinds.get(tip.c.key).map(k => `${iconOf(k)} ${WEATHER_KINDS[k].label}`).join(' · ')}</div>}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-3)', flexWrap: 'wrap', marginTop: 'var(--sp-2)', fontSize: 'var(--fs-2xs)', color: 'var(--text3)' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
          Less
          {SEQ.map((c, i) => <span key={i} title={i === 0 ? '0' : lv.thresholds.length ? `≤ ${lv.thresholds[i - 1]?.toFixed(1) ?? '>' + lv.thresholds[2].toFixed(1)} kWh` : ''}
            style={{ width: 10, height: 10, borderRadius: 2, background: c, border: '0.5px solid var(--border)', display: 'inline-block' }} />)}
          More
        </span>
        {lv.thresholds.length > 0 && <span style={{ fontFamily: 'var(--mono)' }}>quartiles {lv.thresholds.map(t => t.toFixed(1)).join(' / ')} kWh</span>}
        <span><span style={{ display: 'inline-block', width: 10, height: 10, border: '1px dashed var(--text2)', borderRadius: 2, verticalAlign: 'middle', marginRight: 3 }} />partial day</span>
        {(ww.weekday != null || ww.weekend != null) && (
          <span style={{ color: 'var(--text2)' }}>Weekdays <b style={{ fontFamily: 'var(--mono)' }}>{fmt(ww.weekday)}</b> ({ww.nWeekday} d) · Weekend <b style={{ fontFamily: 'var(--mono)' }}>{fmt(ww.weekend)}</b> ({ww.nWeekend} d)</span>
        )}
      </div>
    </div>
  )
}

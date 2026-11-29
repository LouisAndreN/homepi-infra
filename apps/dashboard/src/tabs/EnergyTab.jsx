import { useState, useMemo, useEffect, useRef } from 'react'
import { useStore, DEFAULT_CONTRACT } from '../store/index.jsx'
import { Modal } from '../components/Modal.jsx'
import { CtPolarityGuide } from '../components/CtPolarityGuide.jsx'
import { NilmCalibrationWizard } from '../components/NilmCalibrationWizard.jsx'
import { EnergyCalendar } from '../components/EnergyCalendar.jsx'
import { MonthCalendar } from '../components/MonthCalendar.jsx'
import { RoutinesEditor } from '../components/RoutinesEditor.jsx'
import { useFlux, FLUX } from '../hooks/useInflux.js'
import { useNilmLegs } from '../hooks/useNilmLegs.js'
import { useChartCursor } from '../hooks/useChartCursor.js'
import { useRoutines } from '../hooks/useRoutines.js'
import { useWeather, useForecast } from '../hooks/useWeather.js'
import { useDailyEnergy } from '../hooks/useDailyEnergy.js'
import { ENERGY } from '../config.js'
import { LEG_FIELDS, ctKeyOf, sumLegs } from '../energy/legs.js'
import { dayCost } from '../energy/tariff.js'
import { expandRoutines } from '../energy/routines.js'
import { dayCells, cellRuns, cellIcon, cellLabel, iconOf, WEATHER_KINDS } from '../energy/weather.js'
import { dayFeatures, nearest, similarPrediction } from '../energy/similar.js'
import { buildWeek, mondayOf, WEEKDAYS } from '../energy/week.js'

// Sub-tabs of Energy, in swipe order (App.jsx swipes through them before moving to the next tab)
export const ENERGY_SUB_TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'week', label: 'Week' },
  { key: 'calendar', label: 'Calendar' },
  { key: 'devices', label: 'Per-device' },
]

// Energy tab: live whole-home figures from the NILM pipeline
// (Teensy -> XIAO ESP32-S3 -> MQTT iot/<id>/nilm -> Telegraf -> iot-hot/nilm_readings).
// Every number on this tab comes from InfluxDB. No simulated data.
//
// Energy is integrated in the browser from fixed-width window means
// (1 min for today, 5 min for history): energy = mean W x window length.
// A window with no sample contributes nothing. Flux integral() would draw a
// straight line across a gap and invent the energy of a bridge outage, so it
// is deliberately not used. Coverage is shown instead so a gap stays visible.

const DAY_MIN = 1440

// ─── Small helpers ─────────────────────────────────────────────────────────────
const pad2 = n => String(n).padStart(2, '0')
const dayKeyOf = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
const monthKeyOf = key => key.slice(0, 7)
function midnightOf(d) { const m = new Date(d); m.setHours(0, 0, 0, 0); return m }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x }
const fluxTime = ms => `time(v: "${new Date(ms).toISOString()}")`

const isNum = v => v != null && Number.isFinite(v)
const fmtKwh = (v, digits = 2) => isNum(v) ? `${v.toFixed(digits)} kWh` : '—'
const fmtW = v => !isNum(v) ? '—' : Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(2)} kW` : `${Math.round(v)} W`
const fmtYen = v => isNum(v) ? `¥${Math.round(v).toLocaleString()}` : '—'
const fmtHM = m => `${pad2(Math.floor(m / 60) % 24)}:${pad2(Math.floor(m % 60))}`
const fmtPct = v => isNum(v) ? `${Math.round(v * 100)}%` : '—'

function median(a) {
  if (!a.length) return null
  const s = [...a].sort((x, y) => x - y), k = s.length >> 1
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2
}
function percentile(a, p) {
  if (!a.length) return null
  const s = [...a].sort((x, y) => x - y)
  return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]
}

// ─── Data shaping ──────────────────────────────────────────────────────────────
// Leg logic (calibration state, totals): ../energy/legs.js

// Window means (t = window start) -> one object per local calendar day:
// kwh[i] = energy of slot i, cum[i] = energy before slot i, coverage = filled slots / slots.
function buildDays(points, stepMin, nowMs = Infinity) {
  const slots = DAY_MIN / stepMin
  const days = new Map()
  for (const p of points) {
    const d = new Date(p.t)
    const key = dayKeyOf(d)
    let day = days.get(key)
    if (!day) {
      day = { key, midnight: midnightOf(d).getTime(), step: stepMin,
        kwh: new Array(slots).fill(0), has: new Array(slots).fill(false),
        legKwh: Object.fromEntries(LEG_FIELDS.map(f => [f, 0])) }
      days.set(key, day)
    }
    const i = Math.floor((p.t - day.midnight) / 60000 / stepMin)
    if (i < 0 || i >= slots) continue
    // The window still in progress only counts for the part already elapsed
    const elapsed = Math.max(0, Math.min(1, (nowMs - p.t) / (stepMin * 60000)))
    const h = (stepMin / 60) * elapsed
    day.kwh[i] = p.w * h / 1000
    day.has[i] = true
    for (const f of LEG_FIELDS) if (p.legs[f] != null) day.legKwh[f] += p.legs[f] * h / 1000
  }
  for (const day of days.values()) {
    day.cum = [0]
    for (let i = 0; i < slots; i++) day.cum.push(day.cum[i] + day.kwh[i])
    day.total = day.cum[slots]
    day.filled = day.has.filter(Boolean).length
    day.coverage = day.filled / slots
  }
  return days
}

// Cumulative kWh of a day at minute m (linear inside the slot containing m)
function cumAt(day, m) {
  const n = day.kwh.length, s = day.step
  const i = Math.max(0, Math.min(n, Math.floor(m / s)))
  if (i >= n) return day.cum[n]
  return day.cum[i] + day.kwh[i] * Math.max(0, Math.min(1, (m - i * s) / s))
}

// Tariff (monthly tiers, standing charge): ../energy/tariff.js

// ─── Japan tariff periods ──────────────────────────────────────────────────────
// Based on TEPCO Smart Life plan pattern
const JAPAN_PERIODS = [
  { from:0,  to:8,  label:'夜間 Off-peak', color:'#3B82F6', textColor:'#60A5FA' }, // Blue
  { from:8,  to:13, label:'昼間 Standard', color:'#d4d4d8', textColor:'#e2e4ec' }, // White
  { from:13, to:17, label:'ピーク Peak',   color:'#EF4444', textColor:'#F87171' }, // Red
  { from:17, to:22, label:'昼間 Standard', color:'#d4d4d8', textColor:'#e2e4ec' }, // White
  { from:22, to:24, label:'夜間 Off-peak', color:'#3B82F6', textColor:'#60A5FA' }, // Blue
]

function getCurrentPeriod(){
  const h=new Date().getHours()
  return JAPAN_PERIODS.find(p=>h>=p.from&&h<p.to)||JAPAN_PERIODS[1]
}

// ─── Charts ────────────────────────────────────────────────────────────────────
// Plain SVG on the shared tokens. Series identity: Today = accent solid,
// Yesterday = neutral dashed, Prediction = accent dashed + range band.
// Status colours (ok/danger) are kept for the prediction verdict badge only.
const CW = 600, CPAD = { top: 12, right: 14, bottom: 24, left: 50 }

// Axis scale: step from {1, 2, 2.5, 5} x 10^k giving about 4 intervals,
// so ticks read 0 / 500 / 1000 / 1500 instead of 0 / 625 / 1250.
function niceScale(v, intervals = 4) {
  const raw = Math.max(v, 1e-6) / intervals
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map(k => k * p).find(st => st >= raw)
  const max = Math.ceil(v / step) * step || step
  return { max, ticks: Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step) }
}

// Split [{m,v}] into polylines wherever two samples are more than gapM apart,
// so a data gap renders as a gap instead of a straight line across it.
function toSegments(pts, mx, vy, gapM) {
  const segs = []
  let cur = []
  for (let i = 0; i < pts.length; i++) {
    if (i > 0 && pts[i].m - pts[i - 1].m > gapM) { if (cur.length) segs.push(cur); cur = [] }
    cur.push(`${mx(pts[i].m).toFixed(1)},${vy(pts[i].v).toFixed(1)}`)
  }
  if (cur.length) segs.push(cur)
  return segs.map(s => s.join(' '))
}

function ChartTooltip({ x, rows, title }) {
  if (!rows?.length) return null
  const left = `${(x / CW) * 100}%`
  const flip = x > CW * 0.62
  return (
    <div style={{ position: 'absolute', top: 4, left, transform: flip ? 'translateX(calc(-100% - 10px))' : 'translateX(10px)',
      pointerEvents: 'none', background: 'var(--bg2)', border: '0.5px solid var(--border)', borderRadius: 'var(--r-sm)',
      padding: '6px 8px', fontSize: 'var(--fs-2xs)', color: 'var(--text)', whiteSpace: 'nowrap', boxShadow: 'var(--shadow-3)', zIndex: 2 }}>
      <div style={{ fontFamily: 'var(--mono)', color: 'var(--text3)', marginBottom: 3 }}>{title}</div>
      {rows.map(r => (
        <div key={r.label} style={{ display: 'flex', alignItems: 'center', gap: 6, lineHeight: 1.6 }}>
          <svg width="14" height="6" aria-hidden="true"><line x1="0" y1="3" x2="14" y2="3" stroke={r.stroke} strokeWidth="2" strokeDasharray={r.dash || 'none'} /></svg>
          <span style={{ color: 'var(--text2)' }}>{r.label}</span>
          <span style={{ marginLeft: 'auto', paddingLeft: 10, fontFamily: 'var(--mono)', fontWeight: 700 }}>{r.value}</span>
        </div>
      ))}
    </div>
  )
}

// Minutes of the day <-> pointer, for the charts with a 0..24 h axis (padding P)
function minuteBinding(P) {
  const pw = CW - P.left - P.right
  return [
    e => { const r = e.currentTarget.getBoundingClientRect(); const m = (((e.clientX - r.left) / r.width) * CW - P.left) / pw * DAY_MIN; return m >= 0 && m <= DAY_MIN ? m : null },
    (m, r) => r.left + (P.left + (m / DAY_MIN) * pw) / CW * r.width,
  ]
}

// The cursor line: solid, with a grip at the top that says it can be held and moved
function CursorLine({ x, y0, y1 }) {
  return (
    <g pointerEvents="none">
      <line x1={x} y1={y0} x2={x} y2={y1} stroke="var(--text)" strokeWidth="1.2" opacity="0.85" />
      <rect x={x - 5} y={y0 - 2} width={10} height={12} rx="3" fill="var(--bg2)" stroke="var(--text)" strokeWidth="1" />
      <line x1={x - 2} y1={y0 + 2} x2={x - 2} y2={y0 + 6} stroke="var(--text2)" strokeWidth="0.8" />
      <line x1={x + 2} y1={y0 + 2} x2={x + 2} y2={y0 + 6} stroke="var(--text2)" strokeWidth="0.8" />
    </g>
  )
}

function TimeAxes({ H, yMax, ticks, unit, fmtTick, pad = CPAD }) {
  const pw = CW - pad.left - pad.right, ph = H - pad.top - pad.bottom
  const mx = m => pad.left + (m / DAY_MIN) * pw
  const vy = v => pad.top + (1 - v / yMax) * ph
  return (
    <g>
      {ticks.map((v, i) => (
        <g key={i}>
          <line x1={pad.left} y1={vy(v)} x2={pad.left + pw} y2={vy(v)} stroke="var(--border)" strokeWidth=".5" />
          <text x={pad.left - 5} y={vy(v) + 3} textAnchor="end" fontSize="9" fill="var(--text3)" fontFamily="monospace">{fmtTick(v)}</text>
        </g>
      ))}
      <text x={10} y={pad.top + ph / 2} textAnchor="middle" fontSize="9" fill="var(--text3)" transform={`rotate(-90,10,${pad.top + ph / 2})`}>{unit}</text>
      {[0, 6, 12, 18, 24].map(h => (
        <text key={h} x={mx(h * 60)} y={H - pad.bottom + 18} textAnchor="middle" fontSize="9" fill="var(--text3)" fontFamily="monospace">{h}:00</text>
      ))}
    </g>
  )
}

// Cumulative energy of the day, with its context: the weather hour by hour (strip above the plot), the night
// (shaded, between sunset and sunrise) and the declared routines (lane under the time axis, outlined: declared,
// not measured). Context never changes the curves: it only explains them.
const KPAD = { top: 30, right: 14, bottom: 42, left: 50 }
const ROUTINE = '#9887ef'
const fmtClock = ms => { const d = new Date(ms); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}` }

function CumulativeChart({ todayDay, nowMin, pred, dayMs, weather, forecast, sun, routines, H = 236 }) {
  const P = KPAD
  const { value: hm, pinned, bind, active } = useChartCursor()
  const gestures = bind(...minuteBinding(P))
  const pw = CW - P.left - P.right, ph = H - P.top - P.bottom

  const todayPts = useMemo(() => {
    if (!todayDay) return []
    const end = Math.min(DAY_MIN, Math.floor(nowMin) + 1)
    return Array.from({ length: end + 1 }, (_, m) => ({ m, v: todayDay.cum[m] }))
  }, [todayDay, nowMin])
  // Reference: the similar day that used the least (what was achieved under similar conditions)
  const best = pred?.best || null
  const yPts = useMemo(() => best ? best.cum.map((v, i) => ({ m: i * best.step, v })) : [], [best])
  const bestLabel = best ? `Best similar day (${best.key.slice(5).replace('-', '/')})` : null
  const toM = t => (t - dayMs) / 60000

  const { max: yMax, ticks } = niceScale(Math.max(best?.total || 0, pred?.hi || 0, todayPts.at(-1)?.v || 0, 0.5))
  const mx = m => P.left + (Math.max(0, Math.min(DAY_MIN, m)) / DAY_MIN) * pw
  const vy = v => P.top + (1 - v / yMax) * ph

  const band = pred?.curve?.length > 1
    ? `${pred.curve.map(p => `${mx(p.m)},${vy(p.hi)}`).join(' ')} ${[...pred.curve].reverse().map(p => `${mx(p.m)},${vy(p.lo)}`).join(' ')}`
    : null
  const predLine = pred?.curve?.map(p => `${mx(p.m)},${vy(p.mid)}`).join(' ')
  const curKwh = todayPts.at(-1)?.v
  const rise = sun?.sunrise != null ? toM(sun.sunrise) : null, set = sun?.sunset != null ? toM(sun.sunset) : null
  const laneY = H - 16
  // Weather of the whole day, an icon for every hour: observed, else the JMA forecast (dashed), else a
  // moon for a night hour (sky not observed) or a question mark (no data). Day or night from the sun.
  const isNight = t => { const m = toM(t); return rise != null && set != null ? (m < rise || m >= set) : (m < 360 || m >= 1080) }
  const cells = useMemo(() => dayCells(weather || [], forecast || [], dayMs, isNight), [weather, forecast, dayMs, rise, set]) // eslint-disable-line react-hooks/exhaustive-deps
  const runs = useMemo(() => cellRuns(cells), [cells])
  const hc = hm == null ? null : cells[Math.min(23, Math.floor(hm / 60))]
  const activeRoutines = hm == null ? [] : (routines || []).filter(r => r.instant ? Math.abs(toM(r.start) - hm) <= 10 : toM(r.start) <= hm && hm <= toM(r.end))
  const rows = hm == null ? null : [
    hm <= nowMin && todayDay && { label: 'Today', value: fmtKwh(cumAt(todayDay, hm)), stroke: 'var(--accent)' },
    hm > nowMin && pred && { label: 'Prediction', value: fmtKwh(interpPred(pred.curve, hm)), stroke: 'var(--accent)', dash: '4 3' },
    best && { label: bestLabel, value: fmtKwh(cumAt(best, hm)), stroke: 'var(--text3)', dash: '4 3' },
    hc && { label: `${cellIcon(hc)} ${cellLabel(hc)}`, stroke: 'transparent',
      value: [hc.hour && isNum(hc.hour.temp) && `${hc.hour.temp.toFixed(1)} °C`, hc.hour?.precip > 0 && `${hc.hour.precip.toFixed(1)} mm`, hc.slot?.pop != null && `rain ${hc.slot.pop}%`].filter(Boolean).join(' · ') },
    ...activeRoutines.map(r => ({ label: `${r.detail} (routine)`, value: r.instant ? fmtClock(r.start) : `${fmtClock(r.start)}–${fmtClock(r.end)}`, stroke: ROUTINE })),
  ].filter(Boolean)

  return (
    <div data-no-swipe={active || undefined} style={{ position: 'relative' }}>
      <svg width="100%" viewBox={`0 0 ${CW} ${H}`} style={{ display: 'block', touchAction: 'pan-y', userSelect: 'none', WebkitUserSelect: 'none' }} {...gestures}
        role="img" aria-label={`Cumulative energy today ${fmtKwh(curKwh)}${best ? `, best similar day ${fmtKwh(best.total)}` : ''}`}>
        {/* Night: before sunrise and after sunset */}
        {rise != null && rise > 0 && <rect x={mx(0)} y={P.top} width={mx(rise) - mx(0)} height={ph} fill="var(--text3)" opacity="0.08" />}
        {set != null && set < DAY_MIN && <rect x={mx(set)} y={P.top} width={mx(DAY_MIN) - mx(set)} height={ph} fill="var(--text3)" opacity="0.08" />}
        <TimeAxes H={H} yMax={yMax} ticks={ticks} unit="kWh" fmtTick={v => v.toFixed(yMax < 5 ? 1 : 0)} pad={P} />
        {[[rise, '🌅', sun?.sunrise, 'Sunrise'], [set, '🌇', sun?.sunset, 'Sunset']].map(([m, icon, t, label]) => m != null && m >= 0 && m <= DAY_MIN && (
          <g key={label}>
            <line x1={mx(m)} y1={P.top} x2={mx(m)} y2={P.top + ph} stroke="#d28e05" strokeWidth="0.8" strokeDasharray="2 3" opacity="0.7" />
            {/* the icon in the middle of the line, its time just under it, on the line */}
            <rect x={mx(m) - 15} y={P.top + ph / 2 - 13} width={30} height={30} rx="6" fill="var(--bg)" opacity="0.85" />
            <text x={mx(m)} y={P.top + ph / 2 + 2} textAnchor="middle" fontSize="13">{icon}<title>{`${label} ${fmtClock(t)}`}</title></text>
            <text x={mx(m)} y={P.top + ph / 2 + 14} textAnchor="middle" fontSize="8" fill="var(--text2)" fontFamily="monospace">{fmtClock(t)}</text>
          </g>
        ))}
        {/* Weather strip over the whole day, its run boundaries drawn through the plot. Forecast runs dashed,
            night or unknown runs dimmed. */}
        <line x1={P.left} y1={P.top - 4} x2={P.left + pw} y2={P.top - 4} stroke="var(--border)" strokeWidth=".5" />
        {runs.map((r, i) => {
          const x0 = mx(r.m0), x1 = mx(r.m1), c = r.cells[0]
          const label = `${cellLabel(c)} ${fmtHM(r.m0)}–${fmtHM(r.m1)}${r.src === 'fc' ? ` · rain ${[...new Set(r.cells.map(x => x.slot?.pop ?? '–'))].join('/')}% (JMA)` : ''}`
          return (
            <g key={i}>
              {i > 0 && <line x1={x0} y1={P.top - 24} x2={x0} y2={P.top + ph} stroke="var(--text3)" strokeWidth=".6" strokeDasharray="1 3" opacity="0.6" />}
              {r.src === 'fc' && <rect x={x0 + 1} y={P.top - 25} width={Math.max(0, x1 - x0 - 2)} height={20} rx="4" fill="none" stroke="var(--accent)" strokeWidth="1" strokeDasharray="3 3" opacity="0.6" />}
              {x1 - x0 >= 14 && <text x={(x0 + x1) / 2} y={P.top - 10} textAnchor="middle" fontSize="12" opacity={r.src === 'obs' ? 1 : r.src === 'fc' ? 0.85 : 0.55}>
                {cellIcon(c)}<title>{label}</title></text>}
            </g>
          )
        })}
        {/* Routines: instants as a dashed line through the plot, intervals as an outlined bar in the lane */}
        {(routines || []).map(r => {
          const m0 = toM(r.start), m1 = toM(r.end)
          if (m1 < 0 || m0 > DAY_MIN) return null
          if (r.instant) return (
            <g key={r.id}>
              <line x1={mx(m0)} y1={P.top} x2={mx(m0)} y2={laneY + 8} stroke={ROUTINE} strokeWidth="1" strokeDasharray="3 3" opacity="0.7" />
              <path d={`M${mx(m0)},${laneY} l4,4 l-4,4 l-4,-4 z`} fill={ROUTINE}><title>{`${r.detail} ${fmtClock(r.start)} (declared)`}</title></path>
            </g>
          )
          const x0 = mx(m0), x1 = mx(m1)
          return (
            <g key={r.id}>
              {m0 >= 0 && <line x1={x0} y1={P.top} x2={x0} y2={laneY} stroke={ROUTINE} strokeWidth="1" strokeDasharray="3 3" opacity="0.55" />}
              {m1 <= DAY_MIN && <line x1={x1} y1={P.top} x2={x1} y2={laneY} stroke={ROUTINE} strokeWidth="1" strokeDasharray="3 3" opacity="0.55" />}
              <rect x={x0} y={laneY} width={Math.max(2, x1 - x0)} height={8} rx="2" fill={ROUTINE} fillOpacity="0.15" stroke={ROUTINE} strokeWidth="1.2">
                <title>{`${r.detail} ${fmtClock(r.start)}–${fmtClock(r.end)} (declared)`}</title></rect>
              {x1 - x0 > 46 && <text x={x0 + 4} y={laneY + 6.5} fontSize="7" fill="var(--text2)">{r.detail.slice(0, Math.floor((x1 - x0 - 8) / 4))}</text>}
            </g>
          )
        })}
        {band && <polygon points={band} fill="var(--accent-soft)" opacity="0.6" />}
        {yPts.length > 1 && <polyline points={yPts.map(p => `${mx(p.m)},${vy(p.v)}`).join(' ')} fill="none" stroke="var(--text3)" strokeWidth="1.5" strokeDasharray="5 4" opacity="0.7" />}
        {todayPts.length > 1 && <polyline points={todayPts.map(p => `${mx(p.m)},${vy(p.v)}`).join(' ')} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
        {predLine && <polyline points={predLine} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeDasharray="6 4" opacity="0.8" />}
        {isNum(curKwh) && <circle cx={mx(nowMin)} cy={vy(curKwh)} r="4" fill="var(--accent)" stroke="var(--bg)" strokeWidth="2" />}
        {pred && <circle cx={mx(DAY_MIN)} cy={vy(pred.total)} r="4" fill="var(--bg)" stroke="var(--accent)" strokeWidth="2" />}
        {hm != null && (pinned ? <CursorLine x={mx(hm)} y0={P.top} y1={P.top + ph} />
          : <line x1={mx(hm)} y1={P.top} x2={mx(hm)} y2={P.top + ph} stroke="var(--text2)" strokeWidth="0.8" strokeDasharray="3 2" pointerEvents="none" />)}
      </svg>
      {hm != null && <ChartTooltip x={mx(hm)} title={fmtHM(hm)} rows={rows} />}
    </div>
  )
}

function interpPred(curve, m) {
  if (!curve?.length) return null
  if (m <= curve[0].m) return curve[0].mid
  for (let i = 1; i < curve.length; i++) {
    if (m <= curve[i].m) {
      const a = curve[i - 1], b = curve[i], f = (m - a.m) / ((b.m - a.m) || 1)
      return a.mid + (b.mid - a.mid) * f
    }
  }
  return curve.at(-1).mid
}

// This week (Monday first) next to the same weekday of last week: last week = dashed outline (as in the
// cumulative chart), this week = solid, today = the part so far plus the prediction as a dashed outline.
// The weather of each day sits under its label.
const WPAD = { top: 12, right: 14, bottom: 46, left: 50 }
function WeekChart({ week, pred, weatherKinds, H = 200 }) {
  const P = WPAD
  const pw = CW - P.left - P.right, ph = H - P.top - P.bottom
  // Cursor on a day (same gestures as every chart): its value is the day index 0..6
  const { value: hi, bind, active } = useChartCursor()
  const gestures = bind(
    e => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.floor((((e.clientX - r.left) / r.width) * CW - P.left) / (pw / 7)); return i >= 0 && i < 7 ? i : null },
    (i, r) => r.left + (P.left + (i + 0.5) * (pw / 7)) / CW * r.width)
  const { max: yMax, ticks } = niceScale(Math.max(...week.days.flatMap(d => [d.kwh || 0, d.prevKwh || 0]), pred?.total || 0, 0.5), 3)
  const slot = pw / 7, bw = Math.min(26, (slot - 10) / 2)
  const vy = v => P.top + (1 - v / yMax) * ph
  const base = P.top + ph
  const barPath = (x, v, w) => {
    const y = vy(v), h = Math.max(0, base - y), r = Math.min(4, h / 2, w / 2)
    return h > 0 ? `M${x},${base} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${base} Z` : null
  }
  const d = hi != null ? week.days[hi] : null

  return (
    <div data-no-swipe={active || undefined} style={{ position: 'relative' }}>
      <svg width="100%" viewBox={`0 0 ${CW} ${H}`} style={{ display: 'block', touchAction: 'pan-y', userSelect: 'none', WebkitUserSelect: 'none' }} role="img"
        aria-label={`Daily energy this week, ${fmtKwh(week.thisSoFar)} so far; last week ${fmtKwh(week.lastFull)}`} {...gestures}>
        {ticks.map((v, i) => (
          <g key={i}>
            <line x1={P.left} y1={vy(v)} x2={P.left + pw} y2={vy(v)} stroke="var(--border)" strokeWidth=".5" />
            <text x={P.left - 5} y={vy(v) + 3} textAnchor="end" fontSize="9" fill="var(--text3)" fontFamily="monospace">{v.toFixed(yMax < 5 ? 1 : 0)}</text>
          </g>
        ))}
        <text x={10} y={P.top + ph / 2} textAnchor="middle" fontSize="9" fill="var(--text3)" transform={`rotate(-90,10,${P.top + ph / 2})`}>kWh</text>
        {week.days.map((day, i) => {
          const cx = P.left + i * slot + slot / 2
          const xPrev = cx - bw - 1, xCur = cx + 1
          const prevP = isNum(day.prevKwh) ? barPath(xPrev, day.prevKwh, bw) : null
          const curP = isNum(day.kwh) ? barPath(xCur, day.kwh, bw) : null
          const lowCur = day.coverage < ENERGY.minCoverage, lowPrev = day.prevCoverage < ENERGY.minCoverage
          const kinds = weatherKinds?.get(day.key) || []
          return (
            <g key={day.key}>
              <rect x={P.left + i * slot} y={P.top} width={slot} height={H - P.top} fill={hi === i ? 'var(--bg2)' : 'transparent'} />
              {prevP && <path d={prevP} fill="none" stroke="var(--text3)" strokeWidth="1.3" strokeDasharray="4 3" opacity={lowPrev ? 0.5 : 0.9} />}
              {curP && <path d={curP} fill="var(--accent)" opacity={day.partial ? 0.55 : lowCur ? 0.6 : 1} />}
              {day.partial && pred && pred.total > (day.kwh || 0) && (
                <rect x={xCur} y={vy(pred.total)} width={bw} height={Math.max(0, vy(day.kwh || 0) - vy(pred.total))} rx="2"
                  fill="none" stroke="var(--accent)" strokeWidth="1.3" strokeDasharray="4 3" />
              )}
              <text x={cx} y={base + 13} textAnchor="middle" fontSize="9" fontWeight={day.partial ? 700 : 400} fill={day.partial ? 'var(--text)' : 'var(--text3)'} fontFamily="monospace">
                {day.partial ? 'Today' : day.label}</text>
              <text x={cx} y={base + 24} textAnchor="middle" fontSize="8" fill="var(--text3)" fontFamily="monospace">{day.date}</text>
              <text x={cx} y={base + 38} textAnchor="middle" fontSize="11">{kinds.map(k => iconOf(k)).join('')}</text>
            </g>
          )
        })}
        <line x1={P.left} y1={base} x2={P.left + pw} y2={base} stroke="var(--border)" strokeWidth="1" />
      </svg>
      {d && (
        <ChartTooltip x={P.left + hi * slot + slot / 2} title={`${d.label} ${d.date}${d.partial ? ' · so far' : ''}`} rows={[
          !d.future && { label: 'This week', value: isNum(d.kwh) ? `${fmtKwh(d.kwh)} · ${fmtPct(d.coverage)}` : 'no data', stroke: 'var(--accent)' },
          d.partial && pred && { label: 'Prediction', value: fmtKwh(pred.total), stroke: 'var(--accent)', dash: '4 3' },
          { label: `Last week (${d.prevKey.slice(5).replace('-', '/')})`, value: isNum(d.prevKwh) ? `${fmtKwh(d.prevKwh)} · ${fmtPct(d.prevCoverage)}` : 'no data', stroke: 'var(--text3)', dash: '4 3' },
          (weatherKinds?.get(d.key) || []).length > 0 && { label: weatherKinds.get(d.key).map(k => `${iconOf(k)} ${WEATHER_KINDS[k].label}`).join(' · '), value: '', stroke: 'transparent' },
        ].filter(Boolean)} />
      )}
    </div>
  )
}

// ─── 24h Japan tariff timeline ─────────────────────────────────────────────────
function PeakTimeline24h(){
  const now=new Date()
  const currentHour=now.getHours()+now.getMinutes()/60
  const curPeriod=getCurrentPeriod()

  return(
    <div className="hp-card" style={{marginBottom:'var(--sp-3)'}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'var(--sp-3)'}}>
        <div className="hp-eyebrow">24h Tariff · Japan</div>
        <div style={{fontSize:'var(--fs-sm)',fontWeight:700,color:curPeriod.textColor}}>
          {curPeriod.label} · Now
        </div>
      </div>

      {/* Hour bars */}
      <div style={{display:'flex',height:28,borderRadius:'var(--r-sm)',overflow:'hidden',gap:1,marginBottom:'var(--sp-2)'}}>
        {Array.from({length:24},(_,h)=>{
          const period=JAPAN_PERIODS.find(p=>h>=p.from&&h<p.to)
          const isCurrent=h===Math.floor(currentHour)
          return(
            <div key={h} title={`${h}:00 — ${period?.label}`}
              style={{flex:1,background:period?.color||'#565c72',opacity:isCurrent?1:0.45,outline:isCurrent?`2px solid white`:'none',position:'relative',zIndex:isCurrent?1:0}}/>
          )
        })}
      </div>

      {/* X labels */}
      <div style={{display:'flex',justifyContent:'space-between',marginBottom:8}}>
        {[0,6,12,18,23].map(h=><span key={h} style={{fontSize:9,color:'var(--text3)',fontFamily:'monospace'}}>{h}:00</span>)}
      </div>

      {/* Legend */}
      <div style={{display:'flex',gap:14,flexWrap:'wrap'}}>
        {[['#3B82F6','夜間 Off-peak','22:00–08:00'],['#d4d4d8','昼間 Standard','08:00–13:00, 17:00–22:00'],['#EF4444','ピーク Peak','13:00–17:00']].map(([c,l,t])=>(
          <span key={l} style={{display:'flex',alignItems:'center',gap:5,fontSize:10,color:'var(--text2)'}}>
            <span style={{width:10,height:10,borderRadius:2,background:c,display:'inline-block',flexShrink:0}}/>
            <span>{l}</span>
            <span style={{color:'var(--text3)'}}>({t})</span>
          </span>
        ))}
      </div>
    </div>
  )
}

// ─── Contract editor modal ─────────────────────────────────────────────────────
function ContractModal({contract,onSave,onCancel}){
  const [form,setForm]=useState(JSON.parse(JSON.stringify(contract||{
    name:'',validFrom:new Date().toISOString().slice(0,10),currency:'JPY',
    scope:{type:'global',id:null},
    utilities:{
      electricity:{enabled:true,standingChargePerDay:50,
        tiers:[{id:`t${Date.now()}`,label:'Tier 1',from:0,to:null,ratePerKwh:31}],
        peakSchedule:[]},
      water:{enabled:false,ratePerM3:300,standingChargePerDay:0},
      gas:{enabled:false,ratePerM3:120,standingChargePerDay:0},
    }
  })))

  const mkTierId=()=>`t${Date.now()}`
  const S={width:'100%',padding:'var(--sp-2) var(--sp-3)',borderRadius:'var(--r-sm)',border:'0.5px solid var(--border)',background:'var(--bg3)',color:'var(--text)',fontSize:'var(--fs-sm)',fontFamily:'var(--mono)',outline:'none'}
  const el=form.utilities.electricity

  return(
    <Modal onClose={onCancel}>
      <div className="hp-card hp-card--elevated" style={{boxShadow:'var(--shadow-3)',padding:'var(--sp-5)',width:'min(500px,100%)',maxHeight:'88vh',overflow:'auto'}}>
        <div style={{fontSize:'var(--fs-md)',fontWeight:700,marginBottom:'var(--sp-4)'}}>Edit Contract</div>
        <PeakTimeline24h />
        <div style={{fontSize:'var(--fs-2xs)',color:'var(--text3)',margin:'calc(-1 * var(--sp-2)) 0 var(--sp-4)'}}>
          Reference pattern only: costs use the contract tiers below, not these periods.
        </div>

        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'var(--sp-2)',marginBottom:'var(--sp-4)'}}>
          <div><div style={{fontSize:'var(--fs-2xs)',color:'var(--text3)',marginBottom:3}}>Name</div>
            <input style={S} value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))} placeholder="e.g. TEPCO Standard"/></div>
          <div><div style={{fontSize:'var(--fs-2xs)',color:'var(--text3)',marginBottom:3}}>Valid from</div>
            <input type="date" style={S} value={form.validFrom} onChange={e=>setForm(f=>({...f,validFrom:e.target.value}))}/></div>
        </div>

        {/* Electricity section */}
        <div style={{marginBottom:'var(--sp-4)'}}>
          <div style={{fontSize:'var(--fs-sm)',fontWeight:700,color:'var(--warn)',marginBottom:'var(--sp-3)'}}>⚡ Electricity</div>
          <div style={{marginBottom:'var(--sp-2)'}}>
            <div style={{fontSize:'var(--fs-2xs)',color:'var(--text3)',marginBottom:3}}>Standing charge / day (¥)</div>
            <input type="number" style={{...S,width:120}} value={el.standingChargePerDay} onChange={e=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,standingChargePerDay:parseFloat(e.target.value)||0}}}))}/>
          </div>
          <div style={{fontSize:'var(--fs-2xs)',color:'var(--text3)',marginBottom:'var(--sp-2)'}}>Consumption tiers</div>
          {el.tiers.map((tier,i)=>(
            <div key={tier.id} style={{display:'grid',gridTemplateColumns:'1fr 55px 55px 70px 24px',gap:4,marginBottom:'var(--sp-1)'}}>
              <input style={{...S,fontSize:'var(--fs-xs)'}} value={tier.label} onChange={e=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,tiers:f.utilities.electricity.tiers.map((t,j)=>j===i?{...t,label:e.target.value}:t)}}}))} placeholder="Label"/>
              <input type="number" style={{...S,fontSize:'var(--fs-xs)'}} value={tier.from} onChange={e=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,tiers:f.utilities.electricity.tiers.map((t,j)=>j===i?{...t,from:parseFloat(e.target.value)||0}:t)}}}))}/>
              <input type="number" style={{...S,fontSize:'var(--fs-xs)'}} value={tier.to??''} onChange={e=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,tiers:f.utilities.electricity.tiers.map((t,j)=>j===i?{...t,to:e.target.value===''?null:parseFloat(e.target.value)}:t)}}}))} placeholder="∞"/>
              <input type="number" step="0.01" style={{...S,fontSize:'var(--fs-xs)'}} value={tier.ratePerKwh} onChange={e=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,tiers:f.utilities.electricity.tiers.map((t,j)=>j===i?{...t,ratePerKwh:parseFloat(e.target.value)||0}:t)}}}))} placeholder="¥/kWh"/>
              {el.tiers.length>1&&<button onClick={()=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,tiers:f.utilities.electricity.tiers.filter((_,j)=>j!==i)}}}))} className="hp-focus-visible" style={{background:'none',border:'none',color:'var(--danger)',cursor:'pointer',fontSize:'var(--fs-base)'}}>✕</button>}
            </div>
          ))}
          <button onClick={()=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,tiers:[...f.utilities.electricity.tiers,{id:mkTierId(),label:`Tier ${f.utilities.electricity.tiers.length+1}`,from:f.utilities.electricity.tiers.at(-1)?.to||0,to:null,ratePerKwh:31}]}}}))}
            className="hp-focus-visible" style={{fontSize:'var(--fs-xs)',fontWeight:600,color:'var(--text3)',background:'none',border:'none',cursor:'pointer',marginBottom:'var(--sp-3)'}}>+ Add tier</button>
        </div>

        <div style={{display:'flex',gap:'var(--sp-2)'}}>
          <button className="hp-focus-visible" style={{flex:1,padding:'var(--sp-3) 0',borderRadius:'var(--r-sm)',border:'0.5px solid var(--border)',background:'var(--bg2)',color:'var(--text2)',cursor:'pointer',fontSize:'var(--fs-sm)'}} onClick={onCancel}>Cancel</button>
          <button className="hp-focus-visible" style={{flex:2,padding:'var(--sp-3) 0',borderRadius:'var(--r-sm)',border:'none',background:'var(--accent-vivid)',color:'#fff',cursor:'pointer',fontSize:'var(--fs-sm)',fontWeight:700}} onClick={()=>onSave(form)}>Save</button>
        </div>
      </div>
    </Modal>
  )
}


// ─── UI atoms ──────────────────────────────────────────────────────────────────
// Pace KPIs (v1.10.0): read left to right as pace -> energy used -> the day's limit.
// The limit is the prediction from the similar days; the pace is compared with what those days drew
// at this hour, so a heater at 7 am is not compared with a quiet 3 am.
const PACE_TOL = 0.2 // within ±20 % of the similar days' pace counts as on pace

function Meter({ frac, mark, color, label }) {
  const f = Math.max(0, Math.min(1, frac ?? 0))
  return (
    <div role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((frac ?? 0) * 100)} aria-label={label}
      style={{ position: 'relative', height: 8, borderRadius: 4, background: 'var(--bg3)', marginTop: 'var(--sp-2)' }}>
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${f * 100}%`, borderRadius: 4, background: color, transition: 'width .4s var(--ease)' }} />
      {mark != null && mark >= 0 && mark <= 1 && (
        <div title="where the similar days were at this hour" style={{ position: 'absolute', left: `calc(${mark * 100}% - 1px)`, top: -3, bottom: -3, width: 2, borderRadius: 1, background: 'var(--text)' }} />
      )}
    </div>
  )
}

function PaceCard({ liveW, expectedW, stale, legSub }) {
  const ratio = isNum(liveW) && isNum(expectedW) && expectedW > 0 ? liveW / expectedW : null
  const state = ratio == null ? null : ratio > 1 + PACE_TOL ? 'above' : ratio < 1 - PACE_TOL ? 'below' : 'on'
  const color = { above: 'var(--warn)', on: 'var(--accent)', below: 'var(--ok)' }[state] || 'var(--text3)'
  const word = { above: 'faster than similar days', on: 'on pace', below: 'slower than similar days' }[state]
  return (
    <div className="hp-card" style={{ padding: 'var(--sp-3)' }}>
      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginBottom: 'var(--sp-1)' }}>⚡ Current pace</div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 'var(--fs-md)', fontFamily: 'var(--mono)', fontWeight: 700 }}>{fmtW(liveW)}</span>
        {state && <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color }}>{state === 'above' ? '▲' : state === 'below' ? '▼' : '●'} {word}</span>}
      </div>
      {/* meter: full scale = 2 × the similar days' pace, the tick = their pace */}
      <Meter frac={ratio != null ? ratio / 2 : null} mark={ratio != null ? 0.5 : null} color={color} label="Current load against the similar days' pace" />
      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 'var(--sp-1)' }}>
        {stale ? 'no recent sample' : isNum(expectedW) ? `similar days at this hour: ${fmtW(expectedW)} · ${legSub}` : `30 s mean · ${legSub}`}
      </div>
    </div>
  )
}

function SoFarCard({ todayKwh, pred, expectedSoFar, costToday, coverage }) {
  const frac = pred && pred.total > 0 && isNum(todayKwh) ? todayKwh / pred.total : null
  const mark = pred && pred.total > 0 && isNum(expectedSoFar) ? expectedSoFar / pred.total : null
  const ahead = frac != null && mark != null && frac > mark * (1 + PACE_TOL / 2)
  return (
    <div className="hp-card" style={{ padding: 'var(--sp-3)' }}>
      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginBottom: 'var(--sp-1)' }}>📊 Used today</div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 'var(--fs-md)', fontFamily: 'var(--mono)', fontWeight: 700 }}>{fmtKwh(todayKwh)}</span>
        {frac != null && <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text2)' }}>{Math.round(frac * 100)}% of the day's limit</span>}
      </div>
      <Meter frac={frac} mark={mark} color={ahead ? 'var(--warn)' : 'var(--accent)'} label="Energy used today against the predicted limit" />
      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 'var(--sp-1)' }}>
        {mark != null ? `similar days had used ${Math.round(mark * 100)}% by now · ` : ''}{fmtYen(costToday)} · coverage {fmtPct(coverage)}
      </div>
    </div>
  )
}

function LimitCard({ pred, todayKwh, nowMin, costPred, verdict, loading }) {
  const leftKwh = pred && isNum(todayKwh) ? pred.total - todayKwh : null
  const leftH = Math.max(0.25, (DAY_MIN - nowMin) / 60)
  return (
    <div className="hp-card" style={{ padding: 'var(--sp-3)', borderColor: verdict?.kind === 'above' ? 'var(--warn)' : undefined }}>
      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginBottom: 'var(--sp-1)' }}>🎯 Day limit (prediction)</div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 'var(--fs-md)', fontFamily: 'var(--mono)', fontWeight: 700 }}>{pred ? `≤ ${fmtKwh(pred.total)}` : '—'}</span>
        {pred && <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text2)' }}>{fmtYen(costPred)}</span>}
      </div>
      {pred ? <>
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text2)', marginTop: 'var(--sp-2)' }}>
          {leftKwh > 0 ? <>Left for today <b style={{ fontFamily: 'var(--mono)', color: 'var(--text)' }}>{fmtKwh(leftKwh, 1)}</b> · about {fmtW(leftKwh / leftH * 1000)} on average until midnight</>
            : <b style={{ color: 'var(--warn)' }}>Limit already reached</b>}
        </div>
        {verdict && <div style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--sp-1)', color: verdict.color, fontWeight: 600 }}>{verdict.icon} {verdict.text}</div>}
        <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', marginTop: 'var(--sp-1)' }}>
          range {fmtKwh(pred.lo, 1)}–{fmtKwh(pred.hi, 1)} · {pred.n} similar day{pred.n > 1 ? 's' : ''} (weather, routines, weekday, energy so far)
        </div>
      </> : <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 2 }}>{loading ? 'loading history…' : 'not enough history yet'}</div>}
    </div>
  )
}

function Legend({ items }) {
  return (
    <div style={{ display: 'flex', gap: 'var(--sp-3)', fontSize: 'var(--fs-2xs)', color: 'var(--text3)', flexWrap: 'wrap' }}>
      {items.map(it => (
        <span key={it.label} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {it.swatch ? it.swatch : it.band
            ? <span style={{ width: 16, height: 8, background: 'var(--accent-soft)', display: 'inline-block', borderRadius: 2 }} />
            : <svg width="20" height="6" aria-hidden="true"><line x1="0" y1="3" x2="20" y2="3" stroke={it.stroke} strokeWidth="2" strokeDasharray={it.dash || 'none'} /></svg>}
          {it.label}
        </span>
      ))}
    </div>
  )
}

function Section({ title, right, children, last }) {
  return (
    <div style={{ padding: 'var(--sp-3) var(--sp-4)', borderBottom: last ? 'none' : '0.5px solid var(--border)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--sp-2)', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', fontWeight: 600 }}>{title}</div>
        {right}
      </div>
      {children}
    </div>
  )
}

function LiveDot({ stale }) {
  return <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', display: 'inline-block', flexShrink: 0,
    background: stale ? 'var(--danger)' : 'var(--ok)' }} />
}

// ─── Main EnergyTab ────────────────────────────────────────────────────────────
// ─── Calendar sub-tab: the month (energy, cost, weather per day), then the year ───
function CalendarPanel({ legs, contract }) {
  const energy = useDailyEnergy(legs)
  const weather = useWeather(372, { fields: ['code'], interval: 30 * 60000 })
  return (
    <div style={{ flex: 1, overflow: 'auto' }}>
      {(energy.error || weather.error) && (
        <div role="alert" style={{ margin: 'var(--sp-2) var(--sp-4) 0', fontSize: 'var(--fs-xs)', color: 'var(--danger)', fontFamily: 'var(--mono)' }}>
          ⚠ {[energy.error && `energy: ${energy.error}`, weather.error && `weather: ${weather.error}`].filter(Boolean).join(' · ')}
        </div>
      )}
      <Section title="Month">
        <MonthCalendar energy={energy} weatherKinds={weather.kinds} contract={contract} minCoverage={ENERGY.minCoverage} />
      </Section>
      <Section title="Year · daily energy">
        <EnergyCalendar energy={energy} weatherKinds={weather.kinds} />
      </Section>
      <Section title="Data source" last>
        <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', lineHeight: 1.7 }}>
          Energy: NILM daily totals (live readings for 30 days, then the daily archive). Weather: observed by JMA AMeDAS (出典: 気象庁),
          nearest stations picked on the Pi (the location is never sent), hourly, archived one year{weather.hours.length ? ` · ${weather.kinds.size} day${weather.kinds.size === 1 ? '' : 's'} with weather` : ' · no weather data yet'}.
          A day shows every weather that lasted 2 hours or more (1 hour for rain or snow). Sunny, partly cloudy and cloudy come from
          the measured sunshine, so they exist in daytime only; snow is rain at 1.5 °C or below.
        </div>
      </Section>
    </div>
  )
}

// sub / onSub: the sub-tab index lives in App.jsx, which swipes through the sub-tabs before changing tab
export function EnergyTab({ sub = 0, onSub = () => {} }) {
  const { activeContract, addContract, updateContract } = useStore()
  const [editingContract, setEditingContract] = useState(null)
  const subTab = ENERGY_SUB_TABS[Math.max(0, Math.min(ENERGY_SUB_TABS.length - 1, sub))].key
  // The calendar reads a year of data: mounted the first time it is shown, then kept
  const [calendarSeen, setCalendarSeen] = useState(false)
  useEffect(() => { if (subTab === 'calendar') setCalendarSeen(true) }, [subTab])
  const [showCtGuide, setShowCtGuide] = useState(false)
  const [showCalib, setShowCalib] = useState(false)
  const [editRoutines, setEditRoutines] = useState(false)
  const { legs, calibration, setCalibration, error: calibError } = useNilmLegs()
  const [routines, setRoutines] = useRoutines()

  // Clock: drives "now" markers and the midnight rollover of the queries
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t) }, [])
  const today = midnightOf(new Date(now))
  const todayMs = today.getTime()
  const todayKey = dayKeyOf(today)
  const nowMin = Math.min(DAY_MIN, (now - todayMs) / 60000)
  // History: the pool of days for the similar-day prediction, the month so far (tier of today's cost) and
  // last week from Monday
  const histStartMs = Math.min(addDays(today, -ENERGY.similarPoolDays).getTime(),
    new Date(today.getFullYear(), today.getMonth(), 1).getTime(), addDays(mondayOf(now), -7).getTime())

  // ── Queries (all through nginx, read-only token on iot-hot)
  const qLive = useMemo(() => FLUX.nilmPower('-2m', 'now()', null), [])
  const qToday = useMemo(() => FLUX.nilmPower(fluxTime(todayMs), 'now()', '1m'), [todayMs])
  const qHist = useMemo(() => FLUX.nilmPower(fluxTime(histStartMs), fluxTime(todayMs), '5m'), [histStartMs, todayMs])
  const live = useFlux(qLive, 5000)
  const tday = useFlux(qToday, 60000)
  const hist = useFlux(qHist, 15 * 60000)
  const errors = [live.error && `live: ${live.error}`, tday.error && `today: ${tday.error}`, hist.error && `history: ${hist.error}`].filter(Boolean)

  // ── Live power: mean of the last 30 s of raw samples
  const livePts = useMemo(() => sumLegs(live.data, legs), [live.data, legs])
  const tdayPts = useMemo(() => sumLegs(tday.data, legs), [tday.data, legs])
  const lastT = livePts.at(-1)?.t ?? null
  const ageS = lastT != null ? Math.max(0, (now - lastT) / 1000) : null
  const stale = ageS == null || ageS > ENERGY.staleAfterS
  const recent = lastT != null ? livePts.filter(p => p.t >= lastT - 30000) : []
  const mean = (arr, f) => arr.length ? arr.reduce((s, p) => s + f(p), 0) / arr.length : null
  const liveW = stale ? null : mean(recent, p => p.w)
  const liveLegs = Object.fromEntries(LEG_FIELDS.map(f => { const r = recent.filter(p => p.legs[f] != null); return [f, stale || !r.length ? null : mean(r, p => p.legs[f])] }))
  const rateHz = livePts.length > 1 ? (livePts.length - 1) / ((livePts.at(-1).t - livePts[0].t) / 1000) : null

  // ── Today (1 min windows)
  const todayDay = useMemo(() => buildDays(tdayPts, 1, now).get(todayKey) || null, [tdayPts, todayKey, now])
  const todayKwh = todayDay?.total ?? (tday.loading ? null : 0)
  const todayCoverage = todayDay ? todayDay.filled / Math.max(1, Math.ceil(nowMin)) : null

  // ── CT polarity: per leg, over the last windowMin of 1-min means
  const polarity = useMemo(() => {
    const cfg = ENERGY.polarity, out = {}
    const recentMin = tdayPts.filter(p => p.t >= now - cfg.windowMin * 60000)
    for (const l of legs) {
      const v = recentMin.map(p => p.legs[l.field]).filter(x => x != null)
      if (cfg.hasGeneration || v.length < cfg.windowMin * 0.6) { out[l.field] = { state: 'unknown', meanW: null, windowMin: cfg.windowMin }; continue }
      const meanW = v.reduce((a, b) => a + b, 0) / v.length
      const negFrac = v.filter(x => x < -cfg.minW).length / v.length
      const state = meanW < -cfg.minW && negFrac >= cfg.minNegFrac ? 'reversed' : Math.abs(meanW) < cfg.minW ? 'unknown' : 'ok'
      out[l.field] = { state, meanW, windowMin: cfg.windowMin }
    }
    return out
  }, [tdayPts, now, legs])
  const reversedLegs = legs.filter(l => polarity[l.field]?.state === 'reversed')

  // ── History (5 min windows): yesterday, reference days, month to date
  const histDays = useMemo(() => buildDays(sumLegs(hist.data, legs), 5), [hist.data, legs])
  const yesterday = histDays.get(dayKeyOf(addDays(today, -1))) || null
  // Prediction from the most similar past days (energy/similar.js): weekday or weekend, declared routines,
  // rain, sunshine and temperature (observed; the JMA forecast for the rest of today) and the energy used
  // so far. Today so far + the median of what those days still used; band = their min..max; reference
  // curve = the one of them that used the least.
  const weather = useWeather(ENERGY.similarPoolDays + 1)
  const forecast = useForecast(todayMs)
  const daylightOf = key => { const s = weather.sun.get(key); return t => s ? Math.max(0, Math.min(t + 3600e3, s.sunset) - Math.max(t, s.sunrise)) / 60000 : 0 }
  const routineIdsOn = dayMs => [...new Set(expandRoutines(routines, dayMs, dayMs + DAY_MIN * 60000 - 1)
    .filter(o => o.start >= dayMs && o.start < dayMs + DAY_MIN * 60000).map(o => o.id.split('@')[0]))]
  const nowBucket = Math.floor(nowMin / 5)
  const similar = useMemo(() => {
    const isWeekend = ms => [0, 6].includes(new Date(ms).getDay())
    const todayF = dayFeatures({ dayMs: todayMs, weekend: isWeekend(todayMs), routineIds: routineIdsOn(todayMs), hours: weather.hours,
      slots: forecast.slots, nowMs: now, tempUptoMs: now, daylight: daylightOf(todayKey) })
    const cands = []
    for (let i = 1; i <= ENERGY.similarPoolDays; i++) {
      const d = histDays.get(dayKeyOf(addDays(today, -i)))
      if (!d || d.coverage < ENERGY.minCoverage) continue
      cands.push({ day: d, soFar: cumAt(d, nowMin), f: dayFeatures({ dayMs: d.midnight, weekend: isWeekend(d.midnight), routineIds: routineIdsOn(d.midnight),
        hours: weather.hours, tempUptoMs: d.midnight + nowMin * 60000 }) })
    }
    return nearest(todayF, todayKwh, cands, ENERGY.similarDays)
  }, [histDays, weather.hours, forecast.slots, routines, todayKey, nowBucket, todayKwh]) // eslint-disable-line react-hooks/exhaustive-deps
  const pred = useMemo(() => similarPrediction(similar, todayKwh, nowMin, cumAt), [similar, nowMin, todayKwh])

  // Month to date before a given day (tiers are monthly). partial = the month
  // starts before the oldest day still in iot-hot (720 h retention).
  const oldestKey = useMemo(() => [...histDays.keys()].sort()[0] || null, [histDays])
  const monthBefore = key => {
    let s = 0
    for (const d of histDays.values()) if (monthKeyOf(d.key) === monthKeyOf(key) && d.key < key) s += d.total
    const firstOfMonth = `${monthKeyOf(key)}-01`
    return { kwh: s, partial: !oldestKey || oldestKey > firstOfMonth }
  }
  const mtdToday = monthBefore(todayKey)

  const costToday = dayCost(todayKwh, mtdToday.kwh, activeContract)
  const costPred = pred ? dayCost(pred.total, mtdToday.kwh, activeContract) : null

  // Pace of the similar days: median power over [now, now+30 min], and median energy by now
  const median = a => { const v = a.filter(isNum).sort((x, y) => x - y); return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null }
  const expectedW = similar.length ? median(similar.map(x => (cumAt(x.day, Math.min(DAY_MIN, nowMin + 30)) - cumAt(x.day, nowMin)) / (Math.max(1, Math.min(DAY_MIN, nowMin + 30) - nowMin) / 60) * 1000)) : null
  const expectedSoFar = similar.length ? median(similar.map(x => cumAt(x.day, nowMin))) : null

  // Verdict against the best similar day: how far today is from what was achieved in similar conditions
  const bestDay = pred?.best || null
  const bestDate = bestDay ? bestDay.key.slice(5).replace('-', '/') : ''
  const verdict = !pred || !bestDay || !(bestDay.total > 0) ? null
    : pred.total <= bestDay.total * 1.05 ? { kind: 'below', icon: '✓', color: 'var(--ok)', text: `On par with your best similar day (${bestDate}, ${fmtKwh(bestDay.total, 1)})` }
    : { kind: 'above', icon: '⚠', color: 'var(--warn)', text: `Heading ${((pred.total / bestDay.total - 1) * 100).toFixed(0)}% above your best similar day (${bestDate}, ${fmtKwh(bestDay.total, 1)})` }

  // Week: this week (Monday first) against last week, from the 5-min history and today's 1-min windows
  const week = useMemo(() => buildWeek(now,
    key => key === todayKey ? (todayDay ? { kwh: todayDay.total, coverage: todayCoverage ?? 0 } : null)
      : (d => d ? { kwh: d.total, coverage: d.coverage } : null)(histDays.get(key)),
    (key, m) => { const d = histDays.get(key); return d ? cumAt(d, m) : null }, nowMin),
  [histDays, todayDay, todayCoverage, todayKey, Math.floor(nowMin / 5)]) // eslint-disable-line react-hooks/exhaustive-deps
  const weekDelta = week.prevDays && week.lastAtPoint > 0 ? week.thisSoFar / week.lastAtPoint - 1 : null

  // Context of the day: weather (2 weeks, for the week chart too), sunrise/sunset, routines of today
  const routinesToday = useMemo(() => expandRoutines(routines, todayMs, todayMs + DAY_MIN * 60000 - 1), [routines, todayMs])


  function handleSaveContract(form) {
    if (editingContract === 'new') addContract(form)
    else updateContract({ ...form, id: editingContract.id })
    setEditingContract(null)
  }

  const legSub = legs.filter(l => l.inTotal).map(l => `${l.label} ${fmtW(liveLegs[l.field])}`).join(' + ')
  const excluded = legs.filter(l => !l.inTotal).map(l => l.label)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>

      {/* Top bar */}
      <div style={{ padding: 'var(--sp-2) var(--sp-4)', borderBottom: '0.5px solid var(--border)', display: 'flex', gap: 'var(--sp-2)', alignItems: 'center', flexShrink: 0, background: 'var(--bg)', flexWrap: 'wrap' }}>
        <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 700 }}>⚡ Electricity</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 'var(--fs-xs)', color: 'var(--text2)', fontFamily: 'var(--mono)' }}>
          <LiveDot stale={stale} />
          {stale
            ? (ageS == null ? 'No NILM data in the last 2 min' : `Stale · last sample ${Math.round(ageS)} s ago`)
            : `Live · ${Math.round(ageS)} s ago`}
        </div>
      </div>

      {/* Sub-tab bar */}
      <div style={{ padding: '0 var(--sp-4)', borderBottom: '0.5px solid var(--border)', display: 'flex', gap: 'var(--sp-1)', alignItems: 'center', flexShrink: 0, background: 'var(--bg)', overflowX: 'auto' }}>
        {ENERGY_SUB_TABS.map((t, i) => (
          <button key={t.key} onClick={() => onSub(i)} className="hp-focus-visible"
            style={{ padding: 'var(--sp-2) var(--sp-3)', fontSize: 'var(--fs-sm)', fontWeight: 600, background: 'none', border: 'none', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0,
              color: subTab === t.key ? 'var(--text)' : 'var(--text3)',
              borderBottom: subTab === t.key ? '2px solid var(--accent-vivid)' : '2px solid transparent', marginBottom: -1 }}>
            {t.label}
          </button>
        ))}
        <button onClick={() => setEditingContract(activeContract || DEFAULT_CONTRACT)} className="hp-focus-visible" title={activeContract?.name ? `Contract: ${activeContract.name}` : 'Contract'}
          style={{ marginLeft: 'auto', flexShrink: 0, padding: 'var(--sp-1) var(--sp-3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-xs)', fontWeight: 600, border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', cursor: 'pointer' }}>⚙ Contract</button>
      </div>

      {errors.length > 0 && (
        <div role="alert" style={{ margin: 'var(--sp-2) var(--sp-4) 0', padding: 'var(--sp-2) var(--sp-3)', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--danger)', color: 'var(--danger)', fontSize: 'var(--fs-xs)', fontFamily: 'var(--mono)' }}>
          ⚠ InfluxDB query failed ({errors.join(' · ')}). Figures below may be incomplete.
        </div>
      )}

      {reversedLegs.length > 0 && (
        <div role="alert" style={{ margin: 'var(--sp-2) var(--sp-4) 0', padding: 'var(--sp-2) var(--sp-3)', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--danger)', background: 'var(--bg2)', display: 'flex', alignItems: 'center', gap: 'var(--sp-2)', fontSize: 'var(--fs-sm)', flexWrap: 'wrap' }}>
          <span aria-hidden="true" style={{ color: 'var(--danger)' }}>⚠</span>
          <span style={{ fontWeight: 700 }}>CT {reversedLegs.map(l => l.label).join(' + ')} looks reversed</span>
          <span style={{ color: 'var(--text3)', fontSize: 'var(--fs-xs)' }}>
            {reversedLegs.map(l => `${Math.round(polarity[l.field].meanW)} W`).join(', ')} mean over {ENERGY.polarity.windowMin} min ·{' '}
            {reversedLegs.some(l => l.inTotal) ? 'whole-home figures are wrong until fixed' : 'excluded from the whole-home total'}
          </span>
          <button onClick={() => setShowCtGuide(true)} className="hp-focus-visible"
            style={{ marginLeft: 'auto', padding: 'var(--sp-1) var(--sp-3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-xs)', fontWeight: 700, border: '0.5px solid var(--border)', background: 'var(--bg3)', color: 'var(--text)', cursor: 'pointer' }}>Show fix</button>
        </div>
      )}

      {/* Sub-tabs side by side, slid like the main tabs (swipe handled in App.jsx) */}
      <div style={{ flex: 1, overflow: 'hidden', position: 'relative' }}>
      <div style={{ display: 'flex', width: `${ENERGY_SUB_TABS.length * 100}%`, height: '100%',
        transform: `translateX(-${ENERGY_SUB_TABS.findIndex(t => t.key === subTab) * (100 / ENERGY_SUB_TABS.length)}%)`, transition: 'transform 0.28s var(--ease)' }}>
      <div style={{ width: `${100 / ENERGY_SUB_TABS.length}%`, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }} aria-hidden={subTab !== 'overview'}>
        <div style={{ flex: 1, overflow: 'auto' }}>

          {/* KPI row */}
          <div style={{ padding: 'var(--sp-3) var(--sp-4)', borderBottom: '0.5px solid var(--border)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 'var(--sp-2)' }}>
              <PaceCard liveW={liveW} expectedW={expectedW} stale={stale} legSub={legSub} />
              <SoFarCard todayKwh={todayKwh} pred={pred} expectedSoFar={expectedSoFar} costToday={costToday} coverage={todayCoverage} />
              <LimitCard pred={pred} todayKwh={todayKwh} nowMin={nowMin} costPred={costPred} verdict={verdict} loading={hist.loading} />
            </div>
          </div>

          <Section title="Cumulative energy today" right={
            <Legend items={[
              { label: 'Today', stroke: 'var(--accent)' },
              { label: 'Best similar day', stroke: 'var(--text3)', dash: '5 4' },
              { label: 'Prediction', stroke: 'var(--accent)', dash: '6 4' },
              { label: 'Range of similar days', band: true },
              { label: 'Forecast (JMA)', swatch: <span style={{ width: 16, height: 8, border: '1px dashed var(--accent)', display: 'inline-block', borderRadius: 2 }} /> },
              { label: 'Night', swatch: <span style={{ width: 16, height: 8, background: 'var(--text3)', opacity: 0.25, display: 'inline-block', borderRadius: 2 }} /> },
              { label: 'Routine (declared)', swatch: <span style={{ width: 16, height: 8, border: `1.2px solid ${ROUTINE}`, background: 'rgba(152,135,239,0.15)', display: 'inline-block', borderRadius: 2 }} /> },
            ]} />}>
            <CumulativeChart todayDay={todayDay} nowMin={nowMin} pred={pred}
              dayMs={todayMs} weather={weather.hours} forecast={forecast.slots} sun={weather.sun.get(todayKey)} routines={routinesToday} />
            <div style={{ display: 'flex', gap: 'var(--sp-3)', alignItems: 'center', flexWrap: 'wrap', marginTop: 'var(--sp-1)', fontSize: 'var(--fs-2xs)', color: 'var(--text3)' }}>
              <span>{weather.error ? `⚠ weather unavailable (${weather.error})` : weather.hours.length
                ? `Weather: observed (JMA AMeDAS, 出典: 気象庁, stations within ${(weather.hours.at(-1).distKm ?? 0).toFixed(0)} km), else forecast (dashed${forecast.slots.length ? '' : ': set your home in Settings'}), 🌙 night sky not observed, ❔ no data`
                : 'No weather data yet (collector added in v1.6.1)'}</span>
              <button onClick={() => setEditRoutines(true)} className="hp-focus-visible" style={{ marginLeft: 'auto', padding: '2px 8px', borderRadius: 'var(--r-sm)',
                fontSize: 'var(--fs-2xs)', fontWeight: 600, border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', cursor: 'pointer' }}>
                Routines{routines.length ? ` (${routines.filter(r => r.enabled !== false).length})` : ''}</button>
            </div>
            {similar.length > 0 && (
              <div style={{ marginTop: 2, fontSize: 'var(--fs-2xs)', color: 'var(--text3)' }}>
                Similar days: {similar.map(x => {
                  const d = new Date(x.day.midnight)
                  return `${WEEKDAYS[(d.getDay() + 6) % 7]} ${x.day.key.slice(5).replace('-', '/')} ${fmtKwh(x.day.total, 1)}`
                }).join(' · ')}
                {' '}(closest first; weather counts only on days that have it)
              </div>
            )}
          </Section>

          {/* Data provenance: what the numbers are made of */}
          <Section title="Data source" last>
            <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', fontFamily: 'var(--mono)', lineHeight: 1.7 }}>
              <div>{ENERGY.bucket}/{ENERGY.measurement} · total = {legs.filter(l => l.inTotal).map(l => l.field).join(' + ') || '—'} · {isNum(rateHz) ? `${rateHz.toFixed(2)} Hz` : '—'} · history {histDays.size} day{histDays.size === 1 ? '' : 's'} loaded</div>
              <div>Energy = window mean × window length (1 min today, 5 min history); windows without data count as 0 and lower the coverage.</div>
              {excluded.length > 0 && <div style={{ color: 'var(--warn)' }}>⚠ Whole-home figures exclude {excluded.join(', ')}: CT polarity and calibration not validated yet (see Per-device).</div>}
            </div>
          </Section>
        </div>
      </div>

      <div style={{ width: `${100 / ENERGY_SUB_TABS.length}%`, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }} aria-hidden={subTab !== 'week'}>
        <div style={{ flex: 1, overflow: 'auto' }}>
          <Section last title="This week · daily energy" right={
            <Legend items={[
              { label: 'This week', swatch: <span style={{ width: 10, height: 10, background: 'var(--accent)', display: 'inline-block', borderRadius: 2 }} /> },
              { label: 'Last week', swatch: <span style={{ width: 10, height: 10, border: '1.3px dashed var(--text3)', display: 'inline-block', borderRadius: 2 }} /> },
              { label: 'Prediction', swatch: <span style={{ width: 10, height: 10, border: '1.3px dashed var(--accent)', display: 'inline-block', borderRadius: 2 }} /> },
            ]} />}>
            <div style={{ display: 'flex', gap: 'var(--sp-3)', alignItems: 'baseline', flexWrap: 'wrap', marginBottom: 'var(--sp-1)', fontSize: 'var(--fs-xs)', color: 'var(--text2)' }}>
              <span>This week so far <b style={{ fontFamily: 'var(--mono)', color: 'var(--text)' }}>{fmtKwh(week.thisSoFar, 1)}</b></span>
              <span>Last week at this point <b style={{ fontFamily: 'var(--mono)' }}>{week.prevDays ? fmtKwh(week.lastAtPoint, 1) : '—'}</b>
                {isNum(weekDelta) && <span style={{ marginLeft: 4, color: weekDelta < -0.05 ? 'var(--ok)' : weekDelta > 0.05 ? 'var(--danger)' : 'var(--text2)' }}>
                  ({weekDelta > 0 ? '+' : ''}{Math.round(weekDelta * 100)}%)</span>}</span>
              <span>Last week in total <b style={{ fontFamily: 'var(--mono)' }}>{week.prevDays ? fmtKwh(week.lastFull, 1) : '—'}</b>{week.prevDays > 0 && week.prevDays < 7 ? ` (${week.prevDays} days with data)` : ''}</span>
            </div>
            <WeekChart week={week} pred={pred} weatherKinds={weather.kinds} />
            <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', marginTop: 2 }}>faded = partial day or &lt;{Math.round(ENERGY.minCoverage * 100)}% data</div>
          </Section>

        </div>
      </div>

      <div style={{ width: `${100 / ENERGY_SUB_TABS.length}%`, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }} aria-hidden={subTab !== 'calendar'}>
        {calendarSeen && <CalendarPanel legs={legs} contract={activeContract} />}
      </div>

      <div style={{ width: `${100 / ENERGY_SUB_TABS.length}%`, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }} aria-hidden={subTab !== 'devices'}>
        <div style={{ flex: 1, overflow: 'auto' }}>
          <Section title="Per circuit (measured)">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 'var(--sp-2)' }}>
              {legs.map(l => (
                <div key={l.field} className="hp-card" style={{ padding: 'var(--sp-3)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginBottom: 'var(--sp-1)' }}>
                    <span>Circuit {l.label}</span>
                    <span style={{ color: l.validated ? 'var(--text3)' : 'var(--warn)' }}>{l.calibrated ? '✓ calibrated on the Pi' : l.validated ? '✓ firmware v2 scale' : '⚠ not calibrated'}{l.inTotal ? '' : ' · not in total'}</span>
                  </div>
                  <div style={{ fontSize: 'var(--fs-md)', fontFamily: 'var(--mono)', fontWeight: 700 }}>{fmtW(liveLegs[l.field])}</div>
                  <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 2 }}>today {fmtKwh(todayDay?.legKwh?.[l.field])}</div>
                  <div style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--sp-1)', color: polarity[l.field]?.state === 'reversed' ? 'var(--danger)' : 'var(--text3)' }}>
                    Polarity: {{ ok: '✓ OK', reversed: '⚠ reversed', unknown: '— load too low to tell' }[polarity[l.field]?.state || 'unknown']}
                  </div>
                </div>
              ))}
            </div>
          </Section>
          <Section title="Calibration (on the Pi)" right={
            <button onClick={() => setShowCalib(true)} className="hp-focus-visible"
              style={{ padding: 'var(--sp-1) var(--sp-3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-xs)', fontWeight: 700, border: 'none', background: 'var(--accent-vivid)', color: '#fff', cursor: 'pointer' }}>Calibrate NILM</button>}>
            {calibError && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--warn)' }}>⚠ Calibration state unavailable ({calibError}): config.js defaults in use.</div>}
            {calibration && (
              <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', fontFamily: 'var(--mono)', lineHeight: 1.8 }}>
                <div>version {calibration.version || 0}{calibration.updated_at ? ` · ${calibration.updated_at}` : ' · never calibrated'}</div>
                <div>V_scale {calibration.V_scale ? calibration.V_scale.toFixed(3) : '—'}{calibration.voltage ? ` (${calibration.voltage.method}, ${calibration.voltage.reference_V} V)` : ''}</div>
                {legs.map(l => (
                  <div key={l.field}>CT {ctKeyOf(l.field)} ({l.label}): {l.calibrated
                    ? `I_scale ${l.I_scale.toFixed(3)} · φ ${l.phi_deg.toFixed(2)}°${Math.abs(l.phi_deg) > 90 ? ' (mounted reversed, corrected in software)' : ''} · ${l.reference?.method || ''}`
                    : 'not calibrated'}</div>
                ))}
              </div>
            )}
          </Section>
          <Section title="CT orientation" right={
            <button onClick={() => setShowCtGuide(true)} className="hp-focus-visible"
              style={{ padding: 'var(--sp-1) var(--sp-3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-xs)', fontWeight: 600, border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', cursor: 'pointer' }}>Open guide</button>}>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>
              Checked continuously: sustained negative power on a leg (no generation configured) means the CT is mounted the wrong way round.
            </div>
          </Section>
          <div style={{ padding: 'var(--sp-4)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: 220, gap: 'var(--sp-2)', textAlign: 'center' }}>
            <div style={{ fontSize: 32 }}>🔌</div>
            <div style={{ fontSize: 'var(--fs-md)', fontWeight: 700, color: 'var(--text2)' }}>Per-appliance breakdown</div>
            <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)', maxWidth: 380 }}>
              Waiting for NILM Layer 1 (event detection + classification). The whole-home signal above is live;
              appliances will appear here once the classifier publishes its labels.
            </div>
          </div>
        </div>
      </div>
      </div>
      </div>

      {showCtGuide && (
        <Modal onClose={() => setShowCtGuide(false)}>
          <CtPolarityGuide legs={legs} states={polarity} onClose={() => setShowCtGuide(false)} />
        </Modal>
      )}

      {showCalib && (
        <Modal onClose={() => {}}>
          <NilmCalibrationWizard current={calibration} onClose={() => setShowCalib(false)} onSaved={s => setCalibration(s)} />
        </Modal>
      )}

      {editRoutines && (
        <Modal onClose={() => setEditRoutines(false)}>
          <RoutinesEditor routines={routines} onSaved={d => setRoutines(d.routines || [])} onClose={() => setEditRoutines(false)} />
        </Modal>
      )}

      {editingContract && (
        <ContractModal
          contract={editingContract === 'new' ? null : editingContract}
          onSave={handleSaveContract}
          onCancel={() => setEditingContract(null)} />
      )}
    </div>
  )
}

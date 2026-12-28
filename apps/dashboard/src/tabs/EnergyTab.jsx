import { tr, locale } from '../i18n/tr.js'   // v1.80.0: translated texts
import { useState, useMemo, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useStore, DEFAULT_CONTRACT } from '../store/index.jsx'
import { Modal } from '../components/Modal.jsx'
import { CtPolarityGuide } from '../components/CtPolarityGuide.jsx'
import { NilmCalibrationWizard } from '../components/NilmCalibrationWizard.jsx'
import { EnergyCalendar } from '../components/EnergyCalendar.jsx'
import { useFlux, FLUX } from '../hooks/useInflux.js'
import { useNilmLegs } from '../hooks/useNilmLegs.js'
import { useChartCursor, ChartTapContext, TAP_MS, DOUBLE_MS, DOUBLE_PX, MOVE_PX } from '../hooks/useChartCursor.js'
import { useChartTextK } from '../hooks/usePhone.js'
import { useRoutines } from '../hooks/useRoutines.js'
import { useWeather, useForecast } from '../hooks/useWeather.js'
import { useDailyEnergy } from '../hooks/useDailyEnergy.js'
import { ENERGY } from '../config.js'
import { LEG_FIELDS, ctKeyOf, sumLegs } from '../energy/legs.js'
import { totalPowerError } from '../energy/calibrationMath.js'
import { mainsSummary } from '../energy/mains.js'
import { dayCost, monthCost, monthExtras, waterOfDay, waterPeriodOf, cumulativeYen } from '../energy/tariff.js'
import { payments, withAmount } from '../energy/income.js'
import { ymdOf } from '../energy/account.js'
import { billRows } from '../energy/bills.js'
import { isOffDay } from '../energy/jpHolidays.js'
import { expandRoutines } from '../energy/routines.js'
import { PRED_CACHE_KEY, storePred, unpackPred } from '../energy/predCache.js'
import { dayCells, cellRuns, smoothCells, cellIcon, cellLabel, iconOf, WEATHER_KINDS } from '../energy/weather.js'
import { dayFeatures, nearest, similarPrediction, similarTotals } from '../energy/similar.js'
import { monthCumulative } from '../energy/monthCumulative.js'
import { hourBadges, periodSummary, badgeText, NOTABLE } from '../energy/notable.js'
import { WEEKDAYS } from '../energy/week.js'
import { MASK, moneyMasked } from '../money.js'

// Sub-tabs of Energy, in swipe order (App.jsx swipes through them before moving to the next tab)
export const ENERGY_SUB_TABS = [
  { key: 'day', get label() { return tr('Day') } },   // v1.80.0: read when shown (the language is known then)
  { key: 'month', get label() { return tr('Month') } },
  { key: 'year', get label() { return tr('Year') } },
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
const fmtYen = v => isNum(v) ? (moneyMasked() ? MASK : `¥${Math.round(v).toLocaleString()}`) : '—'   // v1.84.0: ¥•••• in presentation
const fmtHM = m => `${pad2(Math.floor(m / 60) % 24)}:${pad2(Math.floor(m % 60))}`
const fmtPct = v => isNum(v) ? `${Math.round(v * 100)}%` : '—'
// a measurement error in percent, signed (v1.97.0)
const errTxt = v => isNum(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)} %` : '—'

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

// Energy hour by hour from midnight up to minute m (the last hour partial): the shape of a day so far (v1.49.0)
function profileOf(day, m) {
  const out = []
  for (let h = 0; h * 60 < m; h++) out.push(cumAt(day, Math.min(m, (h + 1) * 60)) - cumAt(day, h * 60))
  return out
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
// Status colours (ok/warn) are kept for the gap between the prediction and the best similar day only.
const CW = 600, CPAD = { top: 12, right: 14, bottom: 24, left: 50 }

// Axis scale: step from {1, 2, 2.5, 5} x 10^k giving about 4 intervals,
// so ticks read 0 / 500 / 1000 / 1500 instead of 0 / 625 / 1250.
// Whole numbers only (v1.21.0): the top of the axis is the value rounded up, the ticks every 1, 2, 5, 10...
// so that there are at most five of them
function intScale(v) {
  const max = Math.max(1, Math.ceil(v - 1e-9))
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(st => max / st <= 5) || 1000
  return { max, ticks: Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step) }
}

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
      padding: '6px 8px', fontSize: 'calc(var(--fs-2xs) * var(--chart-k, 1))', color: 'var(--text)', whiteSpace: 'nowrap', boxShadow: 'var(--shadow-3)', zIndex: 2 }}>
      <div style={{ fontFamily: 'var(--mono)', color: 'var(--text3)', marginBottom: 3 }}>{title}</div>
      {rows.map((r, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, lineHeight: 1.6 }}>
          <svg width="14" height="6" aria-hidden="true"><line x1="0" y1="3" x2="14" y2="3" stroke={r.stroke} strokeWidth="2" strokeDasharray={r.dash || 'none'} /></svg>
          <span style={{ color: 'var(--text2)' }}>{r.label}</span>
          <span style={{ marginLeft: 'auto', paddingLeft: 10, fontFamily: 'var(--mono)', fontWeight: 700, color: r.valueColor || 'inherit' }}>{r.value}</span>
        </div>
      ))}
    </div>
  )
}

// Size of the text in the charts, from Settings (v1.16.0): SVG text is multiplied by it, and the paddings
// that hold text grow with it; the HTML labels over the charts read it as the CSS variable --chart-k
// v1.94.0: smaller on a phone (hooks/usePhone.js)
const useChartK = () => useChartTextK()

// Minutes of the day <-> pointer, for the charts with a 0..24 h axis (padding P)
// v1.35.0: over the window [m0, m1] of the day shown (horizontal zoom)
function minuteBinding(P, m0 = 0, m1 = DAY_MIN) {
  const pw = CW - P.left - P.right, span = m1 - m0
  return [
    e => { const r = e.currentTarget.getBoundingClientRect(); const m = m0 + (((e.clientX - r.left) / r.width) * CW - P.left) / pw * span; return m >= m0 && m <= m1 ? m : null },
    (m, r) => r.left + (P.left + ((m - m0) / span) * pw) / CW * r.width,
  ]
}

// The cursor line: solid, with a grip at the bottom (v1.15.0) that says it can be held and moved
function CursorLine({ x, y0, y1 }) {
  return (
    <g pointerEvents="none">
      <line x1={x} y1={y0} x2={x} y2={y1} stroke="var(--text)" strokeWidth="1.2" opacity="0.85" />
      <rect x={x - 6} y={y1 - 8} width={12} height={16} rx="4" fill="var(--bg2)" stroke="var(--text)" strokeWidth="1" />
      <line x1={x - 2} y1={y1 - 4} x2={x - 2} y2={y1 + 4} stroke="var(--text2)" strokeWidth="0.9" />
      <line x1={x + 2} y1={y1 - 4} x2={x + 2} y2={y1 + 4} stroke="var(--text2)" strokeWidth="0.9" />
    </g>
  )
}

// Axes of the day chart (v1.23.0): no grid. The y axis shows its bounds only (0 and the top); the x axis its
// bounds (0:00, 24:00) and the times where the JMA weather changes (xMarks, minutes), the only divisions of the
// day with sunrise and sunset (drawn on their own lines). A time too close to one already shown is left out.
function TimeAxes({ H, yMax, fmtTick, pad = CPAD, k = 1, labelY, xMarks = [], m0 = 0, m1 = DAY_MIN }) {
  const pw = CW - pad.left - pad.right, ph = H - pad.top - pad.bottom
  const mx = m => pad.left + ((m - m0) / (m1 - m0)) * pw
  const fs = 7 * k, fx = 4.5 * k                    // y bounds; the times smaller (v1.26.0)
  const minGap = fx * 0.6 * 5 + 4                   // width of "18:00" in monospace, and a little air
  // the window's bounds (0:00 and 24:00 when not zoomed), then the times inside it
  const marks = [m0, m1]
  for (const m of [...new Set(xMarks)].filter(m => m > m0 && m < m1).sort((a, b) => a - b))
    if (marks.every(o => Math.abs(mx(o) - mx(m)) >= minGap)) marks.push(m)
  return (
    <g>
      <line x1={pad.left} y1={pad.top + ph} x2={pad.left + pw} y2={pad.top + ph} stroke="var(--border)" strokeWidth=".5" />
      {/* no values on the y axis (v1.47.0): the figures sit on the points */}
      {/* no unit label (v1.28.0): the figures on the points say kWh */}
      {/* a small white tick inside the plot, on its bottom edge, at each time shown (v1.43.0): the weather periods' limits */}
      {marks.map(m => <line key={`t${m}`} x1={mx(m)} x2={mx(m)} y1={pad.top + ph - 4 * k} y2={pad.top + ph} stroke="var(--text)" strokeWidth="0.8" opacity="0.8" />)}
      {marks.map(m => (
        <text key={m} x={mx(m)} y={labelY ?? H - pad.bottom + 18} textAnchor={m === m1 ? 'end' : m === m0 ? 'start' : 'middle'} fontSize={fx} fill="var(--text3)" fontFamily="monospace">{m >= DAY_MIN ? '24:00' : fmtHM(m)}</text>
      ))}
    </g>
  )
}

// Cumulative energy of the day, with its context: the weather hour by hour (strip above the plot), the night
// (shaded, between sunset and sunrise) and the declared routines (lane under the time axis, outlined: declared,
// not measured). Context never changes the curves: it only explains them.
const ROUTINE = '#9887ef'
// the two parts of the bill in yen (v1.54.0). v1.57.0: a light blue and a light yellow, transparent enough to let the
// lines and the grid through, the hues of today's line and of the ⚡ icon
export const WATER_C = '#5AAEFF', ELEC_C = '#FFD54F', AREA_OPACITY = 0.3   // v1.58.0: 0.8 was far too opaque
// v1.60.0: internet purple; a fixed amount (water, internet) a solid area, a part that follows the consumption
// (electricity) fine hatching; the day chart's areas much lighter than the month's bars
export const INTERNET_C = '#B48CFF', AREA_OPACITY_DAY = 0.1, HATCH_OPACITY_DAY = 0.45, HATCH_OPACITY_MONTH = 1
// rent and subscriptions (v1.64.0): in the month only; their icons drawn in their colours like the internet's
export const RENT_C = '#FF9E7A', SUBS_C = '#4FD1C5'
// gas (v1.69.0): pink, between the rent and the subscriptions in the month's bars (its 🔥 in the lists carries it
// too: pink and teal are close for deuteranopes)
export const GAS_C = '#F472B6'
// phone (v1.71.0): slate, a neutral apart from the other hues; its 📱 in the lists carries it too
export const PHONE_C = '#94A3B8'
export const HomeIcon = () => (
  <svg width="1em" height="1em" viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-0.15em' }} fill="none" stroke={RENT_C} strokeWidth="2.2" strokeLinejoin="round">
    <path d="M3 11l9-7 9 7" /><path d="M5.5 9.5V20h13V9.5" /><path d="M10 20v-5h4v5" /></svg>)
export const SubIcon = () => (
  <svg width="1em" height="1em" viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-0.15em' }} fill="none" stroke={SUBS_C} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20 12a8 8 0 0 1-14 5.3" /><path d="M4 12a8 8 0 0 1 14-5.3" /><path d="M18 3v4h-4" /><path d="M6 21v-4h4" /></svg>)
// the salary on the month chart (v1.65.0)
export const SALARY_C = '#3DDC84'
// the month's bars (v1.63.0): their parts stronger than the day chart's areas
export const BAR_OPACITY = 0.6
// the internet's icon in its purple (v1.61.0): the 🌐 emoji is blue on every system and cannot be recoloured
export const NetIcon = () => (
  <svg width="1em" height="1em" viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-0.15em' }} fill="none" stroke={INTERNET_C} strokeWidth="2.2" strokeLinecap="round">
    <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3.2 3.4 3.2 14.6 0 18M12 3c-3.2 3.4-3.2 14.6 0 18" /></svg>)
const fmtClock = ms => { const d = new Date(ms); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}` }

// yenOf(m, kwh) -> { elec, water, total } (v1.54.0): with a priced contract the chart is in yen, the bill so far,
// water (spread evenly over the day) and electricity stacked as two areas under today's line and the prediction;
// every curve is priced at today's tier, as the figures were. Without it (null) the chart stays in kWh.
function CumulativeChart({ todayDay, nowMin, pred, dayMs, weather, forecast, sun, routines, badges, liveW, totalErr = null, costToday, costPred, costBest, dayCostOf, monthCostOf, monthDays, coverage, lastDayKwh, prevHi, yenOf = null, H = 236, px = 1 }) {
  // paddings that hold text grow with its size: the weather strip (one line: the weather icon, then smaller,
  // beside it, the period's notable icons and values), the y labels, the time labels and the routine lane
  const k = useChartK()
  const laneH = Math.round(6 + 3 * k), STRIP = Math.round(14 * k)   // weather strip, smaller (v1.31.0)
  const P = { top: STRIP + 8, right: Math.round(8 + 10 * k), bottom: Math.round(laneH + 8 + 8 * k), left: Math.round(8 + 10 * k) }   // same margin both sides: the plot in the middle (v1.31.0)

  const yen = !!yenOf
  const Y = (m, kwh) => !isNum(kwh) ? kwh : yen ? yenOf(m, kwh).total : kwh   // the value drawn: ¥ so far, or kWh
  const todayPts = useMemo(() => {
    if (!todayDay) return []
    const end = Math.min(DAY_MIN, Math.floor(nowMin) + 1)
    return Array.from({ length: end + 1 }, (_, m) => ({ m, kwh: todayDay.cum[m], v: Y(m, todayDay.cum[m]) }))
  }, [todayDay, nowMin, yenOf]) // eslint-disable-line react-hooks/exhaustive-deps
  // Reference: the similar day that used the least (what was achieved under similar conditions)
  const best = pred?.best || null
  const yPts = useMemo(() => best ? best.cum.map((v, i) => ({ m: i * best.step, v: Y(i * best.step, v) })) : [], [best, yenOf]) // eslint-disable-line react-hooks/exhaustive-deps
  // its date, weekday and whether it was a day off (v1.49.0): the kind of day shows, it is not imposed
  const bestLabel = best ? (() => { const ms = msOfKey(best.key); return `Best similar day (${WEEKDAYS[(new Date(ms).getDay() + 6) % 7]} ${best.key.slice(5).replace('-', '/')}${isOffDay(ms) ? ', day off' : ''})` })() : null
  const toM = t => (t - dayMs) / 60000

  // y axis in whole kWh: up to the prediction's range and the best similar day; with no prediction yet, up to the
  // top of the previous day's prediction range (v1.22.0; its total when that cannot be computed), so the scale
  // does not jump when the prediction arrives
  const { max: yMax } = intScale(Math.max(Y(DAY_MIN, best?.total) || 0, Y(DAY_MIN, pred?.hi) || 0, todayPts.at(-1)?.v || 0, pred ? 0 : (Y(DAY_MIN, prevHi || lastDayKwh) || 0), 1))
  // Room above the points for their labels (v1.22.0): the time over today's point, the prediction over the last
  // one. The plot starts lower when a point is too close to the top, never the label under its point.
  const ph0 = H - P.top - P.bottom
  const fracOf = v => isNum(v) ? 1 - v / yMax : 1
  P.top += Math.round(Math.max(headroom((13 * k * 1.25 + 14) / px, fracOf(todayPts.at(-1)?.v), ph0),
    pred ? headroom(labelPx((best?.total > 0 ? 3 : 1) + (yen ? 1 : 0), k) * (yen ? 1.15 : 1) / px, fracOf(Y(DAY_MIN, pred.total)), ph0) : 0))
  const { value: hm, pinned, bind, active } = useChartCursor()
  // Horizontal zoom (v1.35.0): two fingers spread or pinch the window of the day shown (v1.40.0: it always ends at
  // 24:00), the mouse wheel zooms too; the y axis keeps its bounds and the text its size
  // (the viewBox does not change, only the minutes it shows). "1×" goes back to the whole day.
  const [win, setWin] = useState({ m0: 0, m1: DAY_MIN })
  const zoomed = win.m1 - win.m0 < DAY_MIN - 1
  const gestures = bind(...minuteBinding(P, win.m0, win.m1))
  const pw = CW - P.left - P.right, ph = H - P.top - P.bottom
  const mx = m => P.left + ((Math.max(0, Math.min(DAY_MIN, m)) - win.m0) / (win.m1 - win.m0)) * pw
  const inWin = m => m >= win.m0 - 1e-6 && m <= win.m1 + 1e-6
  // v1.40.0: the window always ends at 24:00 (the day's last point stays in view): the zoom only sets how far
  // back it starts, from one hour to the whole day; no sliding
  const spanWin = span => { const s2 = Math.max(60, Math.min(DAY_MIN, span)); return { m0: DAY_MIN - s2, m1: DAY_MIN } }
  const boxRef = useRef(null), pinch = useRef(null)
  const winRef = useRef(win); winRef.current = win
  const onZoomTouchStart = e => {
    if (e.touches.length === 2) { const [a, b] = e.touches; pinch.current = { d0: Math.abs(a.clientX - b.clientX) || 1, span0: win.m1 - win.m0 } }
  }
  const onZoomTouchMove = e => {
    const p = pinch.current; if (!p || e.touches.length !== 2) return
    const [a, b] = e.touches, d = Math.abs(a.clientX - b.clientX) || 1
    setWin(spanWin(p.span0 * p.d0 / d))
  }
  const onZoomTouchEnd = e => { if (e.touches.length < 2) pinch.current = null }
  useEffect(() => {
    const el = boxRef.current; if (!el) return
    const wheel = e => {
      const w = winRef.current
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      if (!e.ctrlKey && !e.altKey && w.m1 - w.m0 >= DAY_MIN - 1 && e.deltaY > 0) return   // whole day, wheel down: leave the page alone
      e.preventDefault()
      setWin(spanWin((w.m1 - w.m0) * (e.deltaY > 0 ? 1.25 : 0.8)))
    }
    el.addEventListener('wheel', wheel, { passive: false }); return () => el.removeEventListener('wheel', wheel)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const vy = v => P.top + (1 - v / yMax) * ph

  const band = pred?.curve?.length > 1
    ? `${pred.curve.map(p => `${mx(p.m)},${vy(Y(p.m, p.hi))}`).join(' ')} ${[...pred.curve].reverse().map(p => `${mx(p.m)},${vy(Y(p.m, p.lo))}`).join(' ')}`
    : null
  const predLine = pred?.curve?.map(p => `${mx(p.m)},${vy(Y(p.m, p.mid))}`).join(' ')
  const curKwh = todayPts.at(-1)?.kwh, curV = todayPts.at(-1)?.v
  // the stacked areas (yen): water from 0, electricity from the water up to the line; v1.57.0: to the end of the day,
  // under the prediction after now
  // v1.60.0: internet at the bottom, then water (the fixed parts, solid), then electricity (variable, hatched)
  const netAt = m => yen ? yenOf(m, 0).internet : 0
  const waterAt = m => yen ? yenOf(m, 0).water + netAt(m) : 0
  const stack = yen && todayPts.length > 1 ? (() => {
    const area = (top, bot) => `${top.map(p => `${mx(p.m)},${vy(p.v)}`).join(' ')} ${[...bot].reverse().map(p => `${mx(p.m)},${vy(p.v)}`).join(' ')}`
    const wLine = ms => ms.map(m => ({ m, v: waterAt(m) })), zero = ms => ms.map(m => ({ m, v: 0 }))
    const fut = (pred?.curve || []).filter(p => p.m > todayPts.at(-1).m).map(p => ({ m: p.m, v: Y(p.m, p.mid) }))
    const top = [...todayPts, ...fut], pastMs = top.map(p => p.m)
    const nLine = ms => ms.map(m => ({ m, v: netAt(m) }))
    return { netPast: area(nLine(pastMs), zero(pastMs)), waterPast: area(wLine(pastMs), nLine(pastMs)), elecPast: area(top, wLine(pastMs)) }
  })() : null
  const split = (m, kwh) => { const c = yenOf(m, kwh); return <>⚡{fmtYen(c.elec)} + 💧{fmtYen(c.water)}{c.internet > 0 && <> + <NetIcon />{fmtYen(c.internet)}</>}</> }
  const nearEnd = !!pred && inWin(DAY_MIN) && mx(DAY_MIN) - mx(nowMin) < 140 / px   // CSS px: the width of the prediction's label
  const rise = sun?.sunrise != null ? toM(sun.sunrise) : null, set = sun?.sunset != null ? toM(sun.sunset) : null
  const laneY = H - laneH - 2, axisY = laneY - 5
  // Weather of the whole day, an icon for every hour: observed, else the JMA forecast (dashed), else a
  // moon for a night hour (sky not observed) or a question mark (no data). Day or night from the sun.
  const isNight = t => { const m = toM(t); return rise != null && set != null ? (m < rise || m >= set) : (m < 360 || m >= 1080) }
  const cells = useMemo(() => dayCells(weather || [], forecast || [], dayMs, isNight), [weather, forecast, dayMs, rise, set]) // eslint-disable-line react-hooks/exhaustive-deps
  const runs = useMemo(() => cellRuns(smoothCells(cells)), [cells])
  const hc = hm == null ? null : cells[Math.min(23, Math.floor(hm / 60))]   // unsmoothed: the hour's own observed kind
  const activeRoutines = hm == null ? [] : (routines || []).filter(r => r.instant ? Math.abs(toM(r.start) - hm) <= 10 : toM(r.start) <= hm && hm <= toM(r.end))
  const rows = hm == null ? null : [
    hm <= nowMin && todayDay && { label: tr('Today'), value: yen ? `${fmtYen(Y(hm, cumAt(todayDay, hm)))} · ${fmtKwh(cumAt(todayDay, hm))}` : fmtKwh(cumAt(todayDay, hm)), stroke: 'var(--accent)' },
    hm <= nowMin && todayDay && yen && { label: split(hm, cumAt(todayDay, hm)), value: '', stroke: 'transparent' },
    hm > nowMin && pred && { label: tr('Prediction'), value: yen ? `${fmtYen(Y(hm, interpPred(pred.curve, hm)))} · ${fmtKwh(interpPred(pred.curve, hm))}` : fmtKwh(interpPred(pred.curve, hm)), stroke: 'var(--accent)', dash: '4 3' },
    hm > nowMin && pred && yen && { label: split(hm, interpPred(pred.curve, hm)), value: '', stroke: 'transparent' },
    best && { label: bestLabel, value: yen ? `${fmtYen(Y(hm, cumAt(best, hm)))} · ${fmtKwh(cumAt(best, hm))}` : fmtKwh(cumAt(best, hm)), stroke: 'var(--text3)', dash: '4 3' },
    // what the day so far weighs on the day's bill against the best similar day (v1.44.0): the energy used beyond it
    // up to the cursor (today's, or the prediction's ahead of now), priced at today's tier, as a share of that best
    // day's whole bill; colour as the prediction's gap
    ...((() => {
      if (!best || !(best.total > 0) || !dayCostOf) return null
      const b = cumAt(best, hm), v = hm <= nowMin ? (todayDay ? cumAt(todayDay, hm) : null) : (pred ? interpPred(pred.curve, hm) : null)
      if (!isNum(v)) return null
      const base = dayCostOf(best.total), extra = dayCostOf(best.total + (v - b)) - base
      if (!(base > 0)) return null
      const d = extra / base
      // v1.45.0: the direct consequences, energy and money, no percentage (its share still sets the colour)
      const dk = v - b, sg = x => x >= 0 ? '+' : '−'
      const kwh = x => `${sg(x)}${Math.abs(x).toFixed(Math.abs(x) < 1 ? 2 : Math.abs(x) < 10 ? 1 : 0)}kWh`
      const rowsOut = [{ label: tr('vs best'), value: `${kwh(dk)} · ${sg(extra)}${fmtYen(Math.abs(extra))}`, valueColor: gapColor(d), stroke: 'transparent' }]
      // the same every day of the month (v1.46.0): what it adds to the monthly bill, priced through the month's tiers
      // against a month of best days
      if (monthCostOf && monthDays) {
        const mBase = monthCostOf(best.total * monthDays), mWith = monthCostOf((best.total + dk) * monthDays)
        if (isNum(mBase) && isNum(mWith)) rowsOut.push({ label: tr('Every day for {n} days', { n: monthDays }), value: `${kwh(dk * monthDays)} · ${sg(mWith - mBase)}${fmtYen(Math.abs(mWith - mBase))}/month`, valueColor: gapColor(d), stroke: 'transparent' })
      }
      return rowsOut
    })() || []),
    hc && { label: `${cellIcon(hc)} ${cellLabel(hc)}`, stroke: 'transparent',
      value: [hc.hour && isNum(hc.hour.temp) && `${hc.hour.temp.toFixed(1)} °C`, hc.hour && isNum(hc.hour.rh) && `${Math.round(hc.hour.rh)} %RH`,
        hc.hour && isNum(hc.hour.wind) && `${hc.hour.wind.toFixed(1)} m/s`, hc.hour?.precip > 0 && `${hc.hour.precip.toFixed(1)} mm`, hc.slot?.pop != null && `rain ${hc.slot.pop}%`].filter(Boolean).join(' · ') },
    ...(hm == null ? [] : (badges?.get(dayMs + Math.floor(hm / 60) * 3600e3) || []).map(b => ({ label: badgeText(b), value: '', stroke: 'transparent' }))),
    ...activeRoutines.map(r => ({ label: `${r.detail} (routine)`, value: r.instant ? fmtClock(r.start) : `${fmtClock(r.start)}–${fmtClock(r.end)}`, stroke: ROUTINE })),
  ].filter(Boolean)

  return (
    <div ref={boxRef} data-no-swipe={active || undefined} style={{ position: 'relative' }}
      onTouchStart={onZoomTouchStart} onTouchMove={onZoomTouchMove} onTouchEnd={onZoomTouchEnd} onTouchCancel={() => { pinch.current = null }}>
      <svg width="100%" viewBox={`0 0 ${CW} ${H}`} style={{ display: 'block', touchAction: 'pan-y', userSelect: 'none', WebkitUserSelect: 'none' }} {...gestures}
        role="img" aria-label={yen ? `Cumulative cost today ${fmtYen(curV)} for ${fmtKwh(curKwh)}${best ? `, best similar day ${fmtYen(costBest)}` : ''}` : `Cumulative energy today ${fmtKwh(curKwh)}${best ? `, best similar day ${fmtKwh(best.total)}` : ''}`}>
        <TimeAxes H={H} yMax={yMax} fmtTick={v => String(Math.round(v))} pad={P} k={k} labelY={axisY} xMarks={runs.slice(1).map(r => r.m0)} m0={win.m0} m1={win.m1} />
        {/* what lies outside the window of the day shown is cut at the plot's edges (zoom, v1.35.0) */}
        <defs><clipPath id="ecj-clip"><rect x={P.left} y={0} width={pw} height={H} /></clipPath>
          {/* variable parts hatched, fixed parts solid (v1.60.0) */}
          <pattern id="ecj-hatch-elec" patternUnits="userSpaceOnUse" width="4" height="4" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="4" stroke={ELEC_C} strokeWidth="0.9" opacity={HATCH_OPACITY_DAY} /></pattern></defs>
        <g clipPath="url(#ecj-clip)">
        {/* Weather strip over the whole day, its run boundaries drawn through the plot. Forecast runs dashed,
            night or unknown runs dimmed. */}
        {runs.map((r, i) => {
          // the part of the period inside the window of the day shown (zoom): wider periods have room for their values
          const x0 = Math.max(P.left, mx(r.m0)), x1 = Math.min(P.left + pw, mx(r.m1)), c = r.cells[0], w = x1 - x0
          if (w <= 0) return null
          // the period's values: mean outdoor temperature and humidity (observed), or the forecast's rain chance
          const sm = periodSummary(dayMs, r.m0, r.m1, weather || [], badges || new Map())
          // the period running now has no observation yet (JMA publishes an hour after it ends) and the forecast
          // carries no temperature: it shows the last observed hour of the 3 before it, named in the tooltip (v1.25.0)
          const running = r.m0 <= nowMin && nowMin < r.m1
          const nowMs = dayMs + nowMin * 60000
          const lastObs = running && !isNum(sm.temp) ? [...(weather || [])].reverse().find(h => h.t <= nowMs && h.t >= nowMs - 3 * 3600e3 && isNum(h.temp)) : null
          if (lastObs) { sm.temp = lastObs.temp; if (isNum(lastObs.rh)) sm.rh = lastObs.rh }
          const pops = r.cells.map(x => x.slot?.pop).filter(isNum)
          // temperature, then the drop for the humidity (v1.20.0: no umbrella, the forecast's rain chance is in the tooltip)
          // beside the weather icon, smaller (v1.18.0): the notable icons first (they matter most), then the values
          // when there is room; a narrow period keeps the weather icon and as many notable icons as fit.
          // v1.42.0: the temperature with a thermometer, the humidity with a drop, both icons smaller than the figures
          const ICON = 9.5 * k, SMALL = ICON * 0.55, TINY = SMALL * 0.75   // smaller strip (v1.31.0)
          const icons = sm.badges.map(b => ({ t: NOTABLE[b.key].icon, e: true, sz: SMALL }))
          const temp = isNum(sm.temp) ? [{ t: '🌡️', e: true, sz: TINY }, { t: `${Math.round(sm.temp)}°`, sz: SMALL }] : []
          const hum = isNum(sm.rh) ? [{ t: '💧', e: true, sz: TINY }, { t: `${Math.round(sm.rh)}%`, sz: SMALL }] : []
          const widthOf = ps => ps.reduce((a, p) => a + (p.e ? p.sz * 1.15 : p.t.length * p.sz * 0.6) + 1.5, 0)
          const fits = ps => ICON + 3 + widthOf(ps) <= w - 4
          // narrow period (v1.22.0): the temperature alone before giving up the values
          const side = [[...icons, ...temp, ...hum], [...icons, ...temp], icons, icons.slice(0, 1)].find(ps => ps.length && fits(ps)) || []
          const label = [`${cellLabel(c)} ${fmtHM(r.m0)}–${fmtHM(r.m1)}`,
            isNum(sm.temp) && `${sm.temp.toFixed(1)} °C`, isNum(sm.rh) && `${Math.round(sm.rh)} %RH`, lastObs && `(observed ${fmtClock(lastObs.t)}, last available)`,
            pops.length && `rain ${[...new Set(pops)].join('/')}% (JMA)`, ...sm.badges.map(badgeText)].filter(Boolean).join('\n')
          const y1 = 3 + 10 * k
          return (
            <g key={i}>
              <title>{label}</title>
              {/* every period outlined alike (v1.27.0): past, running or to come, no distinction */}
              <rect x={x0 + 1} y={1} width={Math.max(0, w - 2)} height={STRIP + 2} rx="4" fill="none" stroke="var(--accent)" strokeWidth="1" strokeDasharray="3 3" opacity="0.6" />
              <rect x={x0} y={0} width={w} height={STRIP + 4} fill="transparent" />
              {w >= ICON && <text x={(x0 + x1) / 2} y={y1} textAnchor="middle">
                <tspan fontSize={ICON} opacity={r.src === 'unknown' ? 0.55 : 1}>{cellIcon(c)}</tspan>
                {side.map((p, j) => <tspan key={j} fontSize={p.sz} dx={j ? 1.5 : 2} dy={j ? 0 : -3 * k} fill="var(--text2)" fontFamily={p.e ? undefined : 'var(--mono)'}>{p.t}</tspan>)}
              </text>}
            </g>
          )
        })}
        {/* Routines: in the lane under the plot only (an instant = a diamond, an interval = an outlined bar) */}
        {(routines || []).map(r => {
          const m0 = toM(r.start), m1 = toM(r.end)
          if (m1 < 0 || m0 > DAY_MIN) return null
          if (r.instant) return (
            <g key={r.id}>
              <path d={`M${mx(m0)},${laneY} l${laneH / 2},${laneH / 2} l-${laneH / 2},${laneH / 2} l-${laneH / 2},-${laneH / 2} z`} fill={ROUTINE}><title>{`${r.detail} ${fmtClock(r.start)} (declared)`}</title></path>
            </g>
          )
          const x0 = mx(m0), x1 = mx(m1)
          return (
            <g key={r.id}>
              <rect x={x0} y={laneY} width={Math.max(2, x1 - x0)} height={laneH} rx="2" fill={ROUTINE} fillOpacity="0.15" stroke={ROUTINE} strokeWidth="1.2">
                <title>{`${r.detail} ${fmtClock(r.start)}–${fmtClock(r.end)} (declared)`}</title></rect>
              {x1 - x0 > 46 * k && <text x={(x0 + x1) / 2} y={laneY + laneH - 2} textAnchor="middle" fontSize={laneH - 2} fill="var(--text2)">{r.detail.slice(0, Math.floor((x1 - x0 - 8) / ((laneH - 2) * 0.55)))}</text>}
            </g>
          )
        })}
        {/* under the best similar day (the limit): a faint light green, the zone where today beats it (v1.30.0; lighter v1.32.0) */}
        {!yen && yPts.length > 1 && <polygon points={`${mx(yPts[0].m)},${vy(0)} ${yPts.map(p => `${mx(p.m)},${vy(p.v)}`).join(' ')} ${mx(yPts.at(-1).m)},${vy(0)}`} fill="#8EF0B4" opacity="0.07" />}
        {/* yen (v1.54.0): water at the bottom, electricity above it, up to today's line; fainter under the prediction */}
        {/* v1.57.0: to the end of the day (under the prediction after now) */}
        {stack && <>
          <polygon points={stack.netPast} fill={INTERNET_C} opacity={AREA_OPACITY_DAY} />
          <polygon points={stack.waterPast} fill={WATER_C} opacity={AREA_OPACITY_DAY} />
          <polygon points={stack.elecPast} fill="url(#ecj-hatch-elec)" />
        </>}
        {!yen && band && <polygon points={band} fill="var(--accent-soft)" opacity="0.6" />}
        {yPts.length > 1 && <polyline points={yPts.map(p => `${mx(p.m)},${vy(p.v)}`).join(' ')} fill="none" stroke="var(--text3)" strokeWidth="1.5" strokeDasharray="5 4" opacity="0.7" />}
        {todayPts.length > 1 && <polyline points={todayPts.map(p => `${mx(p.m)},${vy(p.v)}`).join(' ')} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
        {predLine && <polyline points={predLine} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeDasharray="6 4" opacity="0.8" />}
        {isNum(curV) && <circle cx={mx(nowMin)} cy={vy(curV)} r="4" fill="var(--accent)" stroke="var(--bg)" strokeWidth="2" />}
        {pred && <circle cx={mx(DAY_MIN)} cy={vy(Y(DAY_MIN, pred.total))} r="4" fill="var(--bg)" stroke="var(--accent)" strokeWidth="2" />}
        {/* Sunrise and sunset (v1.40.0): a thin ring on the day's curve at that time (today's line once passed, the
            prediction before), the size of today's point, over the curves, in the moment's colour, its time and icon
            above (v1.41.0: sunset too) */}
        {[[rise, '🌅', sun?.sunrise, 'Sunrise', '#F5A623', -1], [set, '🌇', sun?.sunset, 'Sunset', '#E8590C', -1]].map(([m, icon, t, label, col, dir]) => {
          if (m == null || m < 0 || m > DAY_MIN) return null
          const v = m <= nowMin ? (todayDay ? cumAt(todayDay, m) : null) : (pred ? interpPred(pred.curve, m) : null)
          if (!isNum(v)) return null
          const x = mx(m), y = vy(Y(m, v)), fi = 8 * k, ft = 5 * k, gap = 2
          // from the ring outwards: the time next to it, a small gap, then the icon
          const yTime = dir < 0 ? y - 6 - 0.2 * ft : y + 6 + ft
          const yIcon = dir < 0 ? yTime - ft - gap - 0.15 * fi : yTime + gap + fi
          return (
            <g key={label} pointerEvents="none">
              <title>{`${label} ${fmtClock(t)}`}</title>
              {/* the ring's outer edge = today's point's blue disc (r 4), v1.42.0 */}
              <circle cx={x} cy={y} r="3.4" fill="var(--bg)" stroke={col} strokeWidth="1.2" />
              <text x={x} y={yTime} textAnchor="middle" fontSize={ft} fill={col} fontFamily="monospace" fontWeight="700"
                stroke="var(--bg)" strokeWidth="2.5" paintOrder="stroke">{fmtClock(t)}</text>
              <text x={x} y={yIcon} textAnchor="middle" fontSize={fi}>{icon}</text>
            </g>
          )
        })}
        {hm != null && (pinned ? <CursorLine x={mx(hm)} y0={P.top} y1={P.top + ph} />
          : <line x1={mx(hm)} y1={P.top} x2={mx(hm)} y2={P.top + ph} stroke="var(--text2)" strokeWidth="0.8" strokeDasharray="3 2" pointerEvents="none" />)}
        </g>
      </svg>
      {zoomed && <button onClick={() => setWin({ m0: 0, m1: DAY_MIN })} className="hp-focus-visible" title={tr('Whole day')} aria-label={tr('Show the whole day')}
        style={{ position: 'absolute', left: `${P.left / CW * 100}%`, bottom: `${(H - axisY + 6) / H * 100}%`, transform: 'translate(4px, 0)', padding: '1px 8px', borderRadius: 'var(--r-sm)',
          border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', fontSize: 'var(--fs-xs)', fontFamily: 'var(--mono)', cursor: 'pointer', zIndex: 2 }}>1×</button>}
        {/* The figures sit on their points (v1.11.0): energy so far and the current load on today's point, the
            predicted total and its gap to the best similar day (the day's limit) on the last point */}
        {/* the time now, bold; under the point, larger (v1.29.0): the energy so far and the current load */}
        {/* today's point (v1.37.0): the energy so far and the current load above it, a little smaller; the time under it */}
        {/* late in the day today's point nears the prediction's and their labels would overlap (v1.54.0): today's
            figures then go under-left of its point, the time first */}
        {isNum(curV) && inWin(nowMin) && !nearEnd && <PointLabel x={mx(nowMin)} y={vy(curV)} W={CW} H={H} place="below" lines={[{ text: fmtHM(nowMin), bold: true }]} />}
        {/* yen (v1.54.0): the bill so far, its electricity and water, then the energy and the load */}
        {isNum(curV) && inWin(nowMin) && <PointLabel x={mx(nowMin)} y={vy(curV)} W={CW} H={H} place={nearEnd ? 'below-left' : 'above'} lines={[
          // v1.59.0: today's point carries the time and the current load only (the bill and the energy so far are
          // in the cursor's tooltip and in the prediction's figure)
          ...(nearEnd ? [{ text: fmtHM(nowMin), bold: true }] : []),
          { text: isNum(liveW) ? `⚡ ${fmtW(liveW)}` : tr('⚡ no live sample'), bold: true, size: 'var(--fs-sm)' },
          // v1.97.0: the measurement's error, from the CTs' end-to-end checks (unknown when a CT was never checked)
          ...(isNum(liveW) && totalErr ? [{ text: `± ${totalErr.bound.toFixed(1)} %`, fill: 'var(--text3)' }] : []),
          ...(isNum(coverage) && coverage < 0.95 ? [{ text: `coverage ${fmtPct(coverage)}`, fill: 'var(--warn)' }] : []),
        ]} />}
        {/* the day's prediction (v1.19.0): "3.46kWh ・ ¥153" / "vs best 3.0kWh (+14%)", the gap coloured by gapColor */}
        {/* always above its point (v1.22.0): the plot makes room for it (headroom above) */}
        {/* the day's prediction beside its best similar day (v1.41.0): "3.0kWh・3.79kWh" / "¥135・¥163" / "(+25%)",
            the best day's figures first, grey and smaller (a reference, not today), the gap coloured by gapColor */}
        {/* yen (v1.54.0): the bills first ("¥135・¥163"), then the predicted electricity and water, then the energy */}
        {pred && inWin(DAY_MIN) && <PointLabel x={mx(DAY_MIN)} y={vy(Y(DAY_MIN, pred.total))} W={CW} H={H} place="above-left" lines={yen ? billLines({ cost: yenOf(DAY_MIN, pred.total), ref: best?.total > 0 ? yenOf(DAY_MIN, best.total) : null, kwh: pred.total, refKwh: best?.total }) : best?.total > 0 ? (() => {
          const d = pred.total / best.total - 1, ref = { fill: 'var(--text3)', size: 'var(--fs-xs)' }
          return [
            { parts: [{ text: `${best.total.toFixed(1)}kWh`, ...ref }, { text: '・', ...ref }, { text: `${pred.total.toFixed(2)}kWh`, bold: true }] },
            { parts: [{ text: fmtYen(costBest), ...ref }, { text: '・', ...ref }, { text: fmtYen(costPred), bold: true }], size: 'var(--fs-sm)' },
            { text: `(${d > 0 ? '+' : ''}${Math.round(d * 100)}%)`, fill: gapColor(d), bold: true },
          ] })() : [{ text: `${pred.total.toFixed(2)}kWh・${fmtYen(costPred)}`, bold: true }]} />}
      {hm != null && <ChartTooltip x={mx(hm)} title={fmtHM(hm)} rows={rows} />}
    </div>
  )
}

// Figures attached to a point of a chart, as HTML over the SVG so their size does not shrink with the chart
// on a phone. place: 'above-left', 'below-left' (text ends left of the point), 'above-right' or 'below-right'. Haloed for lines and bands.
// Colour of the gap between the day's prediction and its best similar day (v1.19.0): below it = a new best
// (green), up to 10 % above yellow, up to 15 % orange, more red
const gapColor = d => d < 0 ? 'var(--ok)' : d <= 0.10 ? '#E3C341' : d <= 0.15 ? 'var(--warn)' : 'var(--danger)'

// The figure of a predicted end, day or month (v1.56.0), in yen:
//   200.5kWh・257.0kWh : ⚡¥9,911    the reference's kWh (grey, small) beside the prediction's, then the electricity
//   💧¥3,100                         the water
//   ¥10,867・¥13,011                  the reference's bill (grey, small) beside the prediction's (the largest)
//   +¥2,144 (+20%)                   beyond the reference, in yen and in share of its bill, coloured by gapColor
// cost and ref: { elec, water, total } (ref null without a reference). Without a cost, the kWh alone.
function billLines({ cost, ref, kwh, refKwh, digits = 2 }) {
  const grey = { fill: 'var(--text3)', size: 'var(--fs-xs)' }, big = { bold: true, size: 'var(--fs-sm)' }
  const kwhParts = [...(ref && isNum(refKwh) ? [{ text: `${refKwh.toFixed(1)}kWh`, ...grey }, { text: '・', ...grey }] : []), { text: `${kwh.toFixed(digits)}kWh`, ...big }]
  if (!cost) return [{ parts: kwhParts }]
  const out = [
    { parts: [...kwhParts, { text: ' : ', ...grey }, { text: `⚡${fmtYen(cost.elec)}`, ...big }] },   // v1.57.0: the yen on the right edge
    { parts: [{ text: `💧${fmtYen(cost.water)}`, ...big }, ...(cost.internet > 0 ? [{ text: ' ', ...grey }, { text: <><NetIcon />{fmtYen(cost.internet)}</>, ...big }] : [])] },
    { parts: [...(ref ? [{ text: fmtYen(ref.total), ...grey }, { text: '・', ...grey }] : []), { text: fmtYen(cost.total), bold: true, size: 'var(--fs-base)' }] },
  ]
  if (ref?.total > 0) {
    const dy = cost.total - ref.total, d = dy / ref.total
    out.push({ text: `${dy >= 0 ? '+' : '−'}${fmtYen(Math.abs(dy))} (${d > 0 ? '+' : ''}${Math.round(d * 100)}%)`, fill: gapColor(d), bold: true, size: 'var(--fs-sm)' })
  }
  return out
}

// Height of a PointLabel of n lines in CSS pixels (first line --fs-sm, the others --fs-xs, line-height 1.25,
// 6 px off the point): used to keep room above a point so its label never covers the weather strip
const labelPx = (n, k) => (12 + 11 * Math.max(0, n - 1)) * k * 1.25 + 8
// Extra top padding (viewBox units) so that a point at fraction frac of the plot height from the top
// (0 = top) has `room` units above it: room <= frac * (ph - extra) + extra
const headroom = (room, frac, ph) => frac >= 1 ? 0 : Math.max(0, (room - frac * ph) / (1 - frac))

function PointLabel({ x, y, W, H, lines, place = 'above-left' }) {
  return (
    <div aria-hidden="true" style={{ position: 'absolute', left: `${x / W * 100}%`, top: `${y / H * 100}%`, pointerEvents: 'none',
      transform: { 'above-left': 'translate(calc(-100% - 8px), calc(-100% - 6px))', 'below-left': 'translate(calc(-100% - 8px), 6px)', 'below-right': 'translate(8px, 8px)', 'above-right': 'translate(8px, calc(-100% - 6px))', above: 'translate(-50%, calc(-100% - 14px))', below: 'translate(-50%, 12px)' }[place],
      textAlign: place === 'above' || place === 'below' ? 'center' : place.endsWith('left') ? 'right' : 'left',
      fontFamily: 'var(--mono)', lineHeight: 1.25, whiteSpace: 'nowrap',
      textShadow: '0 0 3px var(--bg), 0 0 3px var(--bg), 0 0 6px var(--bg)' }}>
      {lines.map((l, i) => (
        <div key={i} style={{ fontSize: `calc(${l.size || (i === 0 ? 'var(--fs-sm)' : 'var(--fs-xs)')} * var(--chart-k, 1))`, fontWeight: l.bold ? 700 : 500, color: l.fill || 'var(--text)' }}>
          {l.parts ? l.parts.map((p, j) => <span key={j} style={{ color: p.fill || 'inherit', fontWeight: p.bold ? 700 : p.fill ? 500 : undefined, fontSize: p.size ? `calc(${p.size} * var(--chart-k, 1))` : undefined }}>{p.text}</span>) : l.text}</div>
      ))}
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

function PeakTimeline24h(){
  const now=new Date()
  const currentHour=now.getHours()+now.getMinutes()/60
  const curPeriod=getCurrentPeriod()

  return(
    <div className="hp-card" style={{marginBottom:'var(--sp-3)'}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'var(--sp-3)'}}>
        <div className="hp-eyebrow">{tr('24h Tariff · Japan')}</div>
        <div style={{fontSize:'var(--fs-sm)',fontWeight:700,color:curPeriod.textColor}}>
          {curPeriod.label} · {tr('Now')}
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
// Salary, bonuses and account (v1.60.0; v1.61.0: companies, 0-2 bonuses a year without names, the account balance,
// the next pay days enterable ahead). Every pay day so far with its amount; one without an amount is shown in the
// warning colour (the top-bar prompt asks for it too)
function IncomeEditor({ inc, setInc, S, lab }) {
  const sec = { display:'flex',alignItems:'center',gap:'var(--sp-2)',fontSize:'var(--fs-sm)',fontWeight:700,color:'var(--ok)',marginBottom:'var(--sp-2)',cursor:'pointer' }
  if (!inc) return <div style={{ marginBottom:'var(--sp-4)', fontSize:'var(--fs-xs)', color:'var(--text3)' }}>{tr('💴 Income: editable once the Pi\'s copy is read (it is never kept in this browser).')}</div>
  const sal = { enabled:false, company:'', startDate:'', payDay:{ mode:'last', day:null }, amounts:{}, ...(inc.salary || {}) }
  const bon = { enabled:false, company:'', startDate:'', items:[], amounts:{}, ...(inc.bonuses || {}) }
  const acc = { balance:null, asOf:'', ...(inc.account || {}) }
  const setSal = patch => setInc(i => ({ ...i, salary:{ ...sal, ...(i.salary || {}), ...patch } }))
  const setBon = patch => setInc(i => ({ ...i, bonuses:{ ...bon, ...(i.bonuses || {}), ...patch } }))
  const setAcc = patch => setInc(i => ({ ...i, account:{ ...acc, ...(i.account || {}), ...patch } }))
  // v1.65.0: the salary's rows under the salary, the bonuses' under the bonuses (they were after both, easy to miss)
  // v1.68.0: 24 months, as the top-bar prompt asks (12 hid the pay funding January 1st, needed by the year calendar)
  const pays = payments(inc, Date.now(), 24, { upcoming:true })
  const salPays = pays.filter(p => p.kind === 'salary' && !p.fixed), bonPays = pays.filter(p => p.kind === 'bonus')
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  const num = v => { const x = parseFloat(String(v).replace(/[,¥\s]/g, '')); return Number.isFinite(x) ? x : null }
  const today = ymdOf(Date.now())   // v1.99.0: the local day (UTC gave the day before until 9:00 in Japan)
  const ruleMissing = sal.enabled && sal.payDay?.mode === 'day' && !sal.payDay?.day
  const setCount = n => {
    const items = Array.from({ length:n }, (_, i) => bon.items[i] || { id:`b${i + 1}`, label:'', month:i ? 12 : 6, day:null })
    setBon({ items, enabled:n > 0 })
  }
  const amountRow = p => {
    const missing = p.amount == null && !p.upcoming
    return (
      <div key={p.key} style={{ display:'grid', gridTemplateColumns:'1fr 120px', gap:'var(--sp-2)', alignItems:'center', padding:'2px 0' }}>
        <span style={{ fontSize:'var(--fs-xs)', color: missing ? 'var(--warn)' : 'var(--text2)', fontWeight: missing ? 700 : 400 }}>
          {missing && '⚠ '}{p.label} · {new Date(p.date).toLocaleDateString(locale(), { month:'short', day:'numeric' })}{p.upcoming && <span style={{ color:'var(--text3)' }}> {tr('(upcoming)')}</span>}</span>
        <input inputMode="numeric" style={{ ...S, borderColor: missing ? 'var(--warn)' : undefined, borderWidth: missing ? 1.5 : undefined }} placeholder={missing ? 'missing' : '¥'}
          value={p.amount ?? ''} onChange={e => setInc(i => withAmount(i, p, num(e.target.value)))} />
      </div>
    )
  }
  return (
    <div style={{ marginBottom:'var(--sp-4)' }}>
      {/* switched on without a start date: from this month (else the last 12 months would all be asked for) */}
      <label style={sec}><input type="checkbox" checked={!!sal.enabled} onChange={e => setSal({ enabled:e.target.checked, ...(e.target.checked && !sal.startDate ? { startDate:today.slice(0, 8) + '01' } : {}) })}/>{tr('💴 Salary')}</label>
      {sal.enabled && <div style={{ marginBottom:'var(--sp-3)' }}>
        <div style={{ marginBottom:'var(--sp-2)' }}>{lab(tr('Company'))}<input style={S} value={sal.company || ''} onChange={e => setSal({ company:e.target.value })}/></div>
        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:'var(--sp-2)' }}>
          <div>{lab(tr('From'))}<input type="date" style={S} value={sal.startDate || ''} onChange={e => setSal({ startDate:e.target.value })}/></div>
          <div>{lab(tr('Paid on'))}
            <select style={S} value={sal.payDay?.mode || 'last'} onChange={e => setSal({ payDay:{ ...sal.payDay, mode:e.target.value } })}>
              <option value="last">{tr('the last business day')}</option><option value="day">{tr('a day of the month')}</option></select></div>
          {sal.payDay?.mode === 'day' && <div>{lab(tr('Day'))}
            <input type="number" min="1" max="31" style={{ ...S, borderColor: ruleMissing ? 'var(--warn)' : undefined }} value={sal.payDay?.day || ''} placeholder="25"
              onChange={e => setSal({ payDay:{ ...sal.payDay, day:parseInt(e.target.value, 10) || null } })}/></div>}
        </div>
        {ruleMissing && <div style={{ fontSize:'var(--fs-2xs)', color:'var(--warn)', marginTop:4 }}>{tr('Set the day of the month to list the pay days.')}</div>}
        {/* v1.62.0: a fixed salary is entered once; a varying one month by month in the list below */}
        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'var(--sp-2)', alignItems:'end', marginTop:'var(--sp-2)' }}>
          <label style={{ display:'flex', alignItems:'center', gap:'var(--sp-2)', fontSize:'var(--fs-xs)', color:'var(--text2)', cursor:'pointer', paddingBottom:8 }}>
            <input type="checkbox" checked={!!sal.fixed} onChange={e => setSal({ fixed:e.target.checked })}/>{tr('The same amount every month')}</label>
          {sal.fixed && <div>{lab(tr('Amount received (¥)'))}
            <input inputMode="numeric" style={{ ...S, borderColor: !(sal.fixedAmount > 0) ? 'var(--warn)' : undefined }} value={sal.fixedAmount ?? ''} placeholder={tr('missing')}
              onChange={e => setSal({ fixedAmount:num(e.target.value) })}/></div>}
        </div>
        {!sal.fixed && <div style={{ marginTop:'var(--sp-2)' }}>
          {lab(tr('Received each month (the last 12 and the next)'))}
          {salPays.length ? salPays.map(amountRow) : <div style={{ fontSize:'var(--fs-2xs)', color:'var(--text3)' }}>{tr('No pay day yet: check "From" and "Paid on".')}</div>}
        </div>}
      </div>}
      <div style={{ ...sec, cursor:'default' }}>🎁 Bonuses
        <select style={{ ...S, width:'auto', marginLeft:'auto' }} value={bon.enabled ? bon.items.length : 0} onChange={e => setCount(parseInt(e.target.value, 10))} aria-label={tr('Bonuses per year')}>
          <option value={0}>{tr('none')}</option><option value={1}>{tr('once a year')}</option><option value={2}>{tr('twice a year')}</option></select></div>
      {bon.enabled && bon.items.length > 0 && <div style={{ marginBottom:'var(--sp-3)' }}>
        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'var(--sp-2)', marginBottom:'var(--sp-2)' }}>
          <div>{lab(tr('Company'))}<input style={S} value={bon.company || ''} placeholder={sal.company || ''} onChange={e => setBon({ company:e.target.value })}/></div>
          <div>{lab(tr('From'))}<input type="date" style={S} value={bon.startDate || ''} onChange={e => setBon({ startDate:e.target.value })}/></div>
        </div>
        {bon.items.map((b, i) => (
          <div key={b.id} style={{ display:'grid', gridTemplateColumns:'70px 1fr 1fr', gap:'var(--sp-2)', alignItems:'center', marginBottom:4 }}>
            <span style={{ fontSize:'var(--fs-xs)', color:'var(--text2)' }}>Bonus {i + 1}</span>
            <select style={S} value={b.month} aria-label={`Bonus ${i + 1} month`} onChange={e => setBon({ items: bon.items.map((x, j) => j === i ? { ...x, month:parseInt(e.target.value, 10) } : x) })}>
              {MONTHS.map((m, k) => <option key={m} value={k + 1}>{m}</option>)}</select>
            <input type="number" min="1" max="31" style={S} value={b.day || ''} placeholder={tr('day (empty: last business day)')} aria-label={`Bonus ${i + 1} day`}
              onChange={e => setBon({ items: bon.items.map((x, j) => j === i ? { ...x, day:parseInt(e.target.value, 10) || null } : x) })}/>
          </div>
        ))}
      </div>}
      {bonPays.length > 0 && <div style={{ marginBottom:'var(--sp-3)' }}>
        {lab(tr('Bonuses received (and the next ones)'))}
        {bonPays.map(amountRow)}
      </div>}
      <div style={{ ...sec, color:'var(--text)', cursor:'default' }}>{tr('🏦 Account')}</div>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'var(--sp-2)' }}>
        <div>{lab(tr('Balance (¥)'))}<input inputMode="numeric" style={S} value={acc.balance ?? ''} placeholder={tr('the amount on the account now')}
          onChange={e => setAcc({ balance:num(e.target.value), asOf:today })}/></div>
        <div>{lab(tr('As of'))}<input type="date" style={S} value={acc.asOf || ''} onChange={e => setAcc({ asOf:e.target.value })}/></div>
      </div>
      <div style={{ fontSize:'var(--fs-2xs)', color:'var(--text3)', marginTop:'var(--sp-1)' }}>{tr('A starting point: every salary and bonus paid after this date is added, the spending of the contract is taken off day by day.')}</div>
      <div style={{ fontSize:'var(--fs-2xs)', color:'var(--text3)', marginTop:'var(--sp-1)' }}>{tr('A pay day on a weekend or a national holiday moves to the business day before. Kept on the Pi only.')}</div>
    </div>
  )
}

// How a category is paid (v1.69.0, energy/bills.js): debited from an account (its name only), or a paper bill paid
// at a konbini, its amount entered month by month, replacing what is computed for that month. Gas: its bills are
// always entered (not measured here). The months gone since the start (water: the billing periods), the newest
// first; a missing one in the warning colour, as the top-bar prompt asks for it.
// v1.70.0, optional (the electricity): the month rows always shown, debited or not, a missing one not highlighted
// (only a month entered replaces the computed electricity: the months before the measurements)
// v1.71.0: every month back to the start date (without one: a year, then "an earlier year" a year at a time);
// computedOf(key) -> { yen, kwh, days, nd } shows what the dashboard computed beside what was paid, and the gap
function PaymentEditor({ cat, x, setX, form, S, lab, gas, name, id, compact, optional, months = 12, computedOf }) {
  const pay = { method: gas ? 'paper' : 'auto', account: '', bills: {}, ...(x?.payment || {}) }
  const setPay = patch => setX({ payment: { ...pay, ...patch } })
  const showBills = gas || optional || pay.method === 'paper'
  const [back, setBack] = useState(months)
  const rows = showBills ? billRows(form, cat, { ...x, payment: pay }, Date.now(), back, { waterPeriodOf, id, name, toStart: true }) : []
  const noStart = !x?.startDate
  const warnMissing = gas || pay.method === 'paper'
  const num = v => { const n = parseFloat(String(v).replace(/[,¥\s]/g, '')); return Number.isFinite(n) && n >= 0 ? n : null }
  const setBill = (key, v) => { const bills = { ...(pay.bills || {}) }; if (v == null) delete bills[key]; else bills[key] = v; setPay({ bills }) }
  const [open, setOpen] = useState(false)
  const shown = open ? rows : rows.slice(0, 3)
  return (
    <div style={{ marginTop: compact ? 2 : 'var(--sp-2)', marginBottom: compact ? 'var(--sp-2)' : 0 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--sp-2)' }}>
        <div>{!compact && lab(tr('Paid by'))}<select style={{ ...S, ...(compact ? { fontSize: 'var(--fs-xs)', padding: '4px 8px' } : {}) }} value={pay.method} aria-label={tr('{name}: paid by', { name })}
          onChange={e => setPay({ method: e.target.value })}>
          <option value="auto">{tr('🏦 Automatic debit')}</option><option value="paper">{tr('🧾 Paper bill (konbini)')}</option></select></div>
        {pay.method === 'auto'
          ? <div>{!compact && lab(tr('Account'))}<input style={{ ...S, ...(compact ? { fontSize: 'var(--fs-xs)', padding: '4px 8px' } : {}) }} value={pay.account || ''} placeholder={tr('Bank or card, e.g. SMBC')}
              aria-label={`${name}: account`} onChange={e => setPay({ account: e.target.value })} /></div>
          : <div style={{ alignSelf: 'end', fontSize: 'var(--fs-2xs)', color: 'var(--text3)', paddingBottom: 6 }}>{tr('paid at a konbini')}</div>}
      </div>
      {showBills && rows.length > 0 && <div style={{ marginTop: 'var(--sp-2)' }}>
        {computedOf && <div style={{ display: 'grid', gridTemplateColumns: '1fr 150px 100px 50px', gap: 'var(--sp-2)', fontSize: 'var(--fs-2xs)', color: 'var(--text3)' }}>
          <span /><span style={{ textAlign: 'right' }}>{tr('computed')}</span><span>{tr('paid')}</span><span style={{ textAlign: 'right' }}>{tr('gap')}</span></div>}
        {shown.map(r => { const missing = r.amount == null && warnMissing, c = computedOf?.(r.key)
          const gap = c && c.yen > 0 && r.amount != null ? r.amount / c.yen - 1 : null
          const gapC = gap == null ? 'var(--text3)' : Math.abs(gap) < 0.03 ? 'var(--ok)' : Math.abs(gap) < 0.1 ? '#E3C341' : Math.abs(gap) < 0.2 ? 'var(--warn)' : 'var(--danger)'
          return (
            <div key={r.key} style={{ display: 'grid', gridTemplateColumns: computedOf ? '1fr 150px 100px 50px' : '1fr 120px', gap: 'var(--sp-2)', alignItems: 'center', padding: '2px 0' }}>
              <span style={{ fontSize: 'var(--fs-xs)', color: missing ? 'var(--warn)' : 'var(--text2)', fontWeight: missing ? 700 : 400 }}>{missing && '⚠ '}{r.label}</span>
              {computedOf && <span style={{ textAlign: 'right', fontFamily: 'var(--mono)', fontSize: 'var(--fs-xs)', color: c ? 'var(--text2)' : 'var(--text3)' }}
                title={c ? tr('{kwh} kWh measured over {days} of {nd} days', { kwh: c.kwh.toFixed(1), days: c.days, nd: c.nd }) : tr('no measurements this month')}>
                {c ? <>{fmtYen(c.yen)} <span style={{ color: 'var(--text3)' }}>{Math.round(c.kwh)}kWh{c.days < c.nd ? ` ${c.days}/${c.nd}d` : ''}</span></> : '—'}</span>}
              <input inputMode="numeric" style={{ ...S, padding: '4px 8px', borderColor: missing ? 'var(--warn)' : undefined }} placeholder={missing ? 'missing' : r.amount == null ? (computedOf ? 'paid ¥' : 'computed') : '¥'}
                aria-label={`${r.label} bill`} defaultValue={r.amount ?? ''} onBlur={e => setBill(r.key, num(e.target.value))} />
              {computedOf && <span style={{ textAlign: 'right', fontFamily: 'var(--mono)', fontSize: 'var(--fs-xs)', fontWeight: 700, color: gapC }}
                title={gap != null ? tr('Paid vs computed: the computed amount leaves out the fuel cost adjustment and the renewable surcharge') : ''}>
                {gap == null ? '' : `${gap > 0 ? '+' : ''}${(gap * 100).toFixed(1)}%`}</span>}
            </div>) })}
        {rows.length > 3 && <button onClick={() => setOpen(o => !o)} className="hp-focus-visible"
          style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', background: 'none', border: 'none', cursor: 'pointer', padding: '2px 0' }}>
          {open ? tr('Show fewer') : warnMissing ? tr('Show {n} more ({m} missing)', { n: rows.length - 3, m: rows.filter(r => r.amount == null).length }) : tr('Show {n} more', { n: rows.length - 3 })}</button>}
        {open && noStart && cat !== 'water' && <button onClick={() => setBack(b => b + 12)} className="hp-focus-visible"
          style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', background: 'none', border: 'none', cursor: 'pointer', padding: '2px 0', marginLeft: 'var(--sp-3)' }}>{tr('+ An earlier year')}</button>}
      </div>}
      {!compact && showBills && <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', marginTop: 4 }}>
        {gas ? tr('Not measured here: enter each bill. Until it comes, a month counts the latest bill before it (else the base fee).')
          : optional && pay.method !== 'paper' ? tr('Optional: a month entered replaces the computed electricity (the months before the measurements, for example). Left empty: computed from the measured kWh.')
          : tr('Each bill entered replaces the computed amount for its month; until then, the contract amount counts.')}</div>}
    </div>
  )
}

function migrateElec(c){
  const e=c?.utilities?.electricity
  if(!e||e.baseFeePerMonth!=null) return c
  return {...c,utilities:{...c.utilities,electricity:{...e,baseFeePerMonth:Math.round((e.standingChargePerDay||0)*30),standingChargePerDay:0,adjustPerKwh:0}}}
}

function ContractModal({contract,onSave,onCancel,sync,income,days=[]}){
  // v1.71.0: an older electricity gets its base fee from its standing charge (×30) and no adjustment
  const [form,setForm]=useState(()=>migrateElec(JSON.parse(JSON.stringify(contract||{
    name:'',validFrom:new Date().toISOString().slice(0,10),currency:'JPY',
    scope:{type:'global',id:null},
    utilities:{
      electricity:{enabled:true,standingChargePerDay:50,
        tiers:[{id:`t${Date.now()}`,label:'Tier 1',from:0,to:null,ratePerKwh:31}],
        peakSchedule:[]},
      water:{enabled:false},
      gas:{enabled:false},
    }
  }))))
  // water (v1.53.0): the bill, not a rate per m3 (no water meter here); an older contract gets the new fields empty
  const w0=form.utilities.water||{}
  const wf={startDate:'',amount:0,everyMonths:2,billDate:'',...w0,enabled:!!w0.enabled&&'amount' in w0}   // the old rate-per-m3 water starts off
  const setEl=patch=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,...patch}}}))
  const setW=patch=>setForm(f=>({...f,utilities:{...f.utilities,water:{startDate:'',amount:0,everyMonths:2,billDate:'',...(f.utilities.water||{}),...patch}}}))
  const today0=midnightOf(new Date()).getTime(), wDay=waterOfDay(today0,{utilities:{water:wf}}), wPer=waterPeriodOf(today0,{utilities:{water:wf}})
  const fmtD=ms=>new Date(ms).toLocaleDateString(locale(),{month:'short',day:'numeric'})
  const lab=t=><div style={{fontSize:'var(--fs-2xs)',color:'var(--text3)',marginBottom:3}}>{t}</div>
  const nf={startDate:'',amountPerMonth:0,...(form.utilities.internet||{}),enabled:!!form.utilities.internet?.enabled}
  const setN=patch=>setForm(f=>({...f,utilities:{...f.utilities,internet:{startDate:'',amountPerMonth:0,...(f.utilities.internet||{}),...patch}}}))
  const rf={provider:'',startDate:'',amountPerMonth:0,...(form.utilities.rent||{}),enabled:!!form.utilities.rent?.enabled}
  const setR=patch=>setForm(f=>({...f,utilities:{...f.utilities,rent:{provider:'',startDate:'',amountPerMonth:0,...(f.utilities.rent||{}),...patch}}}))
  // gas (v1.69.0): a bill entered every month, paid on paper by default
  const gf={provider:'',plan:'',startDate:'',baseFeePerMonth:0,payment:{method:'paper',account:'',bills:{}},...(form.utilities.gas||{}),enabled:!!form.utilities.gas?.enabled}
  const setG=patch=>setForm(f=>({...f,utilities:{...f.utilities,gas:{...gf,...(f.utilities.gas||{}),...patch}}}))
  // phone (v1.71.0): a variable bill every month, like the gas, debited by default
  const pf={provider:'',plan:'',startDate:'',baseFeePerMonth:0,payment:{method:'auto',account:'',bills:{}},...(form.utilities.phone||{}),enabled:!!form.utilities.phone?.enabled}
  const setP=patch=>setForm(f=>({...f,utilities:{...f.utilities,phone:{...pf,...(f.utilities.phone||{}),...patch}}}))
  const subs=form.subscriptions||[]
  // v1.71.0: what the dashboard computed for each month (its measured kWh priced with this form's tiers and base
  // fee, the entered bills left out), beside what was paid
  const kwhByMonth=useMemo(()=>{ const m=new Map(); for(const d of days){ const k=d.key.slice(0,7), o=m.get(k)||{kwh:0,days:0}; o.kwh+=d.kwh||0; o.days++; m.set(k,o) } return m },[days])
  const elecComputed=key=>{ const o=kwhByMonth.get(key); if(!o||!(o.kwh>0)) return null
    const [yy,mm]=key.split('-').map(Number), nd=new Date(yy,mm,0).getDate()
    const c=monthCost(o.kwh,nd,{...form,utilities:{...form.utilities,electricity:{...form.utilities.electricity,payment:undefined}}},new Date(yy,mm-1,1).getTime())
    return c?{yen:c.elec,kwh:o.kwh,days:o.days,nd}:null }
  const setSubs=list=>setForm(f=>({...f,subscriptions:list}))
  // the income is edited here and saved with the contract; null when the Pi's copy could not be read
  const [inc,setInc]=useState(()=>income?JSON.parse(JSON.stringify(income)):null)

  const mkTierId=()=>`t${Date.now()}`
  const S={width:'100%',padding:'var(--sp-2) var(--sp-3)',borderRadius:'var(--r-sm)',border:'0.5px solid var(--border)',background:'var(--bg3)',color:'var(--text)',fontSize:'var(--fs-sm)',fontFamily:'var(--mono)',outline:'none'}
  const el=form.utilities.electricity

  return(
    <Modal onClose={onCancel}>
      <div className="hp-card hp-card--elevated" style={{boxShadow:'var(--shadow-3)',padding:'var(--sp-5)',width:'min(500px,100%)',maxHeight:'88vh',overflow:'auto'}}>
        <div style={{fontSize:'var(--fs-md)',fontWeight:700,marginBottom:'var(--sp-1)'}}>{tr('Edit Contract')}</div>
        {/* where the contract lives (v1.54.0): on the Pi, the same on every device */}
        <div style={{fontSize:'var(--fs-2xs)',marginBottom:'var(--sp-4)',color:sync?.state==='error'?'var(--danger)':'var(--text3)'}}>
          {{pi:tr('Stored on the Pi: the same on every device.'),saving:tr('Saving on the Pi…'),loading:tr('Reading from the Pi…'),
            example:tr('Example values, not yours yet: saving stores them on the Pi for every device.')}[sync?.state]
            ||tr('⚠ Not stored on the Pi ({error}): this device shows its own copy.', { error: sync?.error || tr('unreachable') })}
        </div>
        <PeakTimeline24h />
        <div style={{fontSize:'var(--fs-2xs)',color:'var(--text3)',margin:'calc(-1 * var(--sp-2)) 0 var(--sp-4)'}}>
          {tr('Reference pattern only: costs use the contract tiers below, not these periods.')}
        </div>

        {/* "Valid from" removed (v1.53.0): it priced nothing; each utility has its own start date */}
        <div style={{marginBottom:'var(--sp-4)'}}>
          <div style={{fontSize:'var(--fs-2xs)',color:'var(--text3)',marginBottom:3}}>{tr('Name')}</div>
          <input style={S} value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))} placeholder={tr('e.g. TEPCO Standard')}/>
        </div>

        {/* Electricity section */}
        <div style={{marginBottom:'var(--sp-4)'}}>
          {/* v1.62.0: electricity can be switched off like the others (the charts then stay in kWh) */}
          <label style={{display:'flex',alignItems:'center',gap:'var(--sp-2)',fontSize:'var(--fs-sm)',fontWeight:700,color:ELEC_C,marginBottom:'var(--sp-3)',cursor:'pointer'}}>
            <input type="checkbox" checked={el.enabled!==false} onChange={e=>setEl({enabled:e.target.checked})}/>{tr('⚡ Electricity')}</label>
          {el.enabled!==false&&<>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'var(--sp-2)',marginBottom:'var(--sp-2)'}}>
            <div>{lab(tr('Company'))}<input style={S} value={el.provider||''} placeholder={tr('e.g. TEPCO')} onChange={e=>setEl({provider:e.target.value})}/></div>
            <div>{lab(tr('Plan (optional)'))}<input style={S} value={el.plan||''} onChange={e=>setEl({plan:e.target.value})}/></div>
          </div>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:'var(--sp-2)',marginBottom:'var(--sp-2)'}}>
            <div>{lab(tr('Start date'))}
              <input type="date" style={S} value={el.startDate||''} onChange={e=>setEl({startDate:e.target.value})}/></div>
            {/* v1.71.0: a base fee per month (基本料金), no standing charge per day nor per-kWh adjustment */}
            <div>{lab(tr('Base fee / month (¥)'))}
              <input type="number" style={S} value={el.baseFeePerMonth??''} placeholder="基本料金" onChange={e=>setEl({baseFeePerMonth:e.target.value===''?null:parseFloat(e.target.value)||0})}/></div>
            <div/>
          </div>
          <div style={{fontSize:'var(--fs-2xs)',color:'var(--text3)',marginBottom:'var(--sp-3)'}}>
            {tr("Days before the start date are not priced. The base fee is shared by the days of each month. The bill's fuel cost adjustment (燃料費調整額) and renewable surcharge (再エネ賦課金) are not counted: compare the kWh below to judge the measurements.")}
          </div>
          <div style={{fontSize:'var(--fs-2xs)',color:'var(--text3)',marginBottom:'var(--sp-2)'}}>{tr('Consumption tiers')}</div>
          {el.tiers.map((tier,i)=>(
            <div key={tier.id} style={{display:'grid',gridTemplateColumns:'1fr 64px 64px 76px 24px',gap:4,marginBottom:'var(--sp-1)'}}>
              <input style={{...S,fontSize:'var(--fs-xs)'}} value={tier.label} onChange={e=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,tiers:f.utilities.electricity.tiers.map((t,j)=>j===i?{...t,label:e.target.value}:t)}}}))} placeholder={tr('Label')}/>
              <input type="number" style={{...S,fontSize:'var(--fs-xs)'}} value={tier.from} onChange={e=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,tiers:f.utilities.electricity.tiers.map((t,j)=>j===i?{...t,from:parseFloat(e.target.value)||0}:t)}}}))}/>
              <input type="number" style={{...S,fontSize:'var(--fs-xs)'}} value={tier.to??''} onChange={e=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,tiers:f.utilities.electricity.tiers.map((t,j)=>j===i?{...t,to:e.target.value===''?null:parseFloat(e.target.value)}:t)}}}))} placeholder="∞"/>
              <input type="number" step="0.01" style={{...S,fontSize:'var(--fs-xs)'}} value={tier.ratePerKwh} onChange={e=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,tiers:f.utilities.electricity.tiers.map((t,j)=>j===i?{...t,ratePerKwh:parseFloat(e.target.value)||0}:t)}}}))} placeholder={tr('¥/kWh')}/>
              {el.tiers.length>1&&<button onClick={()=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,tiers:f.utilities.electricity.tiers.filter((_,j)=>j!==i)}}}))} className="hp-focus-visible" style={{background:'none',border:'none',color:'var(--danger)',cursor:'pointer',fontSize:'var(--fs-base)'}}>✕</button>}
            </div>
          ))}
          <button onClick={()=>setForm(f=>({...f,utilities:{...f.utilities,electricity:{...f.utilities.electricity,tiers:[...f.utilities.electricity.tiers,{id:mkTierId(),label:`Tier ${f.utilities.electricity.tiers.length+1}`,from:f.utilities.electricity.tiers.at(-1)?.to||0,to:null,ratePerKwh:31}]}}}))}
            className="hp-focus-visible" style={{fontSize:'var(--fs-xs)',fontWeight:600,color:'var(--text3)',background:'none',border:'none',cursor:'pointer',marginBottom:'var(--sp-3)'}}>{tr('+ Add tier')}</button>
          <PaymentEditor cat="electricity" x={el} setX={setEl} form={form} S={S} lab={lab} name="Electricity" optional months={24} computedOf={elecComputed}/>
          </>}
        </div>

        {/* Water section (v1.53.0): the bill (fixed part + usage + sewerage), spread over its period */}
        <div style={{marginBottom:'var(--sp-4)'}}>
          <label style={{display:'flex',alignItems:'center',gap:'var(--sp-2)',fontSize:'var(--fs-sm)',fontWeight:700,color:WATER_C,marginBottom:'var(--sp-3)',cursor:'pointer'}}>
            <input type="checkbox" checked={!!wf.enabled} onChange={e=>setW({enabled:e.target.checked})}/>{tr('💧 Water')}</label>
          {wf.enabled&&<>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'var(--sp-2)',marginBottom:'var(--sp-2)'}}>
            <div>{lab(tr('Company'))}<input style={S} value={wf.provider||''} placeholder={tr('e.g. Tokyo Waterworks')} onChange={e=>setW({provider:e.target.value})}/></div>
            <div>{lab(tr('Plan (optional)'))}<input style={S} value={wf.plan||''} onChange={e=>setW({plan:e.target.value})}/></div>
          </div>
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'var(--sp-2)',marginBottom:'var(--sp-2)'}}>
              <div>{lab(tr('Start date'))}
                <input type="date" style={S} value={wf.startDate||''} onChange={e=>setW({startDate:e.target.value})}/></div>
              <div>{lab(tr('Bill amount (¥)'))}
                <input type="number" style={S} value={wf.amount||''} placeholder="e.g. 6100" onChange={e=>setW({amount:parseFloat(e.target.value)||0})}/></div>
              <div>{lab(tr('Billed every'))}
                <select style={S} value={wf.everyMonths} onChange={e=>setW({everyMonths:parseInt(e.target.value,10)})}>
                  <option value={1}>{tr('month')}</option><option value={2}>{tr('2 months')}</option><option value={3}>{tr('3 months')}</option></select></div>
              <div>{lab(tr('A billing date (any bill)'))}
                <input type="date" style={S} value={wf.billDate||''} onChange={e=>setW({billDate:e.target.value})}/></div>
            </div>
            <div style={{fontSize:'var(--fs-2xs)',color:'var(--text3)'}}>
              {wDay>0&&wPer?<>≈ <b style={{fontFamily:'var(--mono)',color:'var(--text2)'}}>{tr('{v}/day', { v: fmtYen(wDay) })}</b> {tr('in the current period ({from} → {to}), added to the day, the month and the year.', { from: fmtD(wPer.start), to: fmtD(wPer.end) })} </>:tr('Amount and a billing date needed.')+' '}
              {tr('The amount of your latest bill (basic charge, usage and sewerage); not measured here, so it is spread evenly over its days.')}
            </div>
            <PaymentEditor cat="water" x={wf} setX={setW} form={form} S={S} lab={lab} name="Water"/>
          </>}
        </div>

        {/* Internet (v1.60.0): a fixed amount per month */}
        <div style={{marginBottom:'var(--sp-4)'}}>
          <label style={{display:'flex',alignItems:'center',gap:'var(--sp-2)',fontSize:'var(--fs-sm)',fontWeight:700,color:INTERNET_C,marginBottom:'var(--sp-3)',cursor:'pointer'}}>
            <input type="checkbox" checked={!!nf.enabled} onChange={e=>setN({enabled:e.target.checked})}/><NetIcon/> {tr('Internet')}</label>
          {nf.enabled&&<>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'var(--sp-2)',marginBottom:'var(--sp-2)'}}>
            <div>{lab(tr('Company'))}<input style={S} value={nf.provider||''} placeholder={tr('e.g. NURO')} onChange={e=>setN({provider:e.target.value})}/></div>
            <div>{lab(tr('Plan (optional)'))}<input style={S} value={nf.plan||''} onChange={e=>setN({plan:e.target.value})}/></div>
          </div>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'var(--sp-2)'}}>
            <div>{lab(tr('Start date'))}
              <input type="date" style={S} value={nf.startDate||''} onChange={e=>setN({startDate:e.target.value})}/></div>
            <div>{lab(tr('Amount per month (¥)'))}
              <input type="number" style={S} value={nf.amountPerMonth||''} placeholder="e.g. 6200" onChange={e=>setN({amountPerMonth:parseFloat(e.target.value)||0})}/></div>
          </div>
          <PaymentEditor cat="internet" x={nf} setX={setN} form={form} S={S} lab={lab} name="Internet"/></>}
        </div>

        {/* Rent (v1.64.0): a fixed amount per month, in the month's bars and total (not in the day) */}
        <div style={{marginBottom:'var(--sp-4)'}}>
          <label style={{display:'flex',alignItems:'center',gap:'var(--sp-2)',fontSize:'var(--fs-sm)',fontWeight:700,color:RENT_C,marginBottom:'var(--sp-3)',cursor:'pointer'}}>
            <input type="checkbox" checked={!!rf.enabled} onChange={e=>setR({enabled:e.target.checked})}/><HomeIcon/> {tr('Rent')}</label>
          {rf.enabled&&<div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:'var(--sp-2)'}}>
            <div>{lab(tr('Landlord or agency'))}<input style={S} value={rf.provider||''} onChange={e=>setR({provider:e.target.value})}/></div>
            <div>{lab(tr('Start date'))}<input type="date" style={S} value={rf.startDate||''} onChange={e=>setR({startDate:e.target.value})}/></div>
            <div>{lab(tr('Amount per month (¥)'))}<input type="number" style={S} value={rf.amountPerMonth||''} onChange={e=>setR({amountPerMonth:parseFloat(e.target.value)||0})}/></div>
          </div>}
          {rf.enabled&&<PaymentEditor cat="rent" x={rf} setX={setR} form={form} S={S} lab={lab} name="Rent"/>}
        </div>

        {/* Gas (v1.69.0): not measured here; a bill entered every month, counted in the month like the rent */}
        <div style={{marginBottom:'var(--sp-4)'}}>
          <label style={{display:'flex',alignItems:'center',gap:'var(--sp-2)',fontSize:'var(--fs-sm)',fontWeight:700,color:GAS_C,marginBottom:'var(--sp-3)',cursor:'pointer'}}>
            <input type="checkbox" checked={!!gf.enabled} onChange={e=>setG({enabled:e.target.checked})}/>{tr('🔥 Gas')}</label>
          {gf.enabled&&<>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'var(--sp-2)',marginBottom:'var(--sp-2)'}}>
            <div>{lab(tr('Company'))}<input style={S} value={gf.provider||''} placeholder={tr('e.g. Tokyo Gas')} onChange={e=>setG({provider:e.target.value})}/></div>
            <div>{lab(tr('Plan (optional)'))}<input style={S} value={gf.plan||''} onChange={e=>setG({plan:e.target.value})}/></div>
            <div>{lab(tr('Start date'))}<input type="date" style={S} value={gf.startDate||''} onChange={e=>setG({startDate:e.target.value})}/></div>
            <div>{lab(tr('Base fee / month (¥)'))}<input type="number" style={S} value={gf.baseFeePerMonth||''} placeholder="基本料金" onChange={e=>setG({baseFeePerMonth:parseFloat(e.target.value)||0})}/></div>
          </div>
          <PaymentEditor cat="gas" x={gf} setX={setG} form={form} S={S} lab={lab} name="Gas" gas/></>}
        </div>

        {/* Phone (v1.71.0): variable, a bill entered every month like the gas */}
        <div style={{marginBottom:'var(--sp-4)'}}>
          <label style={{display:'flex',alignItems:'center',gap:'var(--sp-2)',fontSize:'var(--fs-sm)',fontWeight:700,color:PHONE_C,marginBottom:'var(--sp-3)',cursor:'pointer'}}>
            <input type="checkbox" checked={!!pf.enabled} onChange={e=>setP({enabled:e.target.checked})}/>{tr('📱 Phone')}</label>
          {pf.enabled&&<>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'var(--sp-2)',marginBottom:'var(--sp-2)'}}>
            <div>{lab(tr('Company'))}<input style={S} value={pf.provider||''} placeholder={tr('e.g. ahamo')} onChange={e=>setP({provider:e.target.value})}/></div>
            <div>{lab(tr('Plan (optional)'))}<input style={S} value={pf.plan||''} onChange={e=>setP({plan:e.target.value})}/></div>
            <div>{lab(tr('Start date'))}<input type="date" style={S} value={pf.startDate||''} onChange={e=>setP({startDate:e.target.value})}/></div>
            <div>{lab(tr('Plan amount / month (¥)'))}<input type="number" style={S} value={pf.baseFeePerMonth||''} placeholder={tr('the estimate before a bill')} onChange={e=>setP({baseFeePerMonth:parseFloat(e.target.value)||0})}/></div>
          </div>
          <PaymentEditor cat="phone" x={pf} setX={setP} form={form} S={S} lab={lab} name="Phone" gas/></>}
        </div>

        {/* Subscriptions (v1.64.0): any, a name and an amount per month */}
        <div style={{marginBottom:'var(--sp-4)'}}>
          <div style={{display:'flex',alignItems:'center',gap:'var(--sp-2)',fontSize:'var(--fs-sm)',fontWeight:700,color:SUBS_C,marginBottom:'var(--sp-2)'}}><SubIcon/> {tr('Subscriptions')}</div>
          {subs.map((x,i)=>(
            <div key={x.id} style={{display:'grid',gridTemplateColumns:'1fr 100px 130px 24px',gap:'var(--sp-2)',marginBottom:4}}>
              <input style={S} value={x.name||''} placeholder={tr('Name')} aria-label={tr('Subscription name')} onChange={e=>setSubs(subs.map((y,j)=>j===i?{...y,name:e.target.value}:y))}/>
              <input type="number" style={S} value={x.amountPerMonth||''} placeholder={tr('¥/month')} aria-label={tr('Amount per month')} onChange={e=>setSubs(subs.map((y,j)=>j===i?{...y,amountPerMonth:parseFloat(e.target.value)||0}:y))}/>
              <input type="date" style={S} value={x.startDate||''} title={tr('Start date (optional)')} aria-label={tr('Start date')} onChange={e=>setSubs(subs.map((y,j)=>j===i?{...y,startDate:e.target.value}:y))}/>
              <button onClick={()=>setSubs(subs.filter((_,j)=>j!==i))} aria-label={tr('Remove subscription')} style={{background:'none',border:'none',color:'var(--text3)',cursor:'pointer'}}>✕</button>
              <div style={{gridColumn:'1 / -1'}}><PaymentEditor cat="sub" x={x} id={x.id} name={x.name||'Subscription'} compact form={form} S={S} lab={lab}
                setX={patch=>setForm(f=>({...f,subscriptions:(f.subscriptions||[]).map(y=>y.id===x.id?{...y,...patch}:y)}))}/></div>
            </div>
          ))}
          <button onClick={()=>setSubs([...subs,{id:`s${Date.now().toString(36)}`,name:'',amountPerMonth:0,startDate:''}])} className="hp-focus-visible"
            style={{fontSize:'var(--fs-xs)',fontWeight:600,color:'var(--text3)',background:'none',border:'none',cursor:'pointer'}}>{tr('+ Add subscription')}</button>
          <div style={{fontSize:'var(--fs-2xs)',color:'var(--text3)',marginTop:4}}>{tr('Rent, gas, phone and subscriptions count in the month (its bars, its total, what is left of the salary), not in the day chart.')}</div>
        </div>

        {/* Income (v1.60.0): salary and bonuses, kept on the Pi only */}
        <IncomeEditor inc={inc} setInc={setInc} S={S} lab={lab} />

        {/* v1.65.0: always visible at the bottom of the card while it scrolls */}
        <div style={{display:'flex',gap:'var(--sp-2)',position:'sticky',bottom:'calc(-1 * var(--sp-5))',margin:'0 calc(-1 * var(--sp-5)) calc(-1 * var(--sp-5))',padding:'var(--sp-3) var(--sp-5) var(--sp-5)',background:'inherit',borderTop:'0.5px solid var(--border)',zIndex:1}}>
          <button className="hp-focus-visible" style={{flex:1,padding:'var(--sp-3) 0',borderRadius:'var(--r-sm)',border:'0.5px solid var(--border)',background:'var(--bg2)',color:'var(--text2)',cursor:'pointer',fontSize:'var(--fs-sm)'}} onClick={onCancel}>{tr('Cancel')}</button>
          <button className="hp-focus-visible" style={{flex:2,padding:'var(--sp-3) 0',borderRadius:'var(--r-sm)',border:'none',background:'var(--accent-vivid)',color:'#fff',cursor:'pointer',fontSize:'var(--fs-sm)',fontWeight:700}} onClick={()=>onSave(form,inc)}>{tr('Save')}</button>
        </div>
      </div>
    </Modal>
  )
}


// ─── UI atoms ──────────────────────────────────────────────────────────────────
function Legend({ items }) {
  return (
    <div style={{ display: 'flex', gap: 'var(--sp-3)', fontSize: 'calc(var(--fs-2xs) * (1 + (var(--chart-k, 1) - 1) / 2))', color: 'var(--text3)', flexWrap: 'wrap' }}>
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

// ─── Large view of one chart (v1.94.0) ──────────────────────────────────────────────────────────────────
// On a phone's portrait page the three charts are small, the same height, without their legends. A double tap
// on one opens it alone, full screen and in landscape, with its legend; a double tap (or ✕, or Escape) closes it.
// Android: the page goes full screen and the screen turns to landscape (Screen Orientation API, which needs full
// screen). Where the screen cannot be turned (iOS, a desktop window), the view itself is turned a quarter.

// A double tap, read from pointer events: the browsers do not all send dblclick for a touch. A tap is short and
// does not move; two taps close in time and place make a double tap. Buttons and fields keep their own taps.
function useDoubleTap(onDouble) {
  const s = useRef({ down: null, last: null })
  return {
    onPointerDown: e => { s.current.down = { t: e.timeStamp, x: e.clientX, y: e.clientY } },
    onPointerUp: e => {
      const d = s.current.down
      s.current.down = null
      if (!d || e.target.closest?.('button, input, select, textarea, a, [role="tab"]')) return
      if (e.timeStamp - d.t > TAP_MS || Math.hypot(e.clientX - d.x, e.clientY - d.y) > MOVE_PX) { s.current.last = null; return }
      const l = s.current.last
      if (l && e.timeStamp - l.t < DOUBLE_MS && Math.hypot(e.clientX - l.x, e.clientY - l.y) < DOUBLE_PX * 2) { s.current.last = null; onDouble() }
      else s.current.last = { t: e.timeStamp, x: e.clientX, y: e.clientY }
    },
  }
}

// One of the three charts of the portrait page: a third of the height each
function ZoomPanel({ onOpen, border, children }) {
  const tap = useDoubleTap(onOpen)
  return (
    <div {...tap} style={{ flex: '1 1 0', minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden',
      borderTop: border ? '0.5px solid var(--border)' : 'none' }}>{children}</div>
  )
}

function ChartZoom({ onClose, label, children }) {
  const ref = useRef(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const [vp, setVp] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }))
  const [hint, setHint] = useState(true)
  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    const onKey = e => { if (e.key === 'Escape') closeRef.current() }
    window.addEventListener('resize', onResize)
    document.addEventListener('keydown', onKey)
    const t = setTimeout(() => setHint(false), 2500)
    // leaving full screen with the system's back gesture closes the view too
    let locked = false
    const onFs = () => { if (locked && !document.fullscreenElement) closeRef.current() }
    document.addEventListener('fullscreenchange', onFs)
    if (window.matchMedia?.('(pointer: coarse)').matches && ref.current?.requestFullscreen) {
      ref.current.requestFullscreen({ navigationUI: 'hide' })
        .then(() => window.screen.orientation?.lock?.('landscape'))
        .then(() => { locked = true })
        .catch(() => { /* not allowed here: the view is turned instead */ })
    }
    return () => {
      window.removeEventListener('resize', onResize)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('fullscreenchange', onFs)
      clearTimeout(t)
      try { window.screen.orientation?.unlock?.() } catch { /* not supported */ }
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
    }
  }, [])
  const tap = useDoubleTap(() => closeRef.current())
  // still portrait (the screen could not be turned): the view is drawn landscape and turned a quarter to the left,
  // as the phone is held in landscape (its top on the left)
  const turn = vp.h > vp.w
  // inside the app's shell, for its theme; data-no-swipe: no swipe changes the tab under the view
  return createPortal(
    <div ref={ref} role="dialog" aria-modal="true" aria-label={label} data-no-swipe {...tap}
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'var(--bg)', overflow: 'hidden', touchAction: 'none' }}>
      <div style={{ position: 'absolute', top: turn ? vp.h : 0, left: 0, width: turn ? vp.h : vp.w, height: turn ? vp.w : vp.h,
        transform: turn ? 'rotate(-90deg)' : 'none', transformOrigin: 'top left', display: 'flex', flexDirection: 'column',
        paddingRight: 'var(--sp-7)' }}>
        {children}
        <button onClick={() => closeRef.current()} aria-label={tr('Close')} className="hp-focus-visible"
          style={{ position: 'absolute', top: 'var(--sp-2)', right: 'var(--sp-2)', width: 36, height: 36, borderRadius: '50%',
            border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', cursor: 'pointer', fontSize: 'var(--fs-md)' }}>✕</button>
        {hint && <div aria-hidden="true" style={{ position: 'absolute', bottom: 'var(--sp-2)', left: '50%', transform: 'translateX(-50%)',
          fontSize: 'var(--fs-xs)', color: 'var(--text3)', pointerEvents: 'none', whiteSpace: 'nowrap' }}>{tr('Double tap to go back')}</div>}
      </div>
    </div>, document.querySelector('.hp-shell') || document.body)
}

function Section({ title, right, children, last, fill, center }) {
  return (
    <div style={{ padding: 'var(--sp-3) var(--sp-4)', borderBottom: last ? 'none' : '0.5px solid var(--border)',
      ...(fill ? { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } : {}) }}>
      {(title || right) && <div style={{ display: 'flex', justifyContent: center ? 'center' : 'space-between', alignItems: 'center', marginBottom: 'var(--sp-2)', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', fontWeight: 600 }}>{title}</div>
        {right}
      </div>}
      {children}
    </div>
  )
}

// A chart that takes the space left in its column: the viewBox keeps its width (CW) and gets the height
// that gives it the shape of that space, so the text keeps its size and the plot grows instead of shrinking
function FillChart({ render, min = 200, max = 900 }) {
  const ref = useRef(null)
  const [size, setSize] = useState({ H: 260, px: 1 })
  useEffect(() => {
    const el = ref.current; if (!el || !window.ResizeObserver) return
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect
      if (width > 0 && height > 0) setSize({ H: Math.round(Math.max(min, Math.min(max, CW * height / width))), px: width / CW })
    })
    ro.observe(el); return () => ro.disconnect()
  }, [min, max])
  // render(H, px): px = CSS pixels per viewBox unit, to make room for the HTML labels (PointLabel)
  return <div ref={ref} style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>{render(size.H, size.px)}</div>
}

function LiveDot({ stale }) {
  return <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', display: 'inline-block', flexShrink: 0,
    background: stale ? 'var(--danger)' : 'var(--ok)' }} />
}

// ─── Main EnergyTab ────────────────────────────────────────────────────────────
// ─── Calendar sub-tab: the month (energy, cost, weather per day), then the year ───
// ─── Month: one bar per day, accumulated since the 1st (v1.14.0) ──────────────────────────────────────────
// Solid bar = the month's energy up to that day (faded: that day is partial, under minCoverage). Grey dashed
// bar = the month's limit up to that day, the sum of the days' limits, each the best of its similar days
// (energy/similar.js similarTotals: weekday, routines and that day's weather; a day to come is matched on
// weekday and routines only). Blue dashed bar on a day to come = the projection (energy/monthCumulative.js).
// The figure sits on the chart: the end of the month and its gap to the limit, over the last bar.
const MPAD = { top: 10, right: 14, bottom: 36, left: 50 }
const keyOfYmd = (y, m, d) => `${y}-${pad2(m + 1)}-${pad2(d)}`
const msOfKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime() }

// legend (v1.94.0): false on the phone's portrait page, where the legend is in the large view
function MonthChart({ energy, weather, routines, contract, income = null, minCoverage, todayPred = null, H = 260, legend = true }) {
  const { byKey, days, archiveSince } = energy
  const now = new Date(), todayMs = midnightOf(now).getTime(), todayKey = dayKeyOf(new Date(todayMs))
  const [offset, setOffset] = useState(0)                     // 0 = this month, -1 = last month...
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1)
  const y = first.getFullYear(), m = first.getMonth(), nDays = new Date(y, m + 1, 0).getDate()
  const isCurrent = offset === 0, elapsed = isCurrent ? now.getDate() : nDays
  const oldest = days[0]?.t ?? archiveSince ?? now.getTime()
  const canBack = first.getTime() > new Date(new Date(oldest).getFullYear(), new Date(oldest).getMonth(), 1).getTime()

  // Similar days for every day of the month
  const totals = useMemo(() => {
    const isWeekend = isOffDay   // kept for the labels only (v1.49.0): the kind of day is not a matching term
    const routineIdsOn = ms => [...new Set(expandRoutines(routines || [], ms, ms + DAY_MIN * 60000 - 1)
      .filter(o => o.start >= ms && o.start < ms + DAY_MIN * 60000).map(o => o.id.split('@')[0]))]
    const cache = new Map()
    const featuresOf = d => {
      if (!cache.has(d.key)) cache.set(d.key, dayFeatures({ dayMs: d.ms, weekend: isWeekend(d.ms), routineIds: routineIdsOn(d.ms),
        hours: weather.hours, nowMs: d.ms === todayMs ? Date.now() : Infinity }))
      return cache.get(d.key)
    }
    const pool = days.filter(d => d.coverage >= minCoverage && d.key < todayKey).map(d => ({ key: d.key, ms: msOfKey(d.key), kwh: d.kwh }))
    const targets = Array.from({ length: nDays }, (_, i) => { const k = keyOfYmd(y, m, i + 1); return { key: k, ms: msOfKey(k) } })
    return similarTotals({ targets, pool, featuresOf, todayMs, poolDays: ENERGY.similarPoolDays, k: ENERGY.similarDays })
  }, [days, weather.hours, routines, y, m, nDays, todayMs, todayKey, minCoverage])

  // v1.62.0: today projected at the day chart's prediction (one figure for both charts); a day to come without
  // similar days at the median of the last 28 complete days, so the month still has a projection
  const fallback = useMemo(() => {
    const v = days.filter(d => d.coverage >= minCoverage && d.key < todayKey).slice(-28).map(d => d.kwh).sort((a, b) => a - b)
    return v.length ? v[Math.floor(v.length / 2)] : null
  }, [days, minCoverage, todayKey])
  const rows = Array.from({ length: nDays }, (_, i) => {
    const key = keyOfYmd(y, m, i + 1), e = byKey.get(key), lim = totals.get(key)
    const future = isCurrent && i + 1 > elapsed, today = isCurrent && i + 1 === elapsed
    return { d: i + 1, key, kwh: e?.kwh ?? null, coverage: e?.coverage ?? null, lim, future, today, partial: !!e && !today && e.coverage < minCoverage,
      kinds: weather.kinds?.get(key) || [], pred: today ? todayPred : null, fallback }
  })
  const acc = monthCumulative(rows)
  // v1.67.0: the reference is last month, not the best similar days: each day's outline is last month up to the same
  // day (its last day for a longer month), its kWh and its bill (its own days, contract parts and start)
  const pf = new Date(y, m - 1, 1), pfMs = pf.getTime(), pn = new Date(y, m, 0).getDate(), pk = `${pf.getFullYear()}-${pad2(pf.getMonth() + 1)}-`
  const prevCum = useMemo(() => {
    const c = Array(pn + 1).fill(0); let any = false
    for (const d of days) if (d.key.startsWith(pk)) { c[+d.key.slice(8)] += d.kwh || 0; any = true }
    for (let i = 1; i <= pn; i++) c[i] += c[i - 1]
    return any ? c : null
  }, [days, pk, pn])
  for (const r of acc) { r.refD = Math.min(r.d, pn); r.cumLim = prevCum ? prevCum[r.refD] : null }
  const soFar = rows.reduce((s, r) => s + (r.kwh || 0), 0)
  const missing = rows.filter(r => !r.future && r.kwh == null).length, partial = rows.filter(r => r.partial).length
  const limit = prevCum ? prevCum[pn] : 0, limitDays = prevCum ? nDays : 0   // last month's kWh (v1.67.0)
  // Projection: a day still running counts as at least its similar days' median, a day to come as that median
  const proj = isCurrent ? rows.reduce((s, r) => s + (r.future ? (r.lim?.median || 0) : r.today ? Math.max(r.kwh || 0, r.lim?.median || 0) : (r.kwh || 0)), 0) : soFar
  // v1.63.0: the current month's total is the bars' own projection (today at the day chart's prediction)
  const monthTotal = isCurrent ? (acc.at(-1)?.cumProj ?? proj) : soFar
  const gap = limit > 0 && limitDays === nDays ? monthTotal / limit - 1 : null
  // the month's bill up to day d: electricity, water, internet (monthCost) and (v1.64.0) rent and subscriptions
  // v1.69.0: and the gas (its bill, or its estimate until the bill comes); monthCost gets the month's whole kWh so a
  // paper electricity bill entered for the month replaces the computed electricity (energy/bills.js)
  const withExtras = (c, d, startMs = first.getTime()) => { if (!c) return c; const x = monthExtras(startMs, d, contract); return { ...c, rent: x.rent, gas: x.gas + x.phone, gasOnly: x.gas, phone: x.phone, gasEst: x.gasEstimated, phoneEst: x.phoneEstimated, subs: x.subsTotal, subList: x.subs, total: c.total + x.total } }
  const costEnd = withExtras(monthCost(monthTotal, nDays, contract, first.getTime(), monthTotal), nDays)   // with the month's water (v1.53.0)
  const costLimit = limit > 0 ? withExtras(monthCost(limit, pn, contract, pfMs, limit), pn, pfMs) : null   // last month's bill
  // in yen when electricity is priced this month (v1.56.0): each bar is the bill up to that day, its water and its
  // electricity stacked; the limit and the projection priced the same way
  const yen = !!monthCost(0, nDays, contract, first.getTime())
  const billTo = (d, kwh) => isNum(kwh) ? withExtras(monthCost(kwh, d, contract, first.getTime(), monthTotal), d) : null
  const V = (d, kwh) => !isNum(kwh) ? kwh : yen ? billTo(d, kwh).total : kwh
  // last month up to the same day, priced as last month (v1.67.0)
  const Vref = r => !isNum(r.cumLim) ? null : yen ? withExtras(monthCost(r.cumLim, r.refD, contract, pfMs, limit), r.refD, pfMs).total : r.cumLim

  const k = useChartK()
  // no y values or grid lines (v1.55.0): only the top bound, in kWh and yen, inside the plot; same margin both sides
  const P = { ...MPAD, bottom: Math.round(12 + 18 * k), left: MPAD.right }, pw = CW - P.left - P.right, slot = pw / nDays
  const vMax = Math.max(...acc.flatMap(r => [V(r.d, r.cum) || 0, Vref(r) || 0, V(r.d, r.cumProj) || 0]), 1)
  // v1.57.0: in yen the top is the highest bar rounded up to ¥100, drawn as a line with its value
  // the salary received the month before (v1.63.0), for month (y, mm): the pay of month mm-1
  const salaryFor = (yy, mm) => {
    const prev = new Date(yy, mm - 1, 1), key = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`
    const p = payments(income, new Date(yy, mm + 1, 0).getTime(), 36).find(q => q.kind === 'salary' && q.key === key)
    return p?.amount ?? null
  }
  const salary = useMemo(() => salaryFor(y, m), [income, y, m]) // eslint-disable-line react-hooks/exhaustive-deps
  const left = yen && isNum(salary) && costEnd ? salary - costEnd.total : null
  // the month before (v1.65.0): its bill (from its measured days) and what was left of its salary, to compare
  const prevMonth = useMemo(() => {
    if (!yen) return null
    const pf = new Date(y, m - 1, 1), pn = new Date(y, m, 0).getDate(), pk = `${pf.getFullYear()}-${pad2(pf.getMonth() + 1)}-`
    const kwh = days.filter(d => d.key.startsWith(pk)).reduce((a, d) => a + (d.kwh || 0), 0)
    if (!(kwh > 0)) return null
    const c = withExtras(monthCost(kwh, pn, contract, pf.getTime(), kwh), pn, pf.getTime())
    const sal = salaryFor(pf.getFullYear(), pf.getMonth())
    return c ? { total: c.total, left: isNum(sal) ? sal - c.total : null } : null
  }, [yen, y, m, days, contract, income]) // eslint-disable-line react-hooks/exhaustive-deps
  // v1.65.0: the salary drawn too (its cumulative line and its total), even if the bars are then flattened
  const yMax = yen ? Math.ceil(Math.max(vMax, costEnd?.total || 0, salary || 0) / 100) * 100 : niceScale(vMax).max
  const cx = i => P.left + (i + 0.5) * slot
  const { value: hi, bind, active } = useChartCursor()
  const gestures = bind(
    e => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.floor((((e.clientX - r.left) / r.width) * CW - P.left) / slot); return i >= 0 && i < nDays ? i : null },
    (i, r) => r.left + cx(i) / CW * r.width)
  const cur = hi != null ? acc[hi] : null
  const label = first.toLocaleDateString(locale(), { year: 'numeric', month: 'long' })
  const navBtn = on => ({ padding: 'var(--sp-1) var(--sp-3)', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--border)', background: 'var(--bg2)',
    color: on ? 'var(--text)' : 'var(--text3)', cursor: on ? 'pointer' : 'default', fontSize: 'var(--fs-sm)', opacity: on ? 1 : 0.4 })
  const lastI = nDays - 1

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {/* the month and its arrows in the middle (v1.21.0); the legend under the chart, as on the day chart */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'var(--sp-2)', marginBottom: 'var(--sp-2)', flexWrap: 'wrap', position: 'relative' }}>
        <button style={navBtn(canBack)} disabled={!canBack} onClick={() => setOffset(o => o - 1)} aria-label={tr('Previous month')} className="hp-focus-visible">‹</button>
        <div style={{ fontSize: 'var(--fs-md)', fontWeight: 700, minWidth: 150, textAlign: 'center' }}>{label}</div>
        <button style={navBtn(!isCurrent)} disabled={isCurrent} onClick={() => setOffset(o => Math.min(0, o + 1))} aria-label={tr('Next month')} className="hp-focus-visible">›</button>
        {!isCurrent && <button style={{ ...navBtn(true), fontSize: 'var(--fs-xs)', position: 'absolute', right: 0 }} onClick={() => setOffset(0)} className="hp-focus-visible">{tr('This month')}</button>}
      </div>
      {(missing > 0 || partial > 0) && (
        <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--warn)', marginBottom: 'var(--sp-1)' }}>
          ⚠ {[missing > 0 && tr('{n} days without data', { n: missing }), partial > 0 && tr('{n} partial days', { n: partial })].filter(Boolean).join(', ')}: month figures are lower bounds.
        </div>
      )}
      <FillChart min={100} render={(Hc, px) => {
        // the bars are drawn in a viewBox of height Hc (FillChart). The plot starts lower when the last bar is
        // too close to the top for its label (v1.22.0: the label always above the bar, as on the day chart)
        const last = acc[lastI], lastTop = Math.max(V(nDays, last?.cum) || 0, V(nDays, last?.cumProj) || 0, (last ? Vref(last) : 0) || 0)
        const ph0 = Hc - P.top - P.bottom
        const top = P.top + Math.round(yen ? labelPx(1, k) * 1.3 / px
          : monthTotal > 0 ? headroom(labelPx(billLines({ cost: costEnd, ref: isNum(gap) ? costLimit : null, kwh: monthTotal, refKwh: limit, digits: 1 }).length, k) * 1.15 / px, 1 - lastTop / yMax, ph0) : 0)
        const phc = Hc - top - P.bottom, Y = v => top + (1 - v / yMax) * phc, B = top + phc
        return (
          <div data-no-swipe={active || undefined} style={{ position: 'relative' }}>
            <svg width="100%" viewBox={`0 0 ${CW} ${Hc}`} style={{ display: 'block', touchAction: 'pan-y', userSelect: 'none', WebkitUserSelect: 'none' }} role="img"
              aria-label={`Energy accumulated in ${label}: ${fmtKwh(soFar, 1)}${limit > 0 ? `, limit ${fmtKwh(limit, 1)}` : ''}`} {...gestures}>
              <defs><pattern id="mc-hatch-elec" patternUnits="userSpaceOnUse" width="3" height="3" patternTransform="rotate(45)">
                <line x1="0" y1="0" x2="0" y2="3" stroke={ELEC_C} strokeWidth="1.1" opacity={HATCH_OPACITY_MONTH} /></pattern></defs>
              {/* yen (v1.63.0): the line is the month's (predicted) total; its figures are written above and under it */}
              {yen && costEnd && <line x1={P.left} y1={Y(costEnd.total)} x2={CW - P.right} y2={Y(costEnd.total)} stroke="var(--text2)" strokeWidth=".8" />}
              {/* v1.65.0: the last month's salary, its line at its amount and spread day by day over the month */}
              {yen && isNum(salary) && <>
                <line x1={P.left} y1={Y(salary)} x2={CW - P.right} y2={Y(salary)} stroke={SALARY_C} strokeWidth=".8" />
              </>}
              {!yen && <text x={P.left + 2} y={Y(yMax) + 7 * k} fontSize={7 * k} fill="var(--text3)" fontFamily="monospace">{`${yMax} kWh`}</text>}
              {acc.map((r, i) => {
                const fw = slot * 0.84, bw = slot * 0.56
                return (
                  <g key={r.key}>
                    {hi === i && <rect x={P.left + i * slot} y={top - 4} width={slot} height={B - top + 4} fill="var(--bg2)" />}
                    {/* the salary spread day by day (v1.65.0): a wide faint bar behind the day's bill, like the limit's */}
                    {yen && isNum(salary) && (() => { const ys = Y(salary * r.d / nDays)
                      return <rect x={cx(i) - fw / 2} y={ys} width={fw} height={Math.max(0, B - ys)} rx={Math.min(3, fw / 4)} fill={SALARY_C} opacity={r.future ? 0.16 : 0.09} /> })()}
                    {/* yen (v1.56.0): the water at the bottom, the electricity above it, in the day chart's colours */}
                    {/* v1.60.0: internet, then water (solid), then electricity (hatched); a partial day or today fainter */}
                    {/* v1.65.0: the days gone by fainter, the rest of the month (projection) stands out */}
                    {isNum(r.cum) && r.cum > 0 && (yen ? (() => { const b = billTo(r.d, r.cum), f = r.partial ? 0.25 : r.today ? 0.7 : 0.45
                      // v1.64.0, bottom up: rent, (v1.69.0) gas, subscriptions, internet, water, electricity
                      const g = b.gas || 0, yR = Y(b.rent), yG = Y(b.rent + g), yS = Y(b.rent + g + b.subs), yN = Y(b.rent + g + b.subs + b.internet), yW = Y(b.rent + g + b.subs + b.internet + b.water), xb = cx(i) - bw / 2
                      return <>
                        <rect x={xb} y={Y(b.total)} width={bw} height={Math.max(0, yW - Y(b.total))} fill="url(#mc-hatch-elec)" opacity={f} />
                        <rect x={xb} y={yW} width={bw} height={Math.max(0, yN - yW)} fill={WATER_C} opacity={BAR_OPACITY * f} />
                        <rect x={xb} y={yN} width={bw} height={Math.max(0, yS - yN)} fill={INTERNET_C} opacity={BAR_OPACITY * f} />
                        <rect x={xb} y={yS} width={bw} height={Math.max(0, yG - yS)} fill={SUBS_C} opacity={BAR_OPACITY * f} />
                        <rect x={xb} y={yG} width={bw} height={Math.max(0, Y(b.rent + (b.gasOnly || 0)) - yG)} fill={PHONE_C} opacity={BAR_OPACITY * f} />
                        <rect x={xb} y={Y(b.rent + (b.gasOnly || 0))} width={bw} height={Math.max(0, yR - Y(b.rent + (b.gasOnly || 0)))} fill={GAS_C} opacity={BAR_OPACITY * f} />
                        <rect x={xb} y={yR} width={bw} height={Math.max(0, B - yR)} fill={RENT_C} opacity={BAR_OPACITY * f} />
                      </> })()
                      : <rect x={cx(i) - bw / 2} y={Y(r.cum)} width={bw} height={Math.max(0, B - Y(r.cum))} rx={Math.min(3, bw / 3)}
                        fill="var(--accent)" opacity={r.partial ? 0.4 : r.today ? 0.75 : 1} />)}
                    {/* projected days (v1.61.0, yen): the same three parts stacked under a dashed outline; v1.62.0: nearly
                        as strong as the measured days (0.45 was lost among the outlines), the outline in the accent */}
                    {r.future && isNum(r.cumProj) && (yen ? (() => { const b = billTo(r.d, r.cumProj), f = 0.8
                      // v1.64.0, bottom up: rent, (v1.69.0) gas, subscriptions, internet, water, electricity
                      const g = b.gas || 0, yR = Y(b.rent), yG = Y(b.rent + g), yS = Y(b.rent + g + b.subs), yN = Y(b.rent + g + b.subs + b.internet), yW = Y(b.rent + g + b.subs + b.internet + b.water), xb = cx(i) - bw / 2
                      return <>
                        <rect x={xb} y={Y(b.total)} width={bw} height={Math.max(0, yW - Y(b.total))} fill="url(#mc-hatch-elec)" opacity={f} />
                        <rect x={xb} y={yW} width={bw} height={Math.max(0, yN - yW)} fill={WATER_C} opacity={BAR_OPACITY * f} />
                        <rect x={xb} y={yN} width={bw} height={Math.max(0, yS - yN)} fill={INTERNET_C} opacity={BAR_OPACITY * f} />
                        <rect x={xb} y={yS} width={bw} height={Math.max(0, yG - yS)} fill={SUBS_C} opacity={BAR_OPACITY * f} />
                        <rect x={xb} y={yG} width={bw} height={Math.max(0, Y(b.rent + (b.gasOnly || 0)) - yG)} fill={PHONE_C} opacity={BAR_OPACITY * f} />
                        <rect x={xb} y={Y(b.rent + (b.gasOnly || 0))} width={bw} height={Math.max(0, yR - Y(b.rent + (b.gasOnly || 0)))} fill={GAS_C} opacity={BAR_OPACITY * f} />
                        <rect x={xb} y={yR} width={bw} height={Math.max(0, B - yR)} fill={RENT_C} opacity={BAR_OPACITY * f} />
                        <rect x={xb} y={Y(b.total)} width={bw} height={Math.max(0, B - Y(b.total))} rx={Math.min(3, bw / 3)} fill="none" stroke="var(--accent)" strokeWidth="1.4" strokeDasharray="4 2" />
                      </> })()
                      : <rect x={cx(i) - bw / 2} y={Y(V(r.d, r.cumProj))} width={bw} height={Math.max(0, B - Y(V(r.d, r.cumProj)))} rx={Math.min(3, bw / 3)}
                        fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1" strokeDasharray="3 2" opacity="0.8" />)}
                    {isNum(r.cumLim) && <rect x={cx(i) - fw / 2} y={Y(Vref(r))} width={fw} height={Math.max(0, B - Y(Vref(r)))} rx={Math.min(3, fw / 3)}
                      fill="none" stroke="var(--text3)" strokeWidth="1" strokeDasharray="2 2" opacity={yen ? 0.5 : 1} />}
                    {r.kinds[0] && slot >= 8 * k && <text x={cx(i)} y={B + 9 * k} textAnchor="middle" fontSize={7 * k}>{iconOf(r.kinds[0])}</text>}
                    {(r.d === 1 || r.d % 5 === 0) && !(isCurrent && Math.abs(r.d - elapsed) === 1) && <text x={cx(i)} y={B + 17 * k} textAnchor="middle" fontSize={7 * k} fill={r.today ? 'var(--text)' : 'var(--text3)'} fontWeight={r.today ? 700 : 400} fontFamily="monospace">{r.d}</text>}
                    {r.today && r.d % 5 !== 0 && r.d !== 1 && <text x={cx(i)} y={B + 17 * k} textAnchor="middle" fontSize={7 * k} fill="var(--text)" fontWeight="700" fontFamily="monospace">{r.d}</text>}
                  </g>
                )
              })}
              <line x1={P.left} y1={B} x2={CW - P.right} y2={B} stroke="var(--border-strong)" strokeWidth=".8" />
              {hi != null && <CursorLine x={cx(hi)} y0={top} y1={B} />}
            </svg>
            {/* the month's figure on its last bar, as on the day chart (v1.22.0): "84.6kWh ・ ¥3,884" then
                "vs best : 61.4kWh (+38%)", the gap coloured by gapColor; no "so far" label */}
            {/* the predicted month (v1.56.0), the same form as the day's: "⚡¥9,911 : 200.5kWh・257.0kWh", "💧¥3,100",
                "¥10,867・¥13,011", then what it costs beyond the limit in yen and percent, coloured like the day's */}
            {!yen && hi == null && monthTotal > 0 && <PointLabel x={cx(lastI)} y={Y(lastTop)} W={CW} H={Hc} place="above-left"
              lines={billLines({ cost: costEnd, ref: isNum(gap) ? costLimit : null, kwh: monthTotal, refKwh: isNum(gap) ? limit : null, digits: 1 })} />}
            {/* yen (v1.63.0; v1.65.0): the bill's line with its total and change from last month above, its parts under;
                the salary's line with what is saved and its change from last month */}
            {yen && costEnd && monthTotal > 0 && (() => {
              // v1.65.0: the bill's line, its total and the change from the month before (more is worse); the salary's
              // line above, what is left and its change from the month before (more is better)
              const pct = (a, b) => isNum(a) && isNum(b) && b !== 0 ? (a - b) / Math.abs(b) : null
              const dL = pct(left, prevMonth?.left)
              // v1.72.0: no change on the total; each variable part (electricity, gas, phone) has its change from last
              // month (last month's measured kWh priced as last month, its gas and phone bills)
              const px = monthExtras(pfMs, pn, contract)
              const dE = pct(costEnd.elec, costLimit?.elec), dG = pct(costEnd.gasOnly, px.gas), dPh = pct(costEnd.phone, px.phone)
              const grey = { fill: 'var(--text3)', size: 'var(--fs-xs)' }, big = { bold: true, size: 'var(--fs-sm)' }
              // v1.66.0: the change from last month in the gap colours (spending up worse, savings up better), 0 % in white
              // v1.70.0: one decimal (a ¥600 change of a ¥124,000 month was "0%")
              const pctPart = (x, worseUp) => { if (!isNum(x)) return []; const r = Math.round(x * 1000) / 10
                return [{ text: ` (${r > 0 ? '+' : ''}${r.toFixed(1)}%)`, fill: r === 0 ? 'var(--text)' : gapColor(worseUp ? x : -x), bold: true, size: 'var(--fs-sm)' }] }
              return <>
                <PointLabel x={P.left} y={Y(costEnd.total)} W={CW} H={Hc} place="above-right" lines={[{ parts: [
                  { text: fmtYen(costEnd.total), bold: true, size: 'var(--fs-base)' },
                ] }]} />
                <PointLabel x={P.left} y={Y(costEnd.total)} W={CW} H={Hc} place="below-right" lines={[
                  // v1.94.0: the portrait page keeps the first line, the detail is in the large view
                  // v1.72.0: the variable parts first (electricity, gas, phone), each with its change; last month's kWh → this one's
                  { parts: [{ text: `⚡${fmtYen(costEnd.elec)}`, ...big }, ...pctPart(dE, true), { text: isNum(gap) ? `  ${limit.toFixed(1)}kWh → ${monthTotal.toFixed(1)}kWh` : `  ${monthTotal.toFixed(1)}kWh`, ...grey }] },
                  ...(costEnd.gasOnly > 0 ? [{ parts: [{ text: `🔥${fmtYen(costEnd.gasOnly)}`, ...big }, ...pctPart(dG, true)] }] : []),
                  ...(costEnd.phone > 0 ? [{ parts: [{ text: `📱${fmtYen(costEnd.phone)}`, ...big }, ...pctPart(dPh, true)] }] : []),
                  ...(costEnd.water > 0 ? [{ parts: [{ text: `💧${fmtYen(costEnd.water)}`, ...big }] }] : []),
                  ...(costEnd.internet > 0 ? [{ parts: [{ text: <><NetIcon />{fmtYen(costEnd.internet)}</>, ...big }] }] : []),
                  ...(costEnd.rent > 0 ? [{ parts: [{ text: <><HomeIcon />{fmtYen(costEnd.rent)}</>, ...big }] }] : []),
                  ...costEnd.subList.filter(x => x.amount > 0).map(x => ({ parts: [{ text: <><SubIcon />{fmtYen(x.amount)}</>, ...big }, { text: `  ${x.name || 'subscription'}`, ...grey }] })),
                ].slice(0, legend ? undefined : 1)} />
                {isNum(salary) && <PointLabel x={P.left} y={Y(salary)} W={CW} H={Hc} place="above-right" lines={[{ parts: [
                  { text: `💴${fmtYen(salary)}`, bold: true, size: 'var(--fs-base)' }, { text: '  ', ...grey },
                  { text: fmtYen(left), bold: true, size: 'var(--fs-base)', fill: left >= 0 ? 'var(--ok)' : 'var(--danger)' }, ...pctPart(dL, false),
                ] }]} />}
              </>
            })()}
            {cur && <ChartTooltip x={cx(hi)} title={new Date(msOfKey(cur.key)).toLocaleDateString(locale(), { weekday: 'short', month: 'short', day: 'numeric' })} rows={[
              !cur.future && { label: tr('Month up to this day'), value: yen ? `${fmtYen(V(cur.d, cur.cum))} · ${fmtKwh(cur.cum, 1)}` : fmtKwh(cur.cum, 1), stroke: 'var(--accent)' },
              !cur.future && yen && (() => { const b = billTo(cur.d, cur.cum); return { label: <>⚡{fmtYen(b.elec)} + 💧{fmtYen(b.water)}{b.internet > 0 && <> + <NetIcon />{fmtYen(b.internet)}</>}{b.rent > 0 && <> + <HomeIcon />{fmtYen(b.rent)}</>}{b.gasOnly > 0 && <> + 🔥{fmtYen(b.gasOnly)}</>}{b.phone > 0 && <> + 📱{fmtYen(b.phone)}</>}{b.subs > 0 && <> + <SubIcon />{fmtYen(b.subs)}</>}</>, value: '', stroke: 'transparent' } })(),
              cur.future && isNum(cur.cumProj) && { label: tr('Projected up to this day'), value: yen ? `${fmtYen(V(cur.d, cur.cumProj))} · ${fmtKwh(cur.cumProj, 1)}` : fmtKwh(cur.cumProj, 1), stroke: 'var(--accent)', dash: '3 2' },
              isNum(cur.cumLim) && { label: tr('Last month up to this day'), value: yen ? `${fmtYen(Vref(cur))} · ${fmtKwh(cur.cumLim, 1)}` : fmtKwh(cur.cumLim, 1), stroke: 'var(--text3)', dash: '3 2' },
              !cur.future && { label: cur.today ? tr('This day so far') : tr('This day'), value: isNum(cur.kwh) ? `${fmtKwh(cur.kwh)} · ${fmtPct(cur.coverage)}` : 'no data', stroke: 'transparent' },
              cur.lim && { label: tr('Median of {n} similar days', { n: cur.lim.n }), value: fmtKwh(cur.lim.median), stroke: 'transparent' },
              cur.kinds.length > 0 && { label: cur.kinds.map(x => `${iconOf(x)} ${WEATHER_KINDS[x].label}`).join(' · '), value: '', stroke: 'transparent' },
            ].filter(Boolean)} />}
          </div>
        )
      }} />
      {legend && (
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 'var(--sp-1)' }}>
        <Legend items={[
          ...(yen ? [
            { label: tr('Electricity (by use)'), swatch: <span style={{ width: 10, height: 10, background: `repeating-linear-gradient(45deg, ${ELEC_C} 0 1px, transparent 1px 3px)`, display: 'inline-block', borderRadius: 2 }} /> },
            { label: tr('Water (fixed)'), swatch: <span style={{ width: 10, height: 10, background: WATER_C, opacity: 0.6, display: 'inline-block', borderRadius: 2 }} /> },
            ...(contract?.utilities?.internet?.enabled ? [{ label: tr('Internet (fixed)'), swatch: <span style={{ width: 10, height: 10, background: INTERNET_C, opacity: 0.6, display: 'inline-block', borderRadius: 2 }} /> }] : []),
            ...(contract?.utilities?.rent?.enabled ? [{ label: tr('Rent (fixed)'), swatch: <span style={{ width: 10, height: 10, background: RENT_C, opacity: 0.6, display: 'inline-block', borderRadius: 2 }} /> }] : []),
            ...(contract?.utilities?.phone?.enabled ? [{ label: tr('Phone (bill)'), swatch: <span style={{ width: 10, height: 10, background: PHONE_C, opacity: 0.6, display: 'inline-block', borderRadius: 2 }} /> }] : []),
            ...(contract?.utilities?.gas?.enabled ? [{ label: tr('Gas (bill)'), swatch: <span style={{ width: 10, height: 10, background: GAS_C, opacity: 0.6, display: 'inline-block', borderRadius: 2 }} /> }] : []),
            ...(yen && isNum(salary) ? [{ label: tr('Last month\'s salary, day by day'), swatch: <span style={{ width: 10, height: 10, background: SALARY_C, opacity: 0.35, display: 'inline-block', borderRadius: 2 }} /> }] : []),
            ...(contract?.subscriptions?.length ? [{ label: tr('Subscriptions (fixed)'), swatch: <span style={{ width: 10, height: 10, background: SUBS_C, opacity: 0.6, display: 'inline-block', borderRadius: 2 }} /> }] : []),
          ] : [{ label: tr('Month so far'), swatch: <span style={{ width: 10, height: 10, background: 'var(--accent)', display: 'inline-block', borderRadius: 2 }} /> }]),
          { label: tr('Projected'), swatch: <span style={{ width: 10, height: 10, border: '1.3px dashed var(--accent)', display: 'inline-block', borderRadius: 2 }} /> },
          { label: tr('Last month'), swatch: <span style={{ width: 10, height: 10, border: '1.3px dashed var(--text3)', display: 'inline-block', borderRadius: 2 }} /> },
          { label: tr('Partial day'), swatch: <span style={{ width: 10, height: 10, background: yen ? ELEC_C : 'var(--accent)', opacity: 0.4, display: 'inline-block', borderRadius: 2 }} /> },
        ]} />
      </div>
      )}
    </div>
  )
}

// sub / onSub: the sub-tab index lives in App.jsx, which swipes through the sub-tabs before changing tab
// layout: 'tabs' (landscape: one sub-tab per chart, swiped sideways) or 'stack' (portrait: the day, the month
// and the year one under the other on a page that scrolls, no sub-tabs)
// pointer (v1.92.0): 'fine' (mouse, trackpad): the pages are named buttons that can be clicked; 'touch': dots
export function EnergyTab({ sub = 0, onSub = () => {}, layout = 'tabs', active = true, pointer = 'touch' }) {
  const stacked = layout === 'stack'
  // the app's top bar keeps two places for the tab shown (App.jsx Topbar): its status and its actions
  const [slots, setSlots] = useState({})
  useEffect(() => { setSlots({ status: document.getElementById('hp-topbar-status'), actions: document.getElementById('hp-topbar-actions'), title: document.getElementById('hp-topbar-title') }) }, [])
  const { activeContract, addContract, updateContract, contractSync, income, setIncome, presenting } = useStore()
  const [editingContract, setEditingContract] = useState(null)
  const subTab = ENERGY_SUB_TABS[Math.max(0, Math.min(ENERGY_SUB_TABS.length - 1, sub))].key
  // the page's name shows in the pager for a moment after a change, then folds into its dot (v1.26.0)
  const [subNamed, setSubNamed] = useState(true)
  useEffect(() => { setSubNamed(true); const t = setTimeout(() => setSubNamed(false), 1600); return () => clearTimeout(t) }, [subTab])
  // The month and the year read a year of data: queried from the first time one of them is shown, then kept
  const [calendarSeen, setCalendarSeen] = useState(false)
  useEffect(() => { if (stacked || subTab === 'month' || subTab === 'year') setCalendarSeen(true) }, [subTab, stacked])
  const [showCtGuide, setShowCtGuide] = useState(false)
  // v1.94.0: the chart opened large from the portrait page ('day', 'month', 'year'), closed when the tab is left
  const [zoom, setZoom] = useState(null)
  useEffect(() => { if (!active) setZoom(null) }, [active])
  const [showCalib, setShowCalib] = useState(false)
  const [showDevices, setShowDevices] = useState(false)   // circuits, NILM calibration, CT orientation, data sources
  const { legs: legsPi, calibration, setCalibration, error: calibError, reload: reloadCalib } = useNilmLegs()
  // v1.97.1: a check measured in this session shows at once; it stands in until the Pi has one stored for the
  // same calibration version (the API part that stores it ships later)
  const [localVerify, setLocalVerify] = useState({})
  const legs = useMemo(() => legsPi.map(l => {
    const lv = localVerify[ctKeyOf(l.field)]
    return l.verification || !l.calibrated || !lv || lv.version !== calibration?.version ? l : { ...l, verification: lv }
  }), [legsPi, localVerify, calibration?.version])
  const [routines, setRoutines] = useRoutines()
  const daily = useDailyEnergy(legs, calendarSeen)
  // the month compares days on rain, sunshine and temperature: every weather field, a year back (archives)
  const yearWeather = useWeather(372, { interval: 30 * 60000, enabled: calendarSeen })

  // Clock: drives "now" markers and the midnight rollover of the queries
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t) }, [])
  const today = midnightOf(new Date(now))
  const todayMs = today.getTime()
  const todayKey = dayKeyOf(today)
  const nowMin = Math.min(DAY_MIN, (now - todayMs) / 60000)
  // History: the pool of days for the similar-day prediction and the month so far (tier of today's cost)
  const histStartMs = Math.min(addDays(today, -ENERGY.similarPoolDays).getTime(),
    new Date(today.getFullYear(), today.getMonth(), 1).getTime())

  // ── Queries (all through nginx, read-only token on iot-hot)
  const qLive = useMemo(() => FLUX.nilmPower('-2m', 'now()', null), [])
  const qToday = useMemo(() => FLUX.nilmPower(fluxTime(todayMs), 'now()', '1m'), [todayMs])
  const qHist = useMemo(() => FLUX.nilmPower(fluxTime(histStartMs), fluxTime(todayMs), '5m'), [histStartMs, todayMs])
  const live = useFlux(qLive, 5000)
  // v1.97.0: mains frequency and voltage, last 5 minutes (live figure = last 30 s, range = the 5 minutes)
  const qMains = useMemo(() => FLUX.nilmMains('-5m'), [])
  const mainsQ = useFlux(qMains, 5000)
  const mains = useMemo(() => mainsSummary(mainsQ.data), [mainsQ.data])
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
  // v1.97.0: the error of the whole-home power, from each CT's end-to-end check, weighted by the legs' load now
  const totalErr = useMemo(() => totalPowerError(legs, liveLegs), [legs, liveLegs.P_L1, liveLegs.P_L2]) // eslint-disable-line react-hooks/exhaustive-deps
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
  // Prediction from the most similar past days (energy/similar.js): the shape of the day so far, declared routines,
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
    const isWeekend = isOffDay   // kept for the labels only (v1.49.0): the kind of day is not a matching term
    const todayF = dayFeatures({ dayMs: todayMs, weekend: isWeekend(todayMs), routineIds: routineIdsOn(todayMs), hours: weather.hours,
      slots: forecast.slots, nowMs: now, tempUptoMs: now, daylight: daylightOf(todayKey) })
    const cands = []
    for (let i = 1; i <= ENERGY.similarPoolDays; i++) {
      const d = histDays.get(dayKeyOf(addDays(today, -i)))
      if (!d || d.coverage < ENERGY.minCoverage) continue
      cands.push({ day: d, soFar: todayDay ? profileOf(d, nowMin) : cumAt(d, nowMin), f: dayFeatures({ dayMs: d.midnight, weekend: isWeekend(d.midnight), routineIds: routineIdsOn(d.midnight),
        hours: weather.hours, tempUptoMs: d.midnight + nowMin * 60000 }) })
    }
    // v1.49.0: compared on the shape of the day so far, hour by hour (who was home when), with the weather
    // (rain, sunshine, temperature, humidity) and the routines; a working day and a day off differ in that data
    return nearest(todayF, todayDay ? profileOf(todayDay, nowMin) : todayKwh, cands, ENERGY.similarDays)
  }, [histDays, weather.hours, forecast.slots, routines, todayKey, nowBucket, todayKwh]) // eslint-disable-line react-hooks/exhaustive-deps
  const predFresh = useMemo(() => similarPrediction(similar, todayKwh, nowMin, cumAt), [similar, nowMin, todayKwh])
  // The last prediction of the day is kept in the browser (energy/predCache.js, v1.27.0): after a reload it
  // shows at once (prediction, best similar day, axis) until the history is loaded and it is computed again
  const [predCache, setPredCache] = useState(() => { try { return JSON.parse(localStorage.getItem(PRED_CACHE_KEY)) || {} } catch { return {} } })
  useEffect(() => {
    if (!predFresh) return
    setPredCache(c => { const n = storePred(c, todayKey, predFresh); try { localStorage.setItem(PRED_CACHE_KEY, JSON.stringify(n)) } catch { /* storage full or blocked: memory only */ } return n })
  }, [predFresh, todayKey])
  const pred = useMemo(() => {
    if (predFresh) return predFresh
    const c = unpackPred(predCache[todayKey]?.pred)
    if (!c) return null
    // the part of the cached curve still ahead
    const curve = c.curve.filter(p => p.m >= nowMin)
    return curve.length ? { ...c, curve } : { ...c, curve: c.curve.slice(-1) }
  }, [predFresh, predCache, todayKey, nowMin])
  // Top of yesterday's prediction range as it stood at its start (v1.22.0): the largest total among its similar
  // days, compared on the whole of their weather. The day chart's axis goes up to it until today's prediction exists.
  const prevHi = useMemo(() => {
    const isWeekend = isOffDay   // kept for the labels only (v1.49.0): the kind of day is not a matching term
    const yMs = addDays(today, -1).getTime()
    const fOf = ms => dayFeatures({ dayMs: ms, weekend: isWeekend(ms), routineIds: routineIdsOn(ms), hours: weather.hours, tempUptoMs: ms + DAY_MIN * 60000 })
    const cands = []
    for (let i = 2; i <= ENERGY.similarPoolDays; i++) {
      const d = histDays.get(dayKeyOf(addDays(today, -i)))
      if (d && d.coverage >= ENERGY.minCoverage) cands.push({ day: d, soFar: 0, f: fOf(d.midnight) })
    }
    const near = nearest(fOf(yMs), 0, cands, ENERGY.similarDays)
    // history not loaded yet: the top of yesterday's range as first computed yesterday, kept in the browser
    return near.length ? Math.max(...near.map(c => c.day.total)) : (predCache[dayKeyOf(addDays(today, -1))]?.hi0 ?? null)
  }, [histDays, weather.hours, routines, todayKey, predCache]) // eslint-disable-line react-hooks/exhaustive-deps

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

  // today's costs include its water (v1.53.0): the bill spread over the days of its period (energy/tariff.js)
  const costToday = dayCost(todayKwh, mtdToday.kwh, activeContract, todayMs)
  const costPred = pred ? dayCost(pred.total, mtdToday.kwh, activeContract, todayMs) : null
  const monthDaysNow = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()   // days in this month
  const monthStartNow = new Date(today.getFullYear(), today.getMonth(), 1).getTime()
  const costBest = pred?.best ? dayCost(pred.best.total, mtdToday.kwh, activeContract, todayMs) : null   // the best similar day at today's tier
  // the day chart in yen when electricity is priced today (v1.54.0), null otherwise (kWh)
  const yenOf = useMemo(() => cumulativeYen(0, 0, mtdToday.kwh, activeContract, todayMs)
    ? (m, kwh) => cumulativeYen(m, kwh, mtdToday.kwh, activeContract, todayMs) : null, [mtdToday.kwh, activeContract, todayMs])
  const dayTitle = yenOf ? tr('Cumulative Cost・Today') : tr('Cumulative Energy・Today')

  // Context of the day: weather (2 weeks, for the week chart too), sunrise/sunset, routines of today
  // Notable outdoor conditions of the day (energy/notable.js): wind and temperature observed by JMA AMeDAS
  const badges = useMemo(() => hourBadges(weather.hours.filter(h => h.t >= todayMs)), [weather.hours, todayMs])
  const routinesToday = useMemo(() => expandRoutines(routines, todayMs, todayMs + DAY_MIN * 60000 - 1), [routines, todayMs])


  function handleSaveContract(form, inc) {
    if (editingContract === 'new') addContract(form)
    else updateContract({ ...form, id: editingContract.id })
    if (inc && JSON.stringify(inc) !== JSON.stringify(income)) setIncome(inc)   // one save on the Pi (batched)
    setEditingContract(null)
  }

  const excluded = legs.filter(l => !l.inTotal).map(l => l.label)

  const actionButtons = (<>
    {/* v1.77.0: no contract editor in presentation mode (it shows the income, the rent and the bills) */}
    {!presenting && <button onClick={() => setEditingContract(activeContract || DEFAULT_CONTRACT)} className="hp-focus-visible" title={activeContract?.name ? `Contract: ${activeContract.name}` : 'Contract'}
      style={{ flexShrink: 0, padding: 'var(--sp-1) var(--sp-3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-xs)', fontWeight: 600, border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', cursor: 'pointer' }} aria-label={tr('Contract')}><span aria-hidden="true">🧾</span><span className="hp-act-label"> {tr('Contract')}</span></button>}
    <button onClick={() => setShowDevices(true)} className="hp-focus-visible" aria-label={tr('NILM')} title={tr('Circuits, NILM calibration, CT orientation, data sources')}
      style={{ flexShrink: 0, padding: 'var(--sp-1) var(--sp-3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-xs)', fontWeight: 600, border: `0.5px solid ${reversedLegs.length || excluded.length ? 'var(--warn)' : 'var(--border)'}`, background: 'var(--bg2)', color: 'var(--text2)', cursor: 'pointer' }}>
      <span aria-hidden="true">{reversedLegs.length || excluded.length ? '⚠' : '⚡'}</span><span className="hp-act-label"> {tr('NILM')}</span></button>
  </>)

  // ── The views, laid out as sub-tabs (landscape) or stacked (portrait)
  // the day chart takes the whole space it is given (FillChart): no scrolling in landscape, so a vertical
  // swipe changes tab at once
  // o (v1.94.0): title = the chart's name over it; legend = its legend under it (false on the portrait page)
  const dayView = (o = {}) => (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>

          <Section fill last center title={o.title ? dayTitle : null}>
            <FillChart min={100} render={(H, px) => <CumulativeChart H={H} px={px} badges={badges} lastDayKwh={yesterday?.total} prevHi={prevHi} todayDay={todayDay} nowMin={nowMin} pred={pred} liveW={liveW} totalErr={totalErr} costToday={costToday} costPred={costPred} costBest={costBest} dayCostOf={kwh => dayCost(kwh, mtdToday.kwh, activeContract, todayMs)} monthCostOf={kwh => monthCost(kwh, monthDaysNow, activeContract, monthStartNow)?.total} monthDays={monthDaysNow} coverage={todayCoverage} yenOf={yenOf}
              dayMs={todayMs} weather={weather.hours} forecast={forecast.slots} sun={weather.sun.get(todayKey)} routines={routinesToday} />} />
            {o.legend !== false && (<>
            {/* legend under the chart, on the right (v1.15.0) */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 'var(--sp-1)' }}>
              <Legend items={[
              { label: tr('Today'), stroke: 'var(--accent)' },
              { label: tr('Best similar day = limit'), stroke: 'var(--text3)', dash: '5 4' },
              ...(yenOf ? [
                { label: tr('Electricity (by use)'), swatch: <span style={{ width: 16, height: 8, background: `repeating-linear-gradient(45deg, ${ELEC_C} 0 1px, transparent 1px 4px)`, display: 'inline-block', borderRadius: 2 }} /> },
                { label: tr('Water (fixed)'), swatch: <span style={{ width: 16, height: 8, background: WATER_C, opacity: 0.35, display: 'inline-block', borderRadius: 2 }} /> },
                ...(activeContract?.utilities?.internet?.enabled ? [{ label: tr('Internet (fixed)'), swatch: <span style={{ width: 16, height: 8, background: INTERNET_C, opacity: 0.35, display: 'inline-block', borderRadius: 2 }} /> }] : []),
              ] : [{ label: tr('Under the limit'), swatch: <span style={{ width: 16, height: 8, background: '#8EF0B4', opacity: 0.25, display: 'inline-block', borderRadius: 2 }} /> }]),
              { label: tr('Prediction'), stroke: 'var(--accent)', dash: '6 4' },
              ...(yenOf ? [] : [{ label: tr('Range of similar days'), band: true }]),
              { label: tr('Routine (declared)'), swatch: <span style={{ width: 16, height: 8, border: `1.2px solid ${ROUTINE}`, background: 'rgba(152,135,239,0.15)', display: 'inline-block', borderRadius: 2 }} /> },
              // JMA terms: the source is named wherever its data is shown
              { label: weather.error ? `⚠ weather: ${weather.error}` : '出典: 気象庁 (JMA)', swatch: <span /> },
            ]} />
            </div>
            </>)}
          </Section>

        </div>
  )
  const monthView = (o = {}) => (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 'var(--sp-3) var(--sp-4)' }}>
      {(daily.error || yearWeather.error) && (
        <div role="alert" style={{ marginBottom: 'var(--sp-1)', fontSize: 'var(--fs-xs)', color: 'var(--danger)', fontFamily: 'var(--mono)' }}>
          ⚠ {[daily.error && `energy: ${daily.error}`, yearWeather.error && `weather: ${yearWeather.error}`].filter(Boolean).join(' · ')}
        </div>
      )}
      <MonthChart energy={daily} weather={yearWeather} routines={routines} contract={activeContract} income={income} minCoverage={ENERGY.minCoverage} todayPred={pred?.total ?? null} legend={o.legend !== false} />
    </div>
  )
  const yearView = (o = {}) => (
    <Section last fill={o.fill} title={o.title ? (income?.salary?.enabled ? tr('Year · daily savings') : activeContract?.utilities?.electricity?.enabled ? tr('Year · daily bill') : tr('Year · daily energy')) : null}>
      <EnergyCalendar energy={daily} weatherKinds={yearWeather.kinds} contract={activeContract} compact={!!o.compact} />
    </Section>
  )
  const devicesView = (<>
          <Section title={tr('Per circuit (measured)')}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 'var(--sp-2)' }}>
        {/* v1.97.0: the mains as the board reads it. Frequency: the Teensy counts the samples of each cycle
            (f = 44 100 / n), the bridge averages the ~90 cycles of each 1.5 s window. */}
        <div className="hp-card" style={{ padding: 'var(--sp-3)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginBottom: 'var(--sp-1)' }}>
            <span>{tr('Mains')}</span>
            <span>{mains.nominal ? tr('{n} Hz grid', { n: mains.nominal }) : ''}</span>
          </div>
          <div style={{ fontSize: 'var(--fs-md)', fontFamily: 'var(--mono)', fontWeight: 700 }}>{isNum(mains.f) ? `${mains.f.toFixed(2)} Hz` : '—'}</div>
          <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 2 }}>{isNum(mains.fMin) ? `5 min: ${mains.fMin.toFixed(2)} – ${mains.fMax.toFixed(2)} Hz` : tr('no frequency in the NILM data')}</div>
          <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 2 }}>{isNum(mains.v) ? `${mains.v.toFixed(1)} V (L–N)` : ''}</div>
        </div>
        {legs.map(l => (
          <div key={l.field} className="hp-card" style={{ padding: 'var(--sp-3)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginBottom: 'var(--sp-1)' }}>
              <span>Circuit {l.label}</span>
              <span style={{ color: l.validated ? 'var(--text3)' : 'var(--warn)' }}>{l.calibrated ? tr('✓ calibrated on the Pi') : l.validated ? tr('✓ firmware v2 scale') : tr('⚠ not calibrated')}{l.inTotal ? '' : tr(' · not in total')}</span>
            </div>
            <div style={{ fontSize: 'var(--fs-md)', fontFamily: 'var(--mono)', fontWeight: 700 }}>{fmtW(liveLegs[l.field])}</div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 2 }}>today {fmtKwh(todayDay?.legKwh?.[l.field])}</div>
            {/* v1.97.0: the CT's error, from the wizard's end-to-end check against the reference load */}
            <div style={{ fontSize: 'var(--fs-xs)', marginTop: 2, color: !l.calibrated ? 'var(--text3)' : !l.verification ? 'var(--warn)' : Math.abs(l.verification.error_pct) <= 3 ? 'var(--ok)' : 'var(--danger)' }}>
              {!l.calibrated ? '' : l.verification
                ? `${tr('Error')} ${errTxt(l.verification.error_pct)}${isNum(liveLegs[l.field]) ? ` (≈ ${(w => w < 10 ? `${w.toFixed(1)} W` : fmtW(w))(Math.abs(liveLegs[l.field] * l.verification.error_pct / 100))} ${tr('now')})` : ''} · ${l.verification.stored === false ? tr('this session, not stored on the Pi') : `${tr('checked')} ${l.verification.verified_at.slice(0, 10)}`}`
                : tr('⚠ error not checked')}
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--sp-1)', color: polarity[l.field]?.state === 'reversed' ? 'var(--danger)' : 'var(--text3)' }}>
              Polarity: {{ ok: '✓ OK', reversed: '⚠ reversed', unknown: tr('— load too low to tell') }[polarity[l.field]?.state || 'unknown']}
            </div>
          </div>
        ))}
      </div>
    </Section>
    <Section title={tr('Calibration (on the Pi)')} right={
      <button onClick={() => setShowCalib(true)} className="hp-focus-visible"
        style={{ padding: 'var(--sp-1) var(--sp-3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-xs)', fontWeight: 700, border: 'none', background: 'var(--accent-vivid)', color: '#fff', cursor: 'pointer' }}>{tr('Calibrate NILM')}</button>}>
      {/* v1.97.0: the wizard's last step alone, on the calibration in place */}
      {legs.some(l => l.calibrated) && (
        <button onClick={() => setShowCalib('check')} className="hp-focus-visible"
          style={{ marginBottom: 'var(--sp-2)', padding: 'var(--sp-1) var(--sp-3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-xs)', fontWeight: 600, border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', cursor: 'pointer' }}>{tr('Check accuracy (kettle, 2 min per CT)')}</button>
      )}
      {calibError && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--warn)' }}>⚠ Calibration state unavailable ({calibError}): config.js defaults in use.</div>}
      {calibration && (
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', fontFamily: 'var(--mono)', lineHeight: 1.8 }}>
          <div>version {calibration.version || 0}{calibration.updated_at ? ` · ${calibration.updated_at}` : tr(' · never calibrated')}</div>
          <div>V_scale {calibration.V_scale ? calibration.V_scale.toFixed(3) : '—'}{calibration.voltage ? ` (${calibration.voltage.method}, ${calibration.voltage.reference_V} V)` : ''}</div>
          {legs.map(l => (
            <div key={l.field}>CT {ctKeyOf(l.field)} ({l.label}): {l.calibrated
              ? `I_scale ${l.I_scale.toFixed(3)} · φ ${l.phi_deg.toFixed(2)}°${Math.abs(l.phi_deg) > 90 ? ' (mounted reversed, corrected in software)' : ''} · ${l.reference?.method || ''}`
              : 'not calibrated'}
              {/* v1.97.0: the end-to-end check, as the wizard measured it */}
              {l.calibrated && <div style={{ paddingLeft: 'var(--sp-3)', color: l.verification ? 'var(--text3)' : 'var(--warn)' }}>{l.verification
                ? `${tr('error')} ${errTxt(l.verification.error_pct)} · ${l.verification.dP_W.toFixed(0)} W vs ${l.verification.ref_W.toFixed(0)} W (${l.verification.reference_method}) · ${l.verification.verified_at.slice(0, 10)}${l.verification.stored === false ? ` · ${tr('this session, not stored on the Pi')}` : ''}`
                : tr('⚠ not checked: use "Check accuracy"')}</div>}
            </div>
          ))}
          {/* v1.97.0: the whole-home power is the sum of the legs, so its error comes from theirs */}
          <div style={{ marginTop: 'var(--sp-1)', color: totalErr ? 'var(--text2)' : 'var(--warn)' }}>{totalErr
            ? `${tr('Whole-home power')}: ${tr('at most')} ± ${totalErr.bound.toFixed(1)} % · ${tr('now')} ${errTxt(totalErr.bias)}${totalErr.weighted ? ` (${tr('weighted by each circuit\'s load')})` : ''}`
            : `${tr('Whole-home power')}: ${tr('error unknown until every circuit in the total is checked')}`}</div>
          <div style={{ color: 'var(--text3)' }}>{tr('Checked at one point: a resistive load (kettle, power factor 1), against the reference meter, whose own accuracy is not included.')}</div>
        </div>
      )}
    </Section>
    <Section title={tr('CT orientation')} right={
      <button onClick={() => setShowCtGuide(true)} className="hp-focus-visible"
        style={{ padding: 'var(--sp-1) var(--sp-3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-xs)', fontWeight: 600, border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', cursor: 'pointer' }}>{tr('Open guide')}</button>}>
      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>
        {tr('Checked continuously: sustained negative power on a leg (no generation configured) means the CT is mounted the wrong way round.')}
      </div>
    </Section>
    <div style={{ padding: 'var(--sp-4)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: 220, gap: 'var(--sp-2)', textAlign: 'center' }}>
      <div style={{ fontSize: 32 }}>🔌</div>
      <div style={{ fontSize: 'var(--fs-md)', fontWeight: 700, color: 'var(--text2)' }}>{tr('Per-appliance breakdown')}</div>
      <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)', maxWidth: 380 }}>
        Waiting for NILM Layer 1 (event detection + classification). The whole-home signal above is live;
        appliances will appear here once the classifier publishes its labels.
      </div>
    </div>
    {/* Data provenance: what the numbers are made of */}
    <Section title={tr('Data source (today)')}>
      <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', fontFamily: 'var(--mono)', lineHeight: 1.7 }}>
        <div>{ENERGY.bucket}/{ENERGY.measurement} · total = {legs.filter(l => l.inTotal).map(l => l.field).join(' + ') || '—'} · {isNum(rateHz) ? `${rateHz.toFixed(2)} Hz` : '—'} · history {histDays.size} day{histDays.size === 1 ? '' : 's'} loaded</div>
        <div>{tr('Energy = window mean × window length (1 min today, 5 min history); windows without data count as 0 and lower the coverage.')}</div>
        <div>{weather.hours.length
          ? `Weather: observed (JMA AMeDAS, 出典: 気象庁, stations within ${(weather.hours.at(-1).distKm ?? 0).toFixed(0)} km), else the JMA forecast${forecast.slots.length ? '' : ' (set your home in Settings)'}; 🌙 night sky not observed, ❔ no data.`
          : tr('No weather data yet.')}</div>
        {similar.length > 0 && <div>Similar days today: {similar.map(x => {
          const d = new Date(x.day.midnight)
          return `${WEEKDAYS[(d.getDay() + 6) % 7]} ${x.day.key.slice(5).replace('-', '/')} ${fmtKwh(x.day.total, 1)}`
        }).join(' · ')} (closest first; weather counts only on days that have it).</div>}
        {excluded.length > 0 && <div style={{ color: 'var(--warn)' }}>⚠ Whole-home figures exclude {excluded.join(', ')}: CT polarity and calibration not validated yet (see the circuits above).</div>}
      </div>
    </Section>
      <Section last title={tr('Data source (month and year)')}>
        <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', lineHeight: 1.7 }}>
          {tr('Energy: NILM daily totals (live readings for 30 days, then the daily archive). Weather: observed by JMA AMeDAS (出典: 気象庁), nearest stations picked on the Pi (the location is never sent), hourly, archived one year')}{yearWeather.hours.length ? ` · ${tr('{n} days with weather', { n: yearWeather.kinds.size })}` : tr(' · no weather data yet')}.
          {' '}{tr("Limit of a day: the lowest of its {n} most similar days among the {pool} before it (routines, rain, sunshine, temperature, humidity; the kind of day only through them); a day to come is matched on its routines only. Projection: each day to come at its similar days' median.", { n: ENERGY.similarDays, pool: ENERGY.similarPoolDays })}
        </div>
      </Section>
  </>)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>

      {/* Live status and Routines / Contract / NILM: in the app's top bar, beside the tab name and beside the
          release and Reload (v1.15.0), only while Energy is the tab shown */}
      {active && slots.status && createPortal(
        <div title={stale ? tr('No recent NILM sample') : `Live · ${Math.round(ageS)} s ago`} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 'var(--fs-xs)', color: 'var(--text2)', fontFamily: 'var(--mono)', whiteSpace: 'nowrap' }}>
          <LiveDot stale={stale} />
          <span className="hp-status-text">{stale
            ? (ageS == null ? tr('No NILM data') : `Stale · ${Math.round(ageS)} s`)
            : `Live · ${Math.round(ageS)} s ago`}</span>
        </div>, slots.status)}
      {/* landscape (v1.31.0): the page's title in the middle of the top bar, larger, instead of over the chart */}
      {active && !stacked && slots.title && createPortal(<span>{{ day: dayTitle, month: activeContract?.utilities?.electricity?.enabled ? tr('Cumulative cost this month') : tr('Cumulative energy this month'), year: income?.salary?.enabled ? tr('Daily savings this year') : activeContract?.utilities?.electricity?.enabled ? tr('Daily bill this year') : tr('Daily energy this year') }[subTab]}</span>, slots.title)}
      {active && slots.actions && createPortal(<div style={{ display: 'flex', gap: 'var(--sp-2)' }}>{actionButtons}</div>, slots.actions)}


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
            {reversedLegs.some(l => l.inTotal) ? tr('whole-home figures are wrong until fixed') : tr('excluded from the whole-home total')}
          </span>
          <button onClick={() => setShowCtGuide(true)} className="hp-focus-visible"
            style={{ marginLeft: 'auto', padding: 'var(--sp-1) var(--sp-3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-xs)', fontWeight: 700, border: '0.5px solid var(--border)', background: 'var(--bg3)', color: 'var(--text)', cursor: 'pointer' }}>{tr('Show fix')}</button>
        </div>
      )}

      {stacked ? (
        // Portrait: the day, the month and the year one under the other, all on the screen (no scrolling: a
        // swipe only ever changes tab). v1.94.0: the same height each, without legends; a double tap on one
        // opens it large (ChartZoom), so their cursors are off here
        <ChartTapContext.Provider value="off">
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <ZoomPanel onOpen={() => setZoom('day')}>{dayView({ title: true, legend: false })}</ZoomPanel>
            <ZoomPanel border onOpen={() => setZoom('month')}>{monthView({ legend: false })}</ZoomPanel>
            <ZoomPanel border onOpen={() => setZoom('year')}>{yearView({ title: true, legend: false, fill: true, compact: true })}</ZoomPanel>
          </div>
        </ChartTapContext.Provider>
      ) : (<>
        {/* Landscape (v1.17.0): one page per chart, stacked: a vertical swipe moves between them (App.jsx), a
            horizontal one changes the main tab. Their dots stand in a column on the right, the current page named. */}
        <div style={{ flex: 1, minHeight: 0, display: 'flex', position: 'relative' }}>
          <div style={{ flex: 1, minWidth: 0, overflow: 'hidden', position: 'relative' }}>
            <div data-subtrack style={{ display: 'flex', flexDirection: 'column', width: '100%', height: `${ENERGY_SUB_TABS.length * 100}%`,
              transform: `translateY(-${ENERGY_SUB_TABS.findIndex(t => t.key === subTab) * (100 / ENERGY_SUB_TABS.length)}%)`, transition: 'transform 0.28s var(--ease)' }}>
          <div style={{ width: '100%', height: `${100 / ENERGY_SUB_TABS.length}%`, display: 'flex', flexDirection: 'column', overflow: 'hidden' }} aria-hidden={subTab !== 'day'}>
            {dayView()}
          </div>
          <div style={{ width: '100%', height: `${100 / ENERGY_SUB_TABS.length}%`, display: 'flex', flexDirection: 'column', overflow: 'hidden' }} aria-hidden={subTab !== 'month'}>
            {monthView()}
          </div>
          <div style={{ width: '100%', height: `${100 / ENERGY_SUB_TABS.length}%`, display: 'flex', flexDirection: 'column', overflow: 'hidden' }} aria-hidden={subTab !== 'year'}>
            {/* v1.73.0: the year view fills the page (its account on top, the calendar centred below it) */}
            <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>{yearView({ fill: true })}</div>
          </div>
            </div>
          </div>
          {/* over the pages (v1.26.0), not beside them, so the charts stay in the middle of the screen; the page's
              name opens on a change, then folds back into its dot. v1.92.0, mouse or trackpad: every page named,
              a button (the wheel moves through them too) */}
          {pointer === 'fine' ? (
            // beside the pages, not over them: wider than the dots, it would hide the end of the year's calendar
            <nav aria-label={tr('Energy pages')} className="hp-subnav" style={{ alignSelf: 'center', flexShrink: 0, margin: '0 var(--sp-2)' }}>
              {ENERGY_SUB_TABS.map((t, i) => (
                <button key={t.key} onClick={() => onSub(i)} aria-current={t.key === subTab ? 'page' : undefined}
                  className={`hp-focus-visible${t.key === subTab ? ' on' : ''}`}>{t.label}</button>
              ))}
            </nav>
          ) : (
          <div aria-hidden="true" style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', zIndex: 3 }}>
            <div className="hp-pager big v" style={{ position: 'static' }}>
              {ENERGY_SUB_TABS.map(t => t.key === subTab ? <i key={t.key} className={subNamed ? 'on lbl' : 'on'}>{subNamed ? t.label : null}</i> : <i key={t.key} />)}
            </div>
          </div>
          )}
        </div>
      </>)}

      {zoom && (
        <ChartZoom onClose={() => setZoom(null)} label={ENERGY_SUB_TABS.find(t => t.key === zoom)?.label}>
          <ChartTapContext.Provider value="single">
            {zoom === 'day' ? dayView({ title: true }) : zoom === 'month' ? monthView() : yearView({ title: true, fill: true })}
          </ChartTapContext.Provider>
        </ChartZoom>
      )}

      {showDevices && (
        <Modal onClose={() => setShowDevices(false)}>
          <div role="dialog" aria-label={tr('Circuits and NILM')} style={{ width: 'min(900px, 94vw)', maxHeight: '88vh', display: 'flex', flexDirection: 'column',
            background: 'var(--bg)', border: '0.5px solid var(--border)', borderRadius: 'var(--r-md, 10px)', overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', padding: 'var(--sp-3) var(--sp-4)', borderBottom: '0.5px solid var(--border)' }}>
              <div style={{ fontSize: 'var(--fs-md)', fontWeight: 700 }}>{tr('⚡ Circuits and NILM')}</div>
              <button onClick={() => setShowDevices(false)} className="hp-focus-visible" aria-label={tr('Close')}
                style={{ marginLeft: 'auto', padding: 'var(--sp-1) var(--sp-3)', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', cursor: 'pointer' }}>✕</button>
            </div>
            <div style={{ overflow: 'auto' }}>{devicesView}</div>
          </div>
        </Modal>
      )}

      {showCtGuide && (
        <Modal onClose={() => setShowCtGuide(false)}>
          <CtPolarityGuide legs={legs} states={polarity} onClose={() => setShowCtGuide(false)} />
        </Modal>
      )}

      {showCalib && (
        <Modal onClose={() => {}}>
          <NilmCalibrationWizard current={calibration} checkOnly={showCalib === 'check'} onClose={() => setShowCalib(false)} onSaved={s => setCalibration(s)} onVerified={(k, e) => { setLocalVerify(x => ({ ...x, [k]: e })); if (e.stored) reloadCalib() }} />
        </Modal>
      )}


      {editingContract && (
        <ContractModal
          contract={editingContract === 'new' ? null : editingContract}
          onSave={handleSaveContract}
          onCancel={() => setEditingContract(null)} sync={contractSync} income={income} days={daily.days || []} />
      )}
    </div>
  )
}

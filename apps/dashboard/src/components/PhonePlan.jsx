// The floor plan on a phone (v1.101.0): to consult, not to edit. The walls, and in each room its values with where
// they are going: ↑ rising, ↓ falling, ~ steady over the last half hour (energy/trend.js). No editor, no mode, no
// view, no furniture. v1.104.0: the rooms in their colours and the walls in white, as in the zone view of the editor.
// A value is white, and coloured only when it is out of its range (hooks/thresholds.js).
// Fitted to the screen, turned a quarter when that makes it larger. A tap on a room opens Sensors on it.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFlux, FLUX } from '../hooks/useInflux.js'
import { useFloorPlan } from '../hooks/useFloorPlan.js'
import { statusColorForValue } from '../hooks/thresholds.js'
import { detectZones, assignSensorsToZones } from '../editor/zoneDetection.js'
import { raySegIntersect } from '../editor/FloorPlanEditor.jsx'
import { zoneKey, zoneColor } from '../energy/zoneColors.js'
import { roomsToday } from '../energy/dayStats.js'
import { trendOf, TREND_STEP } from '../energy/trend.js'
import { bestBox } from '../energy/roomLabels.js'
import { setEditorMode } from '../editorMode.js'
import { locale } from '../i18n/tr.js'
import { useTr } from '../store/index.jsx'

const METRICS = [
  { field: 'temperature', name: 'Temperature', unit: '°C', digits: 1 },
  { field: 'humidity', name: 'Humidity', unit: '%', digits: 0 },
  { field: 'co2', name: 'CO₂', unit: 'ppm', digits: 0 },
]
const ARROW = { up: '↑', down: '↓', flat: '~' }
const MARGIN = 14, MAX_FS = 26, MIN_FS = 9, LINE = 1.3, CHAR = 0.62   // CHAR: width of a monospace character, in em
const dist = (a, b, c, d) => Math.hypot(c - a, d - b)
const turn = p => ({ ...p, x: p.y, y: -p.x })
const turnWall = w => ({ ...w, x1: w.y1, y1: -w.x1, x2: w.y2, y2: -w.x2 })

// onPlan(plan): for Sensors beside it (landscape). sel / onPick(zoneKey): the room picked, shared with Sensors
export function PhonePlan({ onPlan, sel = null, onPick = () => {} }) {
  const tr = useTr(), plan = useFloorPlan()
  useEffect(() => { onPlan?.(plan) }, [plan]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setEditorMode('navigate') }, [])
  // the floors that have walls; the ground floor first shown
  const floors = useMemo(() => (plan?.buildings || []).flatMap(b => (b.apartments || []).flatMap(a => (a.floors || []).filter(f => f.walls?.length)
    .map(f => ({ id: f.id, name: plan.buildings.length > 1 || b.apartments.length > 1 ? `${b.name} · ${a.name} · ${f.name}` : f.name, f })))), [plan])
  const [picked, setPicked] = useState(null)
  const floor = (floors.find(x => x.id === picked) || floors.find(x => x.f.level === 0) || floors[0])?.f || null

  const box = useRef(null), [size, setSize] = useState(null)
  useEffect(() => {
    const el = box.current; if (!el) return
    const ro = new ResizeObserver(([e]) => { const { width: w, height: h } = e.contentRect; if (w > 0 && h > 0) setSize({ w, h }) })
    ro.observe(el); return () => ro.disconnect()
  }, [])

  const hist = useFlux(FLUX.allMetricsHistory('-40m', '5m'), 60000), last = useFlux(FLUX.allLast(), 15000)
  const zones = useMemo(() => {
    if (!floor) return []
    const zs = detectZones(floor, raySegIntersect, dist), of = assignSensorsToZones((floor.sensors || []).filter(s => s.deviceId), zs)
    const measured = new Set(Object.values(of))
    return zs.map((z, i) => ({ key: zoneKey(floor, i), color: zoneColor(floor, i, measured.has(z.id)), cells: z.cells, devices: new Set(Object.keys(of).filter(id => of[id] === z.id)) }))
  }, [floor])

  // walls and rooms in the view: the orientation that draws the plan larger
  const view = useMemo(() => {
    if (!floor || !size) return null
    const fit = walls => { const xs = walls.flatMap(w => [w.x1, w.x2]), ys = walls.flatMap(w => [w.y1, w.y2])
      const x0 = Math.min(...xs), y0 = Math.min(...ys), pw = Math.max(1, Math.max(...xs) - x0), ph = Math.max(1, Math.max(...ys) - y0)
      const k = Math.min((size.w - 2 * MARGIN) / pw, (size.h - 2 * MARGIN) / ph)
      return { k, dx: (size.w - pw * k) / 2 - x0 * k, dy: (size.h - ph * k) / 2 - y0 * k } }
    const a = fit(floor.walls), turned = floor.walls.map(turnWall), b = fit(turned), rot = b.k > a.k * 1.02
    const { k, dx, dy } = rot ? b : a
    const X = p => { const q = rot ? turn(p) : p; return { x: q.x * k + dx, y: q.y * k + dy } }
    const walls = (rot ? turned : floor.walls).map(w => ({ ...w, x1: w.x1 * k + dx, y1: w.y1 * k + dy, x2: w.x2 * k + dx, y2: w.y2 * k + dy, thickness: Math.max(2, (w.thickness || 10) * k) }))
    const byId = new Map(walls.map(w => [w.id, w]))
    const openings = (floor.openings || []).map(o => { const w = byId.get(o.wallId); if (!w) return null
      const len = dist(w.x1, w.y1, w.x2, w.y2) || 1, half = o.width * k / 2 / len, s = Math.max(0, o.t - half), e = Math.min(1, o.t + half), at = t => [w.x1 + (w.x2 - w.x1) * t, w.y1 + (w.y2 - w.y1) * t]
      return { id: o.id, window: String(o.type).startsWith('window'), a: at(s), b: at(e), t: w.thickness } }).filter(Boolean)
    return { walls, openings, zones: zones.map(z => ({ ...z, cells: z.cells.map(X), step: 24 * k })) }
  }, [floor, size, zones])

  // each room's lines: value and trend per metric it measures
  const labels = useMemo(() => {
    if (!view) return []
    return view.zones.map(z => {
      if (!z.devices.size) return null
      const mine = r => z.devices.has(r.device_id), h = hist.data.filter(mine), l = last.data.filter(mine)
      const lines = METRICS.map(m => {
        const r = roomsToday(h, l, m.field, () => ({ key: 'room', label: '' }))[0]; if (!r) return null
        const slots = new Map()
        for (const x of h) if (x._field === m.field) { const t = Date.parse(x._time), v = parseFloat(x._value); if (Number.isFinite(v)) slots.set(t, [...(slots.get(t) || []), v]) }
        const pts = [...slots].map(([t, a]) => ({ t, v: a.reduce((s, v) => s + v, 0) / a.length })).sort((p, q) => p.t - q.t)
        return { m, live: r.live, at: r.at, text: `${r.last.toFixed(m.digits)}${m.unit}`, trend: r.live ? trendOf(pts, TREND_STEP[m.field]) : null, color: statusColorForValue(m.field, r.last) }
      }).filter(Boolean)
      // the box: one line per metric, as wide as the longest possible text, so the size does not change with the values
      const cols = 9, rows = Math.max(1, lines.length), w = cols * CHAR, h2 = rows * LINE
      const b = bestBox(z.cells, view.walls, w, h2); if (!b) return null
      return { key: z.key, x: b.x, y: b.y, fs: Math.max(MIN_FS, Math.min(MAX_FS, b.scale * 0.94)), lines }
    }).filter(Boolean)
  }, [view, hist.data, last.data])

  const error = last.error || hist.error
  const hm = t => new Date(t).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hour12: false })
  const say = l => `${tr(l.m.name)} ${l.text}${l.live ? l.trend ? `, ${tr({ up: 'rising', down: 'falling', flat: 'steady' }[l.trend])}` : '' : `, ${tr('last at {t}', { t: hm(l.at) })}`}`
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {error && <div role="alert" style={{ margin: 'var(--sp-2) var(--sp-3) 0', fontSize: 'var(--fs-xs)', color: 'var(--warn)', border: '1px solid var(--warn)', borderRadius: 'var(--r-sm)', padding: '6px 10px' }}>
        ⚠ {tr('Not updating: the values below may be old')}</div>}
      {floors.length > 1 && <select value={floor?.id || ''} onChange={e => setPicked(e.target.value)} aria-label={tr('Floor')}
        style={{ alignSelf: 'center', marginTop: 'var(--sp-2)', padding: '6px 10px', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-sm)', border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text)' }}>
        {floors.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
      <div ref={box} style={{ flex: 1, minHeight: 0, position: 'relative' }}>
        {size && view && <svg viewBox={`0 0 ${size.w} ${size.h}`} width={size.w} height={size.h} style={{ position: 'absolute', inset: 0, display: 'block' }} role="group" aria-label={tr('Floor plan')}>
          {/* each room in its colour, which is also its touch area; the one picked stands out, the others fade */}
          {view.zones.map(z => <path key={z.key} d={z.cells.map(c => `M${c.x - z.step / 2} ${c.y - z.step / 2}h${z.step}v${z.step}h${-z.step}z`).join('')}
            fill={z.color} fillOpacity={sel ? (z.key === sel ? 0.42 : 0.06) : 0.22} style={{ cursor: z.devices.size ? 'pointer' : 'default' }} onClick={() => z.devices.size && onPick(z.key === sel ? null : z.key)} />)}
          {view.walls.map((w, i) => <line key={w.id || i} x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2} stroke="var(--text)" strokeWidth={w.thickness} strokeLinecap="square" pointerEvents="none" />)}
          {view.openings.map(o => <g key={o.id} pointerEvents="none">
            <line x1={o.a[0]} y1={o.a[1]} x2={o.b[0]} y2={o.b[1]} stroke="var(--bg)" strokeWidth={o.t + 1} />
            {o.window && <line x1={o.a[0]} y1={o.a[1]} x2={o.b[0]} y2={o.b[1]} stroke="#87CEEB" strokeWidth="2.5" />}</g>)}
          {labels.map(l => (
            <g key={l.key} pointerEvents="none" role="img" aria-label={l.lines.length ? l.lines.map(say).join('; ') : tr('no reading')}>
              {l.lines.map((x, i) => { const y = l.y + (i - (l.lines.length - 1) / 2) * l.fs * LINE
                return <text key={x.m.field} x={l.x} y={y} dominantBaseline="central" textAnchor="middle" fontSize={l.fs} fontFamily="var(--mono)" fontWeight="700"
                  fill={!x.live ? 'var(--text3)' : x.color === 'var(--ok)' ? 'var(--text)' : x.color}>
                  {x.live ? x.text : `(${x.text})`}{x.trend && <tspan dx={l.fs * 0.3} fill={x.trend === 'flat' ? 'var(--text2)' : undefined}>{ARROW[x.trend]}</tspan>}</text> })}
              {!l.lines.length && <text x={l.x} y={l.y} dominantBaseline="central" textAnchor="middle" fontSize={Math.min(12, l.fs)} fill="var(--text3)">{tr('no reading')}</text>}
            </g>))}
        </svg>}
        {!floor && <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--sp-5)', textAlign: 'center', color: 'var(--text3)', fontSize: 'var(--fs-sm)' }}>
          {tr('No plan yet: draw it on a tablet or a computer.')}</div>}
      </div>
      {floor && <div style={{ flexShrink: 0, padding: '4px var(--sp-3) var(--sp-2)', textAlign: 'center', fontSize: 'var(--fs-2xs)', color: 'var(--text3)' }}>
        {tr('↑ rising · ↓ falling · ~ steady, over 30 min')}</div>}
    </div>
  )
}

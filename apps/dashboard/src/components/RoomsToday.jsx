// Sensors on a phone (v1.99.0): no history there. By metric, one row per room: the latest value, the day's mean and
// its range (energy/dayStats.js). The track runs from the day's lowest to its highest value over all the rooms: the
// bar is the room's range, the line its mean, the dot now. Tablets and computers keep the timeline.
import { useEffect, useMemo, useState } from 'react'
import { useFlux, FLUX } from '../hooks/useInflux.js'
import { roomsFromPlan } from '../energy/rooms.js'
import { roomsToday, dayScale } from '../energy/dayStats.js'
import { statusColorForValue } from '../hooks/thresholds.js'
import { locale } from '../i18n/tr.js'
import { useTr } from '../store/index.jsx'

const METRICS = [
  { field: 'temperature', name: 'Temperature', icon: '🌡️', unit: '°C', digits: 1, span: 2 },
  { field: 'humidity', name: 'Humidity', icon: '💧', unit: '%', digits: 0, span: 10 },
  { field: 'co2', name: 'CO₂', icon: '💨', unit: 'ppm', digits: 0, span: 200 },
]
const midnight = () => new Date().setHours(0, 0, 0, 0)

export function RoomsToday({ plan: planProp = null, selKey = null, onClearSel = null }) {
  const tr = useTr()
  const [day, setDay] = useState(midnight)
  useEffect(() => { const t = setInterval(() => setDay(midnight()), 60000); return () => clearInterval(t) }, [])
  const [fetched, setFetched] = useState(null)
  useEffect(() => {
    if (planProp) return
    const get = () => fetch('/api/admin/floorplans').then(r => r.ok ? r.json() : null).then(p => p && setFetched(p)).catch(() => {})
    get(); const t = setInterval(get, 60000); return () => clearInterval(t)
  }, [!!planProp]) // eslint-disable-line react-hooks/exhaustive-deps
  const plan = planProp || fetched
  const roomOf = useMemo(() => {
    const m = new Map(roomsFromPlan(plan).flatMap(r => r.deviceIds.map(id => [id, { key: r.key, label: r.label, color: r.color }])))
    return id => m.get(id) || { key: `dev:${id}`, label: `${tr('Unplaced')} · ${id.slice(-8)}`, color: 'var(--text3)' }
  }, [plan, tr])
  const hist = useFlux(FLUX.allMetricsHistory(`time(v: "${new Date(day).toISOString()}")`, '5m'), 60000), last = useFlux(FLUX.allLast(), 15000)
  const panels = useMemo(() => METRICS.map(m => ({ m, rooms: roomsToday(hist.data, last.data, m.field, roomOf) })).filter(p => p.rooms.length), [hist.data, last.data, roomOf])
  const error = last.error || hist.error
  const hm = t => new Date(t).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hour12: false })
  const picked = selKey != null && panels.flatMap(p => p.rooms).find(r => r.key === selKey)

  return (
    <div style={{ height: '100%', overflowY: 'auto', padding: 'var(--sp-3)', display: 'flex', flexDirection: 'column', gap: 'var(--sp-3)' }}>
      {error && <div role="alert" style={{ fontSize: 'var(--fs-xs)', color: 'var(--warn)', border: '1px solid var(--warn)', borderRadius: 'var(--r-sm)', padding: '6px 10px' }}>
        ⚠ {tr('Not updating: the values below may be old')}</div>}
      {picked && onClearSel && <button onClick={onClearSel} className="hp-focus-visible" style={{ alignSelf: 'flex-start', padding: '6px 12px', borderRadius: 999,
        border: '0.5px solid var(--border-strong)', background: 'var(--bg3)', color: 'var(--text)', fontSize: 'var(--fs-xs)', cursor: 'pointer' }}>{picked.label} ✕</button>}
      {!panels.length && <div style={{ margin: 'auto', color: 'var(--text3)', fontSize: 'var(--fs-sm)' }}>{hist.loading || last.loading ? tr('Loading…') : tr('No reading today')}</div>}
      {panels.map(({ m, rooms }) => {
        const { lo, hi } = dayScale(rooms, m.span), x = v => (v - lo) / (hi - lo) * 100, f = v => v.toFixed(m.digits)
        return (
          <section key={m.field} className="hp-card" style={{ padding: 'var(--sp-3)', flexShrink: 0 }}>
            <h2 style={{ margin: '0 0 var(--sp-2)', fontSize: 'var(--fs-sm)', fontWeight: 700 }}><span aria-hidden="true">{m.icon} </span>{tr(m.name)}
              <span style={{ color: 'var(--text3)', fontWeight: 400 }}> · {m.unit}</span></h2>
            {rooms.map(r => (
              <div key={r.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', columnGap: 'var(--sp-3)', alignItems: 'center',
                padding: '8px 0', borderTop: '0.5px solid var(--border)', opacity: picked && r.key !== selKey ? 0.35 : 1 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--fs-sm)', fontWeight: 600 }}>
                    <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: r.color, flexShrink: 0 }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span>
                    {!r.live && <span style={{ color: 'var(--warn)', fontSize: 'var(--fs-xs)', fontWeight: 400, whiteSpace: 'nowrap' }}>⚠ {tr('last at {t}', { t: hm(r.at) })}</span>}
                  </div>
                  <div aria-hidden="true" style={{ position: 'relative', height: 8, margin: '7px 4px 5px', borderRadius: 4, background: 'var(--bg3)' }}>
                    <span style={{ position: 'absolute', top: 0, bottom: 0, left: `${x(r.min)}%`, width: `${Math.max(1.5, x(r.max) - x(r.min))}%`, borderRadius: 4, background: r.color, opacity: 0.45 }} />
                    <span style={{ position: 'absolute', top: -3, bottom: -3, left: `${x(r.avg)}%`, width: 2, marginLeft: -1, background: 'var(--text)' }} />
                    <span style={{ position: 'absolute', top: -1, left: `${x(r.last)}%`, width: 10, height: 10, marginLeft: -5, borderRadius: '50%', background: r.color, border: '2px solid var(--bg)', boxSizing: 'border-box' }} />
                  </div>
                  <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text2)', fontFamily: 'var(--mono)' }}>
                    {tr('avg')} {f(r.avg)} · {f(r.min)}–{f(r.max)} <span style={{ color: 'var(--text3)' }}>(Δ {f(r.max - r.min)})</span></div>
                </div>
                <div style={{ fontFamily: 'var(--mono)', fontWeight: 700, fontSize: 'var(--fs-xl)', textAlign: 'right', minWidth: '4ch', color: r.live ? statusColorForValue(m.field, r.last) : 'var(--text3)' }}>{f(r.last)}</div>
              </div>
            ))}
          </section>)
      })}
      {panels.length > 0 && <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', textAlign: 'center' }}>{tr('Since midnight · bar: range, line: average, dot: now')}</div>}
    </div>
  )
}

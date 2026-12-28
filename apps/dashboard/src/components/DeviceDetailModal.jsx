import { tr } from '../i18n/tr.js'   // v1.80.0: translated texts
import { useState, useEffect } from 'react'
import { usePresenceWindow } from '../hooks/useDeviceStatus.js'
import { useFlux, FLUX } from '../hooks/useInflux.js'
import { splitGaps, polylineOf } from '../hooks/timeSegments.js'
import { statusColorForValue, METRIC_DOMAIN, METRIC_UNIT, METRIC_LABEL } from '../hooks/thresholds.js'
import { Modal } from './Modal.jsx'



const RANGE_CFG = {
  h24: { label:'24h', start:'-24h', every:'5m', ms:864e5,      stepMs:3e5 },
  d7:  { label:'7j',  start:'-7d',  every:'1h', ms:7 * 864e5,  stepMs:36e5 },
  d30: { label:'30j', start:'-30d', every:'6h', ms:30 * 864e5, stepMs:216e5 },
}

const STATUS_META = {
  active:         { get label() { return tr('Active') },    color:'var(--ok)' },
  seen:           { get label() { return tr('Seen') },      color:'var(--accent-vivid)' },
  suspended:      { get label() { return tr('Suspended') }, color:'var(--danger)' },
  pre_registered: { get label() { return tr('Pre-reg') },   color:'var(--info)' },
  bootstrapped:   { get label() { return tr('Bootstrap') }, color:'var(--warn)' },
}

function ProvisioningBadge({ status }) {
  const m = STATUS_META[status] || { label: status, color: 'var(--text2)' }
  return (
    <span style={{
      display:'inline-flex', alignItems:'center', gap:5,
      padding:'2px 10px', borderRadius:99, fontSize:'var(--fs-2xs)', fontWeight:700,
      background:`color-mix(in srgb, ${m.color} 18%, transparent)`, color:m.color,
      textTransform:'uppercase', letterSpacing:'.04em',
    }}>
      <span style={{ width:5, height:5, borderRadius:'50%', background:m.color }}/>
      {m.label}
    </span>
  )
}

function LiveBadge({ isLive, lastSeen }) {
  const color = isLive ? 'var(--ok)' : 'var(--danger)'
  const label = isLive
    ? 'LIVE'
    : lastSeen
      ? `Silencieux depuis ${Math.round((Date.now() - lastSeen) / 60000)}min`
      : tr('No data')
  return (
    <span style={{
      display:'inline-flex', alignItems:'center', gap:5,
      padding:'2px 10px', borderRadius:99, fontSize:'var(--fs-2xs)', fontWeight:700,
      background:`color-mix(in srgb, ${color} 18%, transparent)`, color,
    }}>
      <span style={{ width:5, height:5, borderRadius:'50%', background:color }}/>
      {label}
    </span>
  )
}

// ── Connectivity timeline bar ─────────────────────────────────────
// Segments derived from presenceWindow (count() per window, createEmpty:true).
// A "red" segment means no telemetry. Possible causes: the device
// lost the network, OR a failure on the Pi (homepi-api/Telegraf/InfluxDB)
// prevented ingestion. This component cannot tell the two apart.
function PresenceTimeline({ deviceId, rangeKey, setRangeKey }) {
  const { segments, loading } = usePresenceWindow(deviceId, rangeKey)
  return (
    <div>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:6 }}>
        <span style={{ fontSize:'var(--fs-xs)', color:'var(--text3)', fontWeight:600 }}>{tr('Connectivity')}</span>
        <div style={{ display:'flex', gap:3 }}>
          {Object.entries(RANGE_CFG).map(([k, c]) => (
            <button key={k} onClick={() => setRangeKey(k)} className="hp-focus-visible" style={{
              padding:'2px 8px', borderRadius:'var(--r-sm)', fontSize:9, fontWeight:700, cursor:'pointer',
              border:'none',
              background: rangeKey === k ? 'var(--accent-vivid)' : 'var(--bg3)',
              color: rangeKey === k ? '#fff' : 'var(--text3)',
            }}>{c.label}</button>
          ))}
        </div>
      </div>

      <div style={{ display:'flex', height:20, borderRadius:'var(--r-sm)', overflow:'hidden', gap:1 }}>
        {loading
          ? <div style={{ flex:1, background:'var(--bg3)' }}/>
          : segments.length === 0
            ? <div style={{ flex:1, background:'var(--bg3)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:9, color:'var(--text3)' }}>{tr('No data')}</div>
            : segments.map((s, i) => (
              <div key={i} title={new Date(s.t).toLocaleString()} style={{
                flex:1, background: s.connected ? 'var(--ok)' : 'var(--danger)', opacity:0.85,
              }}/>
            ))
        }
      </div>

      <div style={{ fontSize:9, color:'var(--text3)', marginTop:4, lineHeight:1.4 }}>
        Resolution {RANGE_CFG[rangeKey].every} · a red segment can also come from an API or InfluxDB
        outage on the Pi, not only from the module losing the network.
      </div>
    </div>
  )
}

// ── Metric-focused mini chart: a light version of AxisChart (FloorPlanEditor),
// same thresholds/domains shared through hooks/thresholds.js, without the solar markers.
// Points sit at their own time (they were spaced by index: an outage disappeared); a gap over 3 windows is left empty.
function MiniAxisChart({ series, metric, windowMs, stepMs, height = 130 }) {
  if (!series.length) return null
  const vals = series.map(p => p.v)
  const [domMin, domMax] = METRIC_DOMAIN[metric] || [Math.min(...vals), Math.max(...vals)]
  const range = (domMax - domMin) || 1
  const W = 400, PAD = { left:8, right:8, top:8, bottom:8 }
  const pw = W - PAD.left - PAD.right, ph = height - PAD.top - PAD.bottom
  const yOf = v => PAD.top + (1 - (Math.max(domMin, Math.min(domMax, v)) - domMin) / range) * ph
  const to = Date.now(), from = to - windowMs
  const xOf = t => PAD.left + Math.min(1, Math.max(0, (t - from) / windowMs)) * pw
  const fmt = t => new Date(t).toLocaleString([], windowMs <= 864e5 ? { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false } : { month:'2-digit', day:'2-digit' })
  const last = series.at(-1).v
  const color = statusColorForValue(metric, last)

  return (
    <div>
      <div style={{ textAlign:'right', fontFamily:'var(--mono)', fontWeight:700, color, marginBottom:4, fontSize:'var(--fs-sm)' }}>
        {last.toFixed(1)}{METRIC_UNIT[metric] || ''}
      </div>
      <svg width="100%" viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none">
        {splitGaps(series, stepMs * 3).map((seg, i) => (
          <polyline key={i} points={polylineOf(seg, xOf, yOf)} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
        ))}
      </svg>
      <div style={{ display:'flex', justifyContent:'space-between', fontSize:9, color:'var(--text3)', fontFamily:'var(--mono)' }}>
        <span>{fmt(from)}</span><span>{fmt(to)}</span>
      </div>
    </div>
  )
}

// ── One tab per metric, derived from the fields THIS device actually publishes
// (readings), never from a static list. An SCD41 has no
// pressure, a BME688 has no co2: showing an empty tab would be misleading.
function MetricTabs({ deviceId, readings, rangeKey }) {
  const METRICS = Object.keys(METRIC_LABEL).filter(m => readings?.[m] != null && readings[m] !== '')
  const [shown, setShown] = useState(METRICS[0] || null)

  useEffect(() => {
    if (METRICS.length && !METRICS.includes(shown)) setShown(METRICS[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [METRICS.join(',')])

  const cfg = RANGE_CFG[rangeKey]
  const hist = useFlux(shown ? FLUX.metricHistory(shown, cfg.start, cfg.every) : null, 30000)

  if (!METRICS.length) {
    return (
      <div style={{ height:130, display:'flex', alignItems:'center', justifyContent:'center', color:'var(--text3)', fontSize:12 }}>
        No metric available
      </div>
    )
  }

  const series = (hist.data ?? [])
    .filter(r => r.device_id === deviceId)
    .map(r => ({ t: new Date(r._time).getTime(), v: parseFloat(r._value) }))
    .filter(p => !isNaN(p.v))

  return (
    <div>
      <div style={{ display:'flex', gap:4, marginBottom:10, flexWrap:'wrap' }}>
        {METRICS.map(m => (
          <button key={m} onClick={() => setShown(m)} className="hp-focus-visible" style={{
            flex:'1 1 60px', padding:'4px 0', borderRadius:'var(--r-sm)', border:'none', cursor:'pointer',
            fontSize:10, fontWeight:700,
            background: shown === m ? 'var(--accent-soft)' : 'var(--bg3)',
            color: shown === m ? 'var(--accent-vivid)' : 'var(--text3)',
          }}>{METRIC_LABEL[m]}</button>
        ))}
      </div>
      {series.length < 2
        ? <div style={{ height:120, display:'flex', alignItems:'center', justifyContent:'center', color:'var(--text3)', fontSize:12 }}>{tr('Not enough data')}</div>
        : <MiniAxisChart series={series} metric={shown} windowMs={cfg.ms} stepMs={cfg.stepMs}/>
      }
    </div>
  )
}

// ── Modal principal ──────────────────────────────────────────────────────────
// Read-only view: provisioning identity + live status + per-metric charts
// + connectivity timeline. The actions (Confirm/Suspend/OTA) stay in
// FleetTab (inline expand), deliberately separate from this component.
export function DeviceDetailModal({ device, readings, onClose }) {
  const [rangeKey, setRangeKey] = useState('h24')
  if (!device) return null

  const info = device.info
  const liveInfo = device.liveInfo

  return (
    <Modal onClose={onClose}>
      <div className="hp-card hp-card--elevated" style={{
        width:'min(480px,100%)', maxHeight:'88vh', overflow:'auto',
        padding:'var(--sp-5)', boxShadow:'var(--shadow-3)',
      }}>

        {/* Header */}
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:'var(--sp-4)' }}>
          <div>
            <div style={{ fontFamily:'var(--mono)', fontSize:'var(--fs-md)', fontWeight:700 }}>{info.device_id}</div>
            <div style={{ display:'flex', gap:8, marginTop:6, flexWrap:'wrap' }}>
              <ProvisioningBadge status={info.status}/>
              <LiveBadge isLive={liveInfo?.isLive} lastSeen={liveInfo?.lastSeen}/>
            </div>
          </div>
          <button onClick={onClose} className="hp-focus-visible" style={{
            background:'none', border:'none', color:'var(--text3)', fontSize:20, cursor:'pointer', lineHeight:1,
          }}>×</button>
        </div>

        {/* Provisioning identity */}
        <div style={{ background:'var(--bg3)', borderRadius:'var(--r-sm)', padding:'var(--sp-2) var(--sp-3)', marginBottom:'var(--sp-4)' }}>
          {[
            ['hw_model',  info.hw_model],
            ['Firmware',  info.fw_version],
            [tr('Chip ID'),   info.chip_id],
            [tr('Cert exp.'), info.cert_expiry ? new Date(info.cert_expiry).toLocaleDateString() : null],
          ].filter(([, v]) => v).map(([k, v]) => (
            <div key={k} style={{ display:'flex', justifyContent:'space-between', padding:'3px 0', fontSize:11 }}>
              <span style={{ color:'var(--text3)' }}>{k}</span>
              <span style={{ fontFamily:'var(--mono)', color:'var(--text2)' }}>{v}</span>
            </div>
          ))}
        </div>

        {/* Per-metric charts */}
        <div style={{ marginBottom:'var(--sp-4)' }}>
          <MetricTabs deviceId={info.device_id} readings={readings} rangeKey={rangeKey}/>
        </div>

        {/* Connectivity timeline */}
        <PresenceTimeline deviceId={info.device_id} rangeKey={rangeKey} setRangeKey={setRangeKey}/>
      </div>
    </Modal>
  )
}
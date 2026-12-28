// The security shield of the top bar (v1.99.0), in place of the Security tab: green, red on a problem, grey when the
// state cannot be read (security.js). A tap opens the Grafana security dashboard; the demo and the presentation mode
// have no Grafana (it masks nothing), so there it opens the counters kept in the dashboard (SecurityDetails).
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { usePromInstant, Q } from '../hooks/usePrometheus.js'
import { offlineState, onOfflineState } from '../offline/install.js'
import { securityState, SECURITY_ALERTS_QUERY } from '../security.js'
import { GRAFANA_BASE, GRAFANA_DASHBOARDS } from '../config.js'
import { isDemo } from '../demo/mode.js'
import { useStore, useTr } from '../store/index.jsx'
import { Modal } from './Modal.jsx'
import { SecurityDetails } from './SecurityDetails.jsx'

const { uid, slug } = GRAFANA_DASHBOARDS.security
const GRAFANA_SOC = `${GRAFANA_BASE}/d/${uid}/${slug}?kiosk=tv&theme=dark`
const COLOR = { ok: 'var(--ok)', bad: 'var(--danger)', unknown: 'var(--text3)' }
// the state is in the drawing too, not only in the colour
const MARK = { ok: 'M8.5 12.2l2.4 2.4 4.6-4.8', bad: 'M12 8v5M12 16v.2', unknown: 'M9 12h6' }

export function SecurityShield() {
  const tr = useTr(), { presenting } = useStore()
  const services = usePromInstant(Q.secServices, 30000), alerts = usePromInstant(SECURITY_ALERTS_QUERY, 30000)
  const [offline, setOffline] = useState(offlineState().offline), [open, setOpen] = useState(false)
  useEffect(() => onOfflineState(s => setOffline(s.offline)), [])
  const { state, problems } = securityState(services, alerts, offline)
  const label = state === 'ok' ? tr('Security: no problem') : state === 'bad' ? tr('Security: {what}', { what: problems.join(', ') }) : tr('Security: state unknown')
  const look = { flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '3px 6px', borderRadius: 'var(--r-sm)', cursor: 'pointer',
    color: COLOR[state], background: state === 'bad' ? 'color-mix(in srgb, var(--danger) 18%, var(--bg))' : 'var(--bg2)', border: `0.5px solid ${state === 'bad' ? 'var(--danger)' : 'var(--border)'}` }
  const icon = <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 2.8l7.5 2.8v5.6c0 4.7-3.1 8.2-7.5 10-4.4-1.8-7.5-5.3-7.5-10V5.6z" fill="currentColor" fillOpacity="0.16" /><path d={MARK[state]} /></svg>
  if (!presenting && !isDemo()) return <a href={GRAFANA_SOC} target="_blank" rel="noopener noreferrer" className="hp-focus-visible" aria-label={label} title={label} style={look}>{icon}</a>
  return (<>
    <button onClick={() => setOpen(true)} className="hp-focus-visible" aria-label={label} title={label} style={look}>{icon}</button>
    {open && createPortal(<Modal onClose={() => setOpen(false)}>
      <div className="hp-card hp-card--elevated" style={{ width: 'min(560px, 100%)', maxHeight: '88vh', overflow: 'auto', padding: 'var(--sp-4)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-2)', fontWeight: 700 }}><span style={{ color: COLOR[state], display: 'flex' }}>{icon}</span>{label}
          <button onClick={() => setOpen(false)} aria-label={tr('Close')} className="hp-focus-visible" style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'var(--text3)', fontSize: 20, cursor: 'pointer' }}>×</button></div>
        <SecurityDetails />
      </div></Modal>, document.body)}
  </>)
}

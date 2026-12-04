import { usePromInstant, Q, scalar, allSeries } from '../hooks/usePrometheus.js'
import { useDevices } from '../hooks/useDevices.js'
import { useTr, useStore } from '../store/index.jsx'
import { useState } from 'react'
import { SecurityDetails } from '../components/SecurityDetails.jsx'
import { isDemo } from '../demo/mode.js'
// v1.79.0: English by default, translated through tr() (i18n/tr.js)

const GRAFANA_SOC = '/grafana/d/ioxg69q/security?kiosk=tv&theme=dark'

function StatusBanner({ allUp, localThreats }) {
  const tr = useTr()
  const ok = allUp && localThreats === 0
  return (
    <div className="hp-card hp-card--elevated" style={{
      background: ok ? 'color-mix(in srgb, var(--ok) 10%, transparent)' : 'color-mix(in srgb, var(--warn) 10%, transparent)',
      borderColor: ok ? 'var(--ok)' : 'var(--warn)',
      display: 'flex', alignItems: 'center', gap: 'var(--sp-4)', padding: 'var(--sp-5)',
    }}>
      <div style={{ fontSize: 32 }}>{ok ? '🛡️' : '⚠️'}</div>
      <div>
        <div style={{ fontSize: 'var(--fs-xl)', fontWeight: 700, color: ok ? 'var(--ok)' : 'var(--warn)' }}>
          {ok ? tr('Your home is protected') : tr('Activity to check')}
        </div>
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text2)' }}>
          {allUp ? tr('Every security service is running') : tr('A security service is stopped')}
        </div>
      </div>
    </div>
  )
}

function DevicesSummary() {
  const tr = useTr()
  const { devices, loading, counts } = useDevices(30000)
  if (loading && !devices.length) return null

  const total = devices.length
  const active = counts.active || 0
  const expiringSoon = devices.filter(d => {
    if (!d.cert_expiry) return false
    const days = (new Date(d.cert_expiry) - Date.now()) / 86400000
    return days < 14
  })
  const allGood = total > 0 && active === total && expiringSoon.length === 0

  return (
    <div className="hp-card" style={{ marginTop: 'var(--sp-4)', padding: 'var(--sp-5)' }}>
      <div className="hp-eyebrow" style={{ marginBottom: 'var(--sp-3)' }}>{tr('Connected devices')}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-3)' }}>
        <span style={{ fontSize: 24 }}>{allGood ? '✅' : '⚠️'}</span>
        <div>
          <div style={{ fontSize: 'var(--fs-md)', fontWeight: 700 }}>
            {tr('{active}/{total} devices connected securely', { active, total })}
          </div>
          {expiringSoon.length > 0 && (
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--warn)' }}>
              {tr('{n} certificate(s) to renew soon', { n: expiringSoon.length })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function SecurityTab() {
  const tr = useTr()
  // v1.80.0: the details in the dashboard (demo: sample data; presentation: the real counters, no IP); Grafana in
  // the personal mode only
  const { presenting } = useStore(), grafana = !presenting && !isDemo()
  const [details, setDetails] = useState(false)
  const svcs  = usePromInstant(Q.secServices, 30000)
  const local = usePromInstant(Q.bansLocal,   60000)

  const svcList      = allSeries(svcs.value ?? [])
  const allUp        = svcList.length > 0 && svcList.every(s => s.last === 1)
  const localThreats = scalar(local.value)

  return (
    <div style={{ height: '100%', overflow: 'auto', padding: 'var(--sp-4) var(--sp-5)' }}>
      <StatusBanner allUp={allUp} localThreats={localThreats} />

      <div className="hp-card" style={{ marginTop: 'var(--sp-4)', padding: 'var(--sp-5)', textAlign: 'center' }}>
        <div className="hp-eyebrow">{tr('Attempts blocked this week')}</div>
        <div className="hp-kpi-value--hero" style={{ marginTop: 8 }}>{localThreats}</div>
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 4 }}>
          {tr('From your network only: the worldwide community blocklist is not counted')}
        </div>
      </div>

      <DevicesSummary />

      <button onClick={() => setDetails(d => !d)} className="hp-focus-visible" style={{
        display: 'block', width: '100%', marginTop: 'var(--sp-4)', textAlign: 'center', padding: 'var(--sp-3)', cursor: 'pointer', background: 'none',
        borderRadius: 'var(--r-md)', border: '0.5px solid var(--border)', color: 'var(--text2)', fontSize: 'var(--fs-base)',
      }}>
        {tr('Technical details')} {details ? '▴' : '▾'}
      </button>
      {details && <SecurityDetails />}
      {details && grafana && <a href={GRAFANA_SOC} target="_blank" rel="noopener noreferrer" className="hp-focus-visible" style={{
        display: 'block', marginTop: 'var(--sp-3)', textAlign: 'center', padding: 'var(--sp-2)', fontSize: 'var(--fs-sm)', color: 'var(--text3)' }}>
        {tr('Full Grafana dashboard')} →</a>}
    </div>
  )
}
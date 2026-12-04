// Demo mode (v1.78.0): a band that stays on every screen while the dashboard shows sample data, so a screenshot or a
// screen share can never be taken for the real system. "Leave" only on a device that entered the demo (not in the
// public demo build).
import { isDemo, demoBuild, leaveDemo } from '../demo/mode.js'
import { useTr } from '../store/index.jsx'

export function DemoBanner() {
  const tr = useTr()   // v1.79.0
  if (!isDemo()) return null
  return (
    <div role="status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'var(--sp-3)', padding: '3px var(--sp-3)',
      background: '#B4530A', color: '#fff', fontSize: 'var(--fs-xs)', fontWeight: 700, letterSpacing: '0.04em', flexShrink: 0 }}>
      <span>{tr('DEMO · sample data · not a real home')}</span>
      {!demoBuild && <button onClick={leaveDemo} className="hp-focus-visible"
        style={{ background: 'rgba(255,255,255,0.18)', border: 'none', color: '#fff', borderRadius: 999, padding: '1px 10px', fontSize: 'var(--fs-2xs)', cursor: 'pointer' }}>{tr('Leave the demo')}</button>}
    </div>
  )
}

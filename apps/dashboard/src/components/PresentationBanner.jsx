// Presentation mode (v1.84.0): a band on every screen while this device presents, so nobody takes the sample amounts
// behind the charts in yen for real ones: the system is real, the money is hidden (¥••••) and drawn from samples.
import { useStore, useTr } from '../store/index.jsx'

export function PresentationBanner() {
  const tr = useTr(), { presenting } = useStore()
  if (!presenting) return null
  return (
    <div role="status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '3px var(--sp-3)',
      background: 'var(--bg3)', color: 'var(--text2)', borderBottom: '0.5px solid var(--border)', fontSize: 'var(--fs-xs)', fontWeight: 600, letterSpacing: '0.02em', flexShrink: 0 }}>
      {tr('Presentation · live system · amounts hidden, charts in yen drawn from sample amounts')}
    </div>
  )
}

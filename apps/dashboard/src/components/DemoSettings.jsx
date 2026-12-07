// Settings › Demo (v1.78.0): shown only in the public demo build (v1.84.0, demo/mode.js), to say what the reader is
// looking at. The personal dashboard has no demo switch; it shows itself to others with the presentation mode.
import { useTr } from '../store/index.jsx'

export function DemoSettings() {
  const tr = useTr()   // v1.79.0
  return (
    <div style={{ padding: 'var(--sp-3) 0', borderBottom: '0.5px solid var(--border)' }}>
      <div style={{ fontSize: 'var(--fs-base)', color: 'var(--text2)' }}>{tr('Demo (sample data)')} <span style={{ color: '#E8833A', fontWeight: 700 }}>· {tr('on')}</span></div>
      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 2, maxWidth: 520 }}>
        {tr('Every screen on generated data (energy, bills, salary, savings, sensors, system), marked DEMO on every screen. Nothing is read from or written to a real home.')}</div>
    </div>
  )
}

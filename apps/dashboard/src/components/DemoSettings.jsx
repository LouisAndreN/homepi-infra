// Settings › Demo (v1.78.0, demo/mode.js): the dashboard on sample data, to show every screen (savings included)
// without any real figure. Separate from the presentation mode, which keeps the real system and hides the personal
// data.
import { isDemo, demoBuild, enterDemo, leaveDemo } from '../demo/mode.js'

export function DemoSettings() {
  const on = isDemo()
  const btn = { padding: '6px 12px', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--border)', background: 'var(--bg3)', color: 'var(--text)', cursor: 'pointer', fontSize: 'var(--fs-sm)' }
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--sp-3)', flexWrap: 'wrap', padding: 'var(--sp-3) 0', borderBottom: '0.5px solid var(--border)' }}>
      <div>
        <div style={{ fontSize: 'var(--fs-base)', color: 'var(--text2)' }}>Demo (sample data) {on && <span style={{ color: '#E8833A', fontWeight: 700 }}>· on</span>}</div>
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 2, maxWidth: 520 }}>
          Every screen on generated data (energy, bills, salary, savings, sensors, system), marked DEMO on every screen. Nothing is read from
          or written to the Pi. For the real system with the personal data hidden, use the presentation mode.</div>
      </div>
      {!demoBuild && (on ? <button style={btn} onClick={leaveDemo}>Leave the demo</button> : <button style={btn} onClick={enterDemo}>Open the demo</button>)}
    </div>
  )
}

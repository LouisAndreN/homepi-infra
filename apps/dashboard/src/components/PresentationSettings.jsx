// Settings › Presentation mode (v1.77.0, presentation.js): show this device to others with the personal data
// hidden. Turning it on is immediate; turning it off asks for this device's offline-copy unlock (Android's prompt
// when set, else the PIN), so it cannot be left by a slip during a screen share. Without an offline copy set up,
// leaving is not protected (said here).
import { useEffect, useState } from 'react'
import { usePresentation, setPresenting } from '../presentation.js'
import { copy } from '../offline/install.js'
import { evaluateFingerprint } from '../offline/fingerprint.js'
import { useTr } from '../store/index.jsx'

export function PresentationSettings({ S }) {
  const tr = useTr()   // v1.79.0
  const on = usePresentation()
  const [mode, setMode] = useState(null), [pin, setPin] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [asking, setAsking] = useState(false)
  useEffect(() => { (async () => setMode(!(await copy.configured()) ? 'none' : (await copy.hasFingerprint()) ? 'bio' : 'pin'))() }, [on])
  async function leave() {
    setMsg('')
    if (mode === 'none') { setPresenting(false); return }
    if (mode === 'pin') { setAsking(true); return }
    setBusy(true)
    try { const p = await copy.fingerprintParams(); if (await copy.unlockPrf(await evaluateFingerprint(p.credentialId, p.prfSalt))) setPresenting(false); else setMsg(`⚠ ${tr('Not recognised')}`) }
    catch (e) { setMsg(e?.name === 'NotAllowedError' ? `⚠ ${tr('Cancelled')}` : `⚠ ${e?.message || e}`) }
    setBusy(false)
  }
  async function withPin() {
    setBusy(true); const r = await copy.unlockPin(pin); setBusy(false); setPin('')
    if (r.ok) { setAsking(false); setPresenting(false) }
    else setMsg(r.erased ? `⚠ ${tr('5 wrong PINs: the offline copy was erased')}` : `⚠ ${tr('Wrong PIN ({n} left)', { n: r.left })}`)
  }
  const btn = { padding: '6px 12px', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--border)', background: 'var(--bg3)', color: 'var(--text)', cursor: 'pointer', fontSize: 'var(--fs-sm)' }
  return (
    <div style={{ padding: 'var(--sp-3) 0', borderBottom: '0.5px solid var(--border)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--sp-3)', flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 'var(--fs-base)', color: 'var(--text2)' }}>{tr('Presentation mode')} {on && <span style={{ color: 'var(--ok)', fontWeight: 700 }}>· {tr('on')}</span>}</div>
          <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 2, maxWidth: 520 }}>
            {tr('To show this device to others: the real system (energy in kWh, sensors, system, security), every amount in yen as ¥•••• and the charts in yen drawn from sample amounts; the home location, the contract editor and the prompts are hidden. This device only; nothing changes on the Pi.')}
            {' '}{mode === 'none' ? tr('Leaving it is not protected: turn the offline copy on to protect it.') : tr("Leaving it asks for this device's unlock.")}</div>
        </div>
        {!on ? <button style={btn} onClick={() => { setMsg(''); setPresenting(true) }}>{tr('Turn on')}</button>
          : <button style={btn} disabled={busy} onClick={leave}>{mode === 'bio' ? `👆 ${tr('Turn off')}` : tr('Turn off')}</button>}
      </div>
      {asking && on && <div style={{ display: 'flex', gap: 'var(--sp-2)', marginTop: 'var(--sp-2)', alignItems: 'center' }}>
        <input type="password" inputMode="numeric" autoComplete="off" value={pin} placeholder={tr('PIN')} aria-label={tr('PIN to leave the presentation mode')}
          onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))} style={{ ...S, minWidth: 0, width: 130, textAlign: 'center', letterSpacing: '0.2em' }} />
        <button style={btn} disabled={busy || pin.length < 6} onClick={withPin}>{tr('Confirm')}</button></div>}
      {msg && <div role="status" style={{ marginTop: 'var(--sp-2)', fontSize: 'var(--fs-xs)', color: 'var(--warn)' }}>{msg}</div>}
    </div>
  )
}

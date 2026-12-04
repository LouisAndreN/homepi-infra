// The offline copy's gate (v1.74.0, offline/install.js): when the Pi cannot be reached and the copy is locked, a
// sheet asks for the fingerprint (asked at once when one is set up) or the PIN; while the screens are served from
// the copy, a pill at the top says so with the copy's time. Nothing here is shown online.
// v1.76.0: while Android's own prompt (fingerprint or screen lock) is up, only a dark backdrop here: this sheet
// shows only if the prompt is cancelled or fails, or when the device unlocks with a PIN.
// v1.75.0: only this device's way to unlock: the fingerprint button (asked at once) or the PIN field, never both.
import { locale } from '../i18n/tr.js'
import { useEffect, useState } from 'react'
import { copy, offlineState, onOfflineState, unlocked, notNow } from '../offline/install.js'
import { evaluateFingerprint } from '../offline/fingerprint.js'
import { useTr } from '../store/index.jsx'

const when = t => new Date(t).toLocaleString(locale(), { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

export function OfflineGate() {
  const tr = useTr()   // v1.79.0
  const [st, setSt] = useState(offlineState())
  const [pin, setPin] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [fp, setFp] = useState(null)
  useEffect(() => onOfflineState(setSt), [])
  useEffect(() => { if (st.needUnlock) copy.hasFingerprint().then(f => { setFp(f); if (f) finger() }); else { setPin(''); setMsg('') } }, [st.needUnlock]) // eslint-disable-line react-hooks/exhaustive-deps
  async function finger() {
    setBusy(true); setMsg('')
    try { const p = await copy.fingerprintParams(); if (p && await copy.unlockPrf(await evaluateFingerprint(p.credentialId, p.prfSalt))) unlocked(); else setMsg(tr('Not recognised: try again')) }
    catch (e) { setMsg(e?.name === 'NotAllowedError' ? tr('Cancelled') : String(e?.message || e)) }
    setBusy(false)
  }
  async function withPin(e) {
    e?.preventDefault(); setBusy(true)
    const r = await copy.unlockPin(pin)
    setBusy(false); setPin('')
    if (r.ok) unlocked()
    else if (r.erased) { setMsg(tr('5 wrong PINs: the offline copy was erased')); setTimeout(notNow, 2500) }
    else setMsg(tr('Wrong PIN: {n} tries left before the copy is erased', { n: r.left }))
  }
  return <>
    {st.offline && st.servedAt && <div role="status" style={{ position: 'fixed', top: 6, left: '50%', transform: 'translateX(-50%)', zIndex: 900,
      background: 'var(--bg2)', border: '1px solid var(--warn)', color: 'var(--text)', borderRadius: 999, padding: '3px 12px', fontSize: 'var(--fs-xs)', boxShadow: 'var(--shadow-3)' }}>
      📴 {tr('Offline copy')} · {when(st.servedAt)} · {tr('not live')}</div>}
    {/* Android's prompt in front: the backdrop alone (fp null: still reading the device's setting) */}
    {st.needUnlock && (fp === null || (fp && busy && !msg)) && <div aria-hidden="true" style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(5,7,10,0.82)' }} />}
    {st.needUnlock && fp !== null && !(fp && busy && !msg) && <div role="dialog" aria-modal="true" aria-label="Unlock the offline copy" style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(5,7,10,0.82)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--sp-4)' }}>
      <form onSubmit={withPin} style={{ background: 'var(--bg1, var(--bg2))', border: '0.5px solid var(--border)', borderRadius: 'var(--r-md, 12px)', padding: 'var(--sp-5)', width: 'min(360px, 100%)', textAlign: 'center' }}>
        <div style={{ fontSize: 28 }}>📴</div>
        <div style={{ fontWeight: 700, fontSize: 'var(--fs-md)', margin: '6px 0' }}>{tr('The Pi is not reachable')}</div>
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)', marginBottom: 'var(--sp-4)' }}>{tr('Unlock the copy kept on this device to see the dashboard as it was the last time it was open.')}</div>
        {fp && <button type="button" onClick={finger} disabled={busy} className="hp-focus-visible"
          style={{ width: '100%', padding: '10px', borderRadius: 'var(--r-sm)', border: 'none', background: 'var(--accent, #3383d0)', color: '#fff', fontWeight: 700, fontSize: 'var(--fs-base)', cursor: 'pointer', marginBottom: 'var(--sp-3)' }}>
          👆 {tr('Unlock (fingerprint or screen lock)')}</button>}
        {!fp && <>
        <input type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]*" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} placeholder={tr('PIN')} aria-label={tr('PIN')}
          style={{ width: '100%', padding: '10px', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text)', fontSize: 'var(--fs-md)', textAlign: 'center', letterSpacing: '0.3em' }} />
        <button type="submit" disabled={busy || pin.length < 6} className="hp-focus-visible"
          style={{ width: '100%', marginTop: 'var(--sp-2)', padding: '9px', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--border)', background: 'var(--bg3)', color: 'var(--text)', cursor: 'pointer' }}>
          {busy ? tr('Unlocking…') : tr('Unlock with the PIN')}</button></>}
        {msg && <div role="alert" style={{ marginTop: 'var(--sp-3)', fontSize: 'var(--fs-xs)', color: 'var(--warn)' }}>{msg}</div>}
        <button type="button" onClick={notNow} style={{ marginTop: 'var(--sp-3)', background: 'none', border: 'none', color: 'var(--text3)', fontSize: 'var(--fs-xs)', cursor: 'pointer' }}>{tr('Not now')}</button>
      </form>
    </div>}
  </>
}

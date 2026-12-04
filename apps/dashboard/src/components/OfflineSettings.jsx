// Settings › Offline copy (v1.74.0): set the copy up on this device with a PIN, erase it.
// v1.75.0: a switch chooses this device's way to unlock: the fingerprint (the PIN then deleted from the device) or a PIN.
// v1.76.0: "biometrics or the screen lock": a device without a fingerprint reader (the tablet) uses its screen lock.
// The copy itself is filled by offline/install.js as the dashboard is used online (no extra download).
import { useEffect, useState } from 'react'
import { copy } from '../offline/install.js'
import { fingerprintAvailable, registerFingerprint, evaluateFingerprint } from '../offline/fingerprint.js'
import { idbStorage } from '../offline/idb.js'

export function OfflineSettings({ S }) {
  const [info, setInfo] = useState(null), [pin, setPin] = useState(''), [pin2, setPin2] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  const [canFp, setCanFp] = useState(false), [confirmErase, setConfirmErase] = useState(false), [switching, setSwitching] = useState(null)
  async function refresh() {
    const m = await idbStorage.getMeta(), entries = m ? await idbStorage.entries() : []
    setInfo({ on: !!m, fp: !!m?.prf, count: entries.length, newest: entries.reduce((a, [, e]) => Math.max(a, e.at), 0) || null })
  }
  useEffect(() => { refresh(); fingerprintAvailable().then(setCanFp) }, [])
  const run = async (fn, ok) => { setBusy(true); setMsg(''); try { await fn(); setMsg(ok); setPin(''); setPin2(''); setSwitching(null) } catch (e) { setMsg(e?.name === 'NotAllowedError' ? '⚠ Cancelled' : `⚠ ${e?.message || e}`) } setBusy(false); refresh() }
  const setup = () => run(async () => { if (pin !== pin2) throw new Error('The two PINs differ'); await copy.setup(pin) }, 'Offline copy on: it fills as you use the dashboard')
  // v1.75.0: the fingerprint replaces the PIN on this device (the PIN confirms once, then is deleted from it)
  const toFingerprint = () => run(async () => {
    const r = await copy.unlockPin(pin); if (!r.ok) throw new Error(r.erased ? 'Copy erased (5 wrong PINs)' : `Wrong PIN (${r.left} left)`)
    const f = await registerFingerprint(); await copy.addFingerprint(pin, f.prfOutput, f.credentialId, f.prfSalt)
  }, 'On: Android\'s prompt (fingerprint or screen lock) alone unlocks the copy on this device (the PIN is deleted from it)')
  // back to a PIN: the fingerprint confirms, a new PIN replaces it
  const toPin = () => run(async () => {
    if (pin !== pin2) throw new Error('The two PINs differ')
    const p = await copy.fingerprintParams(); await copy.switchToPin(await evaluateFingerprint(p.credentialId, p.prfSalt), pin)
  }, 'Off: the new PIN unlocks the copy on this device')
  const btn = { padding: '6px 12px', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--border)', background: 'var(--bg3)', color: 'var(--text)', cursor: 'pointer', fontSize: 'var(--fs-sm)' }
  const pinIn = (v, set, label) => <input type="password" inputMode="numeric" autoComplete="new-password" value={v} placeholder={label} aria-label={label}
    onChange={e => set(e.target.value.replace(/\D/g, '').slice(0, 12))} style={{ ...S, minWidth: 0, width: 130, textAlign: 'center', letterSpacing: '0.2em' }} />
  if (!info) return null
  return (
    <div style={{ padding: 'var(--sp-3) 0', borderBottom: '0.5px solid var(--border)' }}>
      <div style={{ fontSize: 'var(--fs-base)', color: 'var(--text2)' }}>Offline copy on this device</div>
      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', margin: '2px 0 var(--sp-3)' }}>
        Energy, finances and system health as last seen, readable when the Pi cannot be reached (no VPN). Encrypted on this device, with its
        own setting: unlocked by Android's prompt (fingerprint, or the screen lock on a device without one) or by a PIN. Kept 7 days; 5 wrong PINs erase it. Read-only: entries made offline are not saved yet.</div>
      {!info.on ? <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap', alignItems: 'center' }}>
        {pinIn(pin, setPin, 'PIN (6–12 digits)')}{pinIn(pin2, setPin2, 'PIN again')}
        <button style={btn} disabled={busy || pin.length < 6} onClick={setup}>Turn on</button>
      </div> : <>
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text2)', marginBottom: 'var(--sp-2)' }}>
          On · {info.count} response{info.count === 1 ? '' : 's'} kept{info.newest ? `, newest ${new Date(info.newest).toLocaleString('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}` : ''}</div>
        {/* v1.75.0: the way to unlock on this device: a switch, fingerprint or PIN */}
        <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-2)', fontSize: 'var(--fs-sm)', color: canFp || info.fp ? 'var(--text)' : 'var(--text3)', marginBottom: 'var(--sp-2)', cursor: canFp || info.fp ? 'pointer' : 'default' }}>
          <input type="checkbox" checked={switching ? switching === 'fp' : info.fp} disabled={busy || (!canFp && !info.fp)}
            onChange={e => { setMsg(''); setPin(''); setPin2(''); setSwitching(e.target.checked === info.fp ? null : e.target.checked ? 'fp' : 'pin') }} />
          👆 Unlock with biometrics or the screen lock on this device {info.fp ? '(the PIN is off)' : canFp ? '' : '— not available here'}</label>
        {switching === 'fp' && <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap', alignItems: 'center', marginBottom: 'var(--sp-2)' }}>
          {pinIn(pin, setPin, 'Current PIN')}<button style={btn} disabled={busy || pin.length < 6} onClick={toFingerprint}>Use biometrics / screen lock</button>
          <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)' }}>The PIN will be deleted from this device</span></div>}
        {switching === 'pin' && <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap', alignItems: 'center', marginBottom: 'var(--sp-2)' }}>
          {pinIn(pin, setPin, 'New PIN')}{pinIn(pin2, setPin2, 'New PIN again')}<button style={btn} disabled={busy || pin.length < 6} onClick={toPin}>👆 Confirm and use the PIN</button></div>}
        {!confirmErase ? <button style={{ ...btn, color: 'var(--danger)' }} onClick={() => setConfirmErase(true)}>Erase the copy</button>
          : <button style={{ ...btn, background: 'var(--danger)', color: '#fff' }} onClick={() => { setConfirmErase(false); run(() => copy.erase(), 'Offline copy erased') }}>Erase it for good</button>}
      </>}
      {msg && <div role="status" style={{ marginTop: 'var(--sp-2)', fontSize: 'var(--fs-xs)', color: msg.startsWith('⚠') ? 'var(--warn)' : 'var(--ok)' }}>{msg}</div>}
    </div>
  )
}

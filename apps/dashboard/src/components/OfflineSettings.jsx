// Settings › Offline copy (v1.74.0): set the copy up on this phone with a PIN, add the fingerprint, erase it.
// The copy itself is filled by offline/install.js as the dashboard is used online (no extra download).
import { useEffect, useState } from 'react'
import { copy } from '../offline/install.js'
import { fingerprintAvailable, registerFingerprint } from '../offline/fingerprint.js'
import { idbStorage } from '../offline/idb.js'

export function OfflineSettings({ S }) {
  const [info, setInfo] = useState(null), [pin, setPin] = useState(''), [pin2, setPin2] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  const [canFp, setCanFp] = useState(false), [confirmErase, setConfirmErase] = useState(false)
  async function refresh() {
    const m = await idbStorage.getMeta(), entries = m ? await idbStorage.entries() : []
    setInfo({ on: !!m, fp: !!m?.prf, count: entries.length, newest: entries.reduce((a, [, e]) => Math.max(a, e.at), 0) || null })
  }
  useEffect(() => { refresh(); fingerprintAvailable().then(setCanFp) }, [])
  const run = async (fn, ok) => { setBusy(true); setMsg(''); try { await fn(); setMsg(ok); setPin(''); setPin2('') } catch (e) { setMsg(e?.name === 'NotAllowedError' ? 'Cancelled' : `⚠ ${e?.message || e}`) } setBusy(false); refresh() }
  const setup = () => run(async () => { if (pin !== pin2) throw new Error('The two PINs differ'); await copy.setup(pin) }, 'Offline copy on: it fills as you use the dashboard')
  const addFp = () => run(async () => {
    const m = await idbStorage.getMeta(); if (!m) throw new Error('Set the copy up first')
    const r = await copy.unlockPin(pin); if (!r.ok) throw new Error(r.erased ? 'Copy erased (5 wrong PINs)' : `Wrong PIN (${r.left} left)`)
    const f = await registerFingerprint(); await copy.addFingerprint(pin, f.prfOutput, f.credentialId, f.prfSalt)
  }, 'Fingerprint added')
  const btn = { padding: '6px 12px', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--border)', background: 'var(--bg3)', color: 'var(--text)', cursor: 'pointer', fontSize: 'var(--fs-sm)' }
  const pinIn = (v, set, label) => <input type="password" inputMode="numeric" autoComplete="new-password" value={v} placeholder={label} aria-label={label}
    onChange={e => set(e.target.value.replace(/\D/g, '').slice(0, 12))} style={{ ...S, minWidth: 0, width: 130, textAlign: 'center', letterSpacing: '0.2em' }} />
  if (!info) return null
  return (
    <div style={{ padding: 'var(--sp-3) 0', borderBottom: '0.5px solid var(--border)' }}>
      <div style={{ fontSize: 'var(--fs-base)', color: 'var(--text2)' }}>Offline copy on this device</div>
      <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', margin: '2px 0 var(--sp-3)' }}>
        Energy, finances and system health as last seen, readable when the Pi cannot be reached (no VPN). Encrypted on this device;
        unlocked by the fingerprint or the PIN. Kept 7 days; erased after 5 wrong PINs. Read-only: entries made offline are not saved yet.</div>
      {!info.on ? <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap', alignItems: 'center' }}>
        {pinIn(pin, setPin, 'PIN (6–12 digits)')}{pinIn(pin2, setPin2, 'PIN again')}
        <button style={btn} disabled={busy || pin.length < 6} onClick={setup}>Turn on</button>
      </div> : <>
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text2)', marginBottom: 'var(--sp-2)' }}>
          On · {info.count} response{info.count === 1 ? '' : 's'} kept{info.newest ? `, newest ${new Date(info.newest).toLocaleString('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}` : ''} · fingerprint {info.fp ? 'on' : 'off'}</div>
        <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap', alignItems: 'center' }}>
          {!info.fp && canFp && <>{pinIn(pin, setPin, 'PIN')}<button style={btn} disabled={busy || pin.length < 6} onClick={addFp}>👆 Add the fingerprint</button></>}
          {!info.fp && !canFp && <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>No fingerprint reader usable here: PIN only</span>}
          {info.fp && <button style={btn} disabled={busy} onClick={() => run(() => copy.removeFingerprint(), 'Fingerprint removed')}>Remove the fingerprint</button>}
          {!confirmErase ? <button style={{ ...btn, color: 'var(--danger)' }} onClick={() => setConfirmErase(true)}>Erase the copy</button>
            : <button style={{ ...btn, background: 'var(--danger)', color: '#fff' }} onClick={() => { setConfirmErase(false); run(() => copy.erase(), 'Offline copy erased') }}>Erase it for good</button>}
        </div>
      </>}
      {msg && <div role="status" style={{ marginTop: 'var(--sp-2)', fontSize: 'var(--fs-xs)', color: msg.startsWith('⚠') ? 'var(--warn)' : 'var(--ok)' }}>{msg}</div>}
    </div>
  )
}

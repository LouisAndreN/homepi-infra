import { tr } from '../i18n/tr.js'   // v1.80.0: translated texts
import { useEffect, useState } from 'react'
import { API_BASE } from '../config.js'

// Home location for the weather (v1.7.0). The address is matched on the Pi against the national list of
// neighbourhoods (local resolver, like the local DNS): it is not sent anywhere and not stored. Only the
// neighbourhood chosen here, and its point rounded to about 1 km, are saved; the weather collector then
// picks the nearest AMeDAS stations from it. Saved on the Pi at once (not part of "Apply changes").
const input = { flex: 1, minWidth: 200, padding: 'var(--sp-2) var(--sp-3)', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--border)',
  background: 'var(--bg2)', color: 'var(--text)', fontSize: 'var(--fs-base)', outline: 'none' }
const btn = (primary, disabled) => ({ padding: 'var(--sp-2) var(--sp-3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-sm)', fontWeight: 700,
  cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1, border: primary ? 'none' : '0.5px solid var(--border)',
  background: primary ? 'var(--accent-vivid)' : 'var(--bg2)', color: primary ? '#fff' : 'var(--text2)' })
const stationsText = st => st?.length ? st.map(s => `${s.name}${s.name_en ? ` (${s.name_en})` : ''} ${s.km} km`).join(' · ') : null

async function call(method, path, body) {
  const r = await fetch(`${API_BASE}/api/admin/location${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(typeof data.detail === 'string' ? data.detail : Array.isArray(data.detail) ? data.detail.map(d => d.msg).join('; ') : `API ${r.status}`)
  return data
}

export function HomeLocation() {
  const [view, setView] = useState(null)
  const [address, setAddress] = useState('')
  const [cands, setCands] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  useEffect(() => { call('GET', '').then(setView).catch(e => setErr(e.message)) }, [])

  async function find(e) {
    e?.preventDefault()
    setErr(null); setCands(null); setBusy(true)
    try { setCands((await call('POST', '/resolve', { address })).candidates) } catch (e2) { setErr(e2.message) } finally { setBusy(false) }
  }
  async function choose(c) {
    setErr(null); setBusy(true)
    try { setView(await call('PUT', '', { id: c.id })); setCands(null); setAddress('') } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  async function chooseArea(code) {
    setErr(null); setBusy(true)
    try { setView(await call('PUT', '/forecast-area', { code })) } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  async function reset() {
    setErr(null); setBusy(true)
    try { setView(await call('DELETE', '')) } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  const home = view?.home

  return (
    <div>
      <div className="hp-card" style={{ padding: 'var(--sp-3)', marginBottom: 'var(--sp-3)' }}>
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginBottom: 4 }}>{tr('Current')}</div>
        {home ? <>
          <div style={{ fontSize: 'var(--fs-base)', fontWeight: 700 }}>{home.label}</div>
          <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 2, fontFamily: 'var(--mono)' }}>
            {home.lat.toFixed(2)}, {home.lon.toFixed(2)} · {home.level === 'city' ? 'city centre' : 'neighbourhood'} · set {new Date(home.set_at).toLocaleDateString()}
          </div>
          {stationsText(view.stations) && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text2)', marginTop: 4 }}>Nearest AMeDAS stations: {stationsText(view.stations)}</div>}
          {!home.city_code && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--warn)', marginTop: 4 }}>{tr('⚠ Saved before v1.8.0: pick it again below to get the forecast (it needs the municipality).')}</div>}
          {home.city_code && (view.forecast_areas?.length > 1
            ? <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text2)', marginTop: 4, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                {tr('Forecast area (this municipality is split by JMA):')}
                <select value={view.forecast_area?.code || ''} disabled={busy} onChange={e => chooseArea(e.target.value)}
                  style={{ padding: '2px 6px', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text)' }}>
                  {view.forecast_areas.map(o => <option key={o.code} value={o.code}>{o.name}{o.name_en ? ` (${o.name_en})` : ''}</option>)}
                </select>
              </div>
            : <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text2)', marginTop: 4 }}>
                Forecast area: {view.forecast_area ? `${view.forecast_area.name}${view.forecast_area.name_en ? ` (${view.forecast_area.name_en})` : ''}` : 'known after the first forecast download (within 15 min)'}
              </div>)}
          <button style={{ ...btn(false, busy), marginTop: 'var(--sp-2)', fontSize: 'var(--fs-xs)' }} disabled={busy} onClick={reset}>{tr('Use the operator default instead')}</button>
        </> : <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text2)' }}>{view ? tr('Operator default (set at install, not shown here)') : 'Loading…'}</div>}
      </div>

      <form onSubmit={find} style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
        <input style={input} value={address} maxLength={120} placeholder="例: 東京都千代田区丸の内1-9-1" aria-label={tr('Home address')}
          onChange={e => setAddress(e.target.value)} autoComplete="off" spellCheck={false} />
        <button type="submit" style={btn(true, busy || address.trim().length < 2)} disabled={busy || address.trim().length < 2}>{busy ? 'Searching…' : 'Find'}</button>
      </form>
      <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', marginTop: 'var(--sp-1)', lineHeight: 1.5 }}>
        {tr('Resolved on the Pi from a local copy of the national list of neighbourhoods (Geolonia, CC BY 4.0): the address is not sent anywhere and not stored. Only the neighbourhood you pick is kept, rounded to about 1 km; that is enough, weather stations are about 17 km apart.')}
      </div>
      {view && !view.index_installed && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--warn)', marginTop: 'var(--sp-2)' }}>{tr('⚠ The address index is not installed on the Pi yet (next release apply).')}</div>}
      {err && <div role="alert" style={{ fontSize: 'var(--fs-xs)', color: 'var(--danger)', marginTop: 'var(--sp-2)' }}>⚠ {err}</div>}

      {cands && (
        <div style={{ marginTop: 'var(--sp-3)', display: 'flex', flexDirection: 'column', gap: 'var(--sp-1)' }}>
          {!cands.length && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text2)' }}>{tr('No match. Start with the prefecture or the city (市区町村), e.g. 千代田区丸の内.')}</div>}
          {cands.map(c => (
            <button key={c.id} onClick={() => choose(c)} disabled={busy} className="hp-card hp-card--interactive hp-focus-visible"
              style={{ textAlign: 'left', padding: 'var(--sp-2) var(--sp-3)', cursor: 'pointer', border: '0.5px solid var(--border)', background: 'var(--bg2)', color: 'var(--text)' }}>
              <div style={{ fontSize: 'var(--fs-base)', fontWeight: 600 }}>{c.label}{c.level === 'city' ? ' (city centre)' : ''}</div>
              <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', marginTop: 2 }}>
                {c.lat.toFixed(2)}, {c.lon.toFixed(2)}{stationsText(c.stations) ? ` · stations: ${stationsText(c.stations)}` : ''}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

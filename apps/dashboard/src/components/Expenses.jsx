// Expenses from the PayPay and SMBC files (v1.103.0): a folder (or files) is chosen, every CSV in it is recognised and
// imported, what is already there is left alone. Then the month's total, the shops, each purchase. The files are read
// in this browser; the Pi gets date, shop, amount and the account's last balance, no name nor card number.
import { useRef, useState } from 'react'
import { Modal } from './Modal.jsx'
import { importFiles } from '../hooks/useExpenses.js'
import { canWatch, useExpenseFolder, chooseFolder, allowFolder, forgetFolder } from '../hooks/expenseFolder.js'
import { byMonth } from '../energy/spending.js'
import { MASK, moneyMasked } from '../money.js'
import { tr, locale, monthYear } from '../i18n/tr.js'

const TYPE = { paypay: 'PayPay', smbc_card: 'SMBC card', smbc_bank: 'SMBC account' }
export const yen = v => moneyMasked() ? MASK : `${v < 0 ? '−' : ''}¥${Math.abs(Math.round(v)).toLocaleString(locale())}`
const canFolder = typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input')
const btn = { padding: '9px 14px', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-sm)', fontWeight: 700, cursor: 'pointer', border: '0.5px solid var(--border)', background: 'var(--bg3)', color: 'var(--text)' }

// One line per file, for an import by hand and for the watched folder
function Lines({ lines }) {
  const cut = { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text2)' }
  return lines.map((r, i) => (
    <div key={i} style={{ display: 'flex', gap: 'var(--sp-2)', padding: '3px 0' }}>
      <span style={cut} title={r.name}>{r.name}</span>
      <span style={{ textAlign: 'right', color: r.error || r.unread || r.kept || r.tooLarge ? 'var(--warn)' : r.type ? 'var(--ok)' : 'var(--text3)' }}>
        {r.error ? `⚠ ${r.error}` : r.tooLarge ? `⚠ ${tr('too large')}` : !r.type ? tr('not a PayPay or SMBC file, ignored') : `${tr(TYPE[r.type])}: ${tr('{n} new of {t}', { n: r.added, t: r.read })}${r.unread ? ` · ⚠ ${tr('{n} lines not understood', { n: r.unread })}` : ''}${r.deleted ? ` · ${tr('file deleted')}` : ''}${r.kept ? ` · ⚠ ${tr('file not deleted')}` : ''}`}</span>
    </div>))
}

// The folder watched on this computer (v1.104.0, hooks/expenseFolder.js)
function WatchedFolder() {
  const w = useExpenseFolder(), [remove, setRemove] = useState(true), [err, setErr] = useState(null)
  const act = f => async () => { setErr(null); try { await f() } catch (e) { setErr(e.message) } }
  const link = { background: 'none', border: 'none', color: 'var(--text3)', cursor: 'pointer', textDecoration: 'underline', fontSize: 'inherit' }
  return (
    <div style={{ marginBottom: 'var(--sp-3)', padding: 'var(--sp-3)', background: 'var(--bg3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-xs)' }}>
      {!w.name ? <>
        <button onClick={act(() => chooseFolder(remove))} className="hp-focus-visible" style={{ ...btn, background: 'var(--accent-vivid)', color: '#fff', border: 'none' }}>📁 {tr('Watch a folder')}</button>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 'var(--sp-2)', fontSize: 'var(--fs-sm)', cursor: 'pointer' }}>
          <input type="checkbox" checked={remove} onChange={e => setRemove(e.target.checked)} />{tr('Delete each file once the Pi has all of it')}</label>
        <div style={{ color: 'var(--text3)', marginTop: 4 }}>{tr('New PayPay and SMBC files are imported while HomePi is open here. Deleted for good, not sent to the recycle bin; any other file is left alone.')}</div>
      </> : <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-2)', flexWrap: 'wrap', fontSize: 'var(--fs-sm)' }}>
          <span style={{ flex: 1, minWidth: 140 }}>📁 <b>{w.name}</b> · <span style={{ color: w.access === 'granted' && !w.error ? 'var(--ok)' : 'var(--warn)' }}>{w.error ? `⚠ ${tr(w.error)}` : w.access === 'granted' ? tr('watched') : tr('permission needed')}</span></span>
          {w.access !== 'granted' && <button onClick={act(allowFolder)} className="hp-focus-visible" style={{ ...btn, background: 'var(--accent-vivid)', color: '#fff', border: 'none' }}>{tr('Allow')}</button>}
          <button onClick={act(forgetFolder)} className="hp-focus-visible" style={{ ...link, fontSize: 'var(--fs-xs)' }}>{tr('Stop')}</button>
        </div>
        <div style={{ color: 'var(--text3)', marginTop: 4 }}>{w.remove ? tr('Files are deleted once the Pi has all of them.') : tr('Files are kept.')}</div>
        {w.last && <div role="status" style={{ marginTop: 'var(--sp-2)' }}><div style={{ color: 'var(--text3)' }}>{new Date(w.last.at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hour12: false })}</div><Lines lines={w.last.lines} /></div>}
      </>}
      {err && <div role="alert" style={{ marginTop: 'var(--sp-2)', color: 'var(--danger)' }}>⚠ {err}</div>}
    </div>
  )
}

export function Expenses({ data, onClose }) {
  const [busy, setBusy] = useState(false), [result, setResult] = useState(null), [at, setAt] = useState(0), [sure, setSure] = useState(false), [err, setErr] = useState(null)
  const folder = useRef(null), some = useRef(null), months = byMonth(data.items), m = months[Math.min(at, months.length - 1)]
  const pick = async e => {
    const files = [...e.target.files]; e.target.value = ''   // the same folder can be chosen again
    if (!files.length) return
    setBusy(true); setErr(null); setResult(null)
    try { setResult(await importFiles(files)); setAt(0) } catch (x) { setErr(x.message) }
    await data.reload(); setBusy(false)
  }
  const wipe = async () => { setErr(null); try { await data.clear(); setResult(null) } catch (x) { setErr(x.message) } setSure(false) }
  const day = d => new Date(`${d}T00:00:00`).toLocaleDateString(locale(), { month: 'short', day: 'numeric' })
  const row = { display: 'flex', alignItems: 'baseline', gap: 'var(--sp-2)', padding: '5px 0', borderTop: '0.5px solid var(--border)', fontSize: 'var(--fs-sm)' }
  const cut = { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
  const num = { fontFamily: 'var(--mono)', fontWeight: 700, whiteSpace: 'nowrap' }
  const max = m ? Math.max(1, m.shops[0].total) : 1
  return (
    <Modal onClose={busy ? undefined : onClose}>
      <div role="dialog" aria-label={tr('Expenses')} style={{ width: 'min(560px, calc(100vw - 2 * var(--sp-4)))', maxHeight: '86vh', overflow: 'auto', background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 'var(--r-lg, 14px)', padding: 'var(--sp-4)' }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 'var(--sp-3)' }}>
          <b style={{ flex: 1, fontSize: 'var(--fs-md)' }}>{tr('Expenses')}</b>
          <button onClick={onClose} disabled={busy} aria-label={tr('Close')} className="hp-focus-visible" style={{ ...btn, padding: '4px 11px', background: 'transparent' }}>×</button>
        </div>
        {canWatch && <WatchedFolder />}
        <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
          {canFolder && <button onClick={() => folder.current.click()} disabled={busy} className="hp-focus-visible" style={canWatch ? btn : { ...btn, background: 'var(--accent-vivid)', color: '#fff', border: 'none' }}>{tr(canWatch ? 'Import a folder once' : 'Import a folder')}</button>}
          <button onClick={() => some.current.click()} disabled={busy} className="hp-focus-visible" style={btn}>{tr('Choose files')}</button>
          {canFolder && <input ref={folder} type="file" webkitdirectory="" multiple onChange={pick} style={{ display: 'none' }} data-testid="folder" />}
          <input ref={some} type="file" accept=".csv,text/csv" multiple onChange={pick} style={{ display: 'none' }} data-testid="files" />
        </div>
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 'var(--sp-2)' }}>{tr('PayPay history, SMBC card and SMBC account, in CSV. The files stay on this device: only date, shop, amount and balance go to the Pi.')}</div>
        {busy && <div role="status" style={{ marginTop: 'var(--sp-3)', fontSize: 'var(--fs-sm)' }}>{tr('Importing…')}</div>}
        {err && <div role="alert" style={{ marginTop: 'var(--sp-3)', fontSize: 'var(--fs-sm)', color: 'var(--danger)' }}>⚠ {err}</div>}
        {result && <div role="status" style={{ marginTop: 'var(--sp-3)', padding: 'var(--sp-2) var(--sp-3)', background: 'var(--bg3)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-xs)' }}>
          {!result.length && tr('No CSV file there.')}
          <Lines lines={result} />
        </div>}
        {m && <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'var(--sp-3)', marginTop: 'var(--sp-4)' }}>
            <button onClick={() => setAt(a => a + 1)} disabled={at >= months.length - 1} aria-label={tr('Month before')} className="hp-focus-visible" style={{ ...btn, opacity: at >= months.length - 1 ? 0.3 : 1 }}>‹</button>
            <div style={{ textAlign: 'center', minWidth: 170 }}>
              <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)' }}>{monthYear(new Date(+m.month.slice(0, 4), +m.month.slice(5) - 1, 1))}</div>
              <div style={{ ...num, fontSize: 'var(--fs-xl)' }}>{yen(m.total)}</div>
            </div>
            <button onClick={() => setAt(a => Math.max(0, a - 1))} disabled={at === 0} aria-label={tr('Month after')} className="hp-focus-visible" style={{ ...btn, opacity: at === 0 ? 0.3 : 1 }}>›</button>
          </div>
          <div style={{ marginTop: 'var(--sp-3)' }}>
            {m.shops.slice(0, 5).map(s => (
              <div key={s.shop} style={{ padding: '4px 0' }}>
                <div style={{ display: 'flex', gap: 'var(--sp-2)', fontSize: 'var(--fs-sm)' }}><span style={cut}>{s.shop}{s.n > 1 && <span style={{ color: 'var(--text3)' }}> ×{s.n}</span>}</span><span style={num}>{yen(s.total)}</span></div>
                <div aria-hidden="true" style={{ height: 4, borderRadius: 2, background: 'var(--accent-vivid)', opacity: 0.6, width: `${Math.max(1, s.total / max * 100)}%`, marginTop: 3 }} />
              </div>))}
          </div>
          <details style={{ marginTop: 'var(--sp-3)' }}>
            <summary style={{ cursor: 'pointer', fontSize: 'var(--fs-sm)', color: 'var(--text2)', padding: '6px 0' }}>{tr('All {n} purchases', { n: m.items.length })}</summary>
            {m.items.map(x => <div key={x.id} style={row}>
              <span style={{ color: 'var(--text3)', fontSize: 'var(--fs-xs)', whiteSpace: 'nowrap', minWidth: 52 }}>{day(x.date)}</span>
              <span style={cut} title={x.shop}>{x.shop}{x.pending && <span style={{ color: 'var(--text3)' }}> · {tr('not final')}</span>}</span>
              <span style={{ color: 'var(--text3)', fontSize: 'var(--fs-2xs)', whiteSpace: 'nowrap' }}>{tr(TYPE[x.source])}</span>
              <span style={{ ...num, color: x.amount < 0 ? 'var(--ok)' : undefined }}>{yen(x.amount)}</span></div>)}
          </details>
          <div style={{ marginTop: 'var(--sp-4)', textAlign: 'right', fontSize: 'var(--fs-xs)' }}>
            {sure ? <>{tr('Delete every imported expense?')} <button onClick={wipe} className="hp-focus-visible" style={{ ...btn, padding: '5px 10px', color: 'var(--danger)' }}>{tr('Delete')}</button> <button onClick={() => setSure(false)} className="hp-focus-visible" style={{ ...btn, padding: '5px 10px' }}>{tr('Cancel')}</button></>
              : <button onClick={() => setSure(true)} className="hp-focus-visible" style={{ background: 'none', border: 'none', color: 'var(--text3)', cursor: 'pointer', textDecoration: 'underline', fontSize: 'inherit' }}>{tr('Delete all')}</button>}
          </div>
        </>}
      </div>
    </Modal>
  )
}

import { locale } from '../i18n/tr.js'
import { useState, useEffect } from 'react'
import { useStore, useTr } from '../store/index.jsx'
import { duePayments, withAmount } from '../energy/income.js'
import { dueBills, withBill } from '../energy/bills.js'
import { waterPeriodOf } from '../energy/tariff.js'

// The pay days that have come without an amount (v1.60.0, energy/income.js): one at a time, the newest first,
// under the top bar on every tab, with a field for the amount received. "Later" hides that one until the page
// is reloaded; the contract editor still shows it as missing. Nothing appears before the Pi's copy of the
// income is read (it is never cached in the browser).
// v1.69.0: then the bills to enter (energy/bills.js: gas every month, and every category paid on paper), one at a
// time the same way, saved in the active contract on the Pi.
export function PayPrompt() {
  const tr = useTr()   // v1.79.0
  const { income, setIncome, activeContract, updateContract, contractSync } = useStore()
  const [later, setLater] = useState(() => { try { return JSON.parse(sessionStorage.getItem('homepi_pay_later') || '[]') } catch { return [] } })
  const [value, setValue] = useState('')
  // re-checked every minute: a pay day that comes while the page is open shows without a reload
  const [, setTick] = useState(0)
  useEffect(() => { const t = setInterval(() => setTick(n => n + 1), 60000); return () => clearInterval(t) }, [])
  useEffect(() => { try { sessionStorage.setItem('homepi_pay_later', JSON.stringify(later)) } catch {} }, [later])
  const pays = income ? duePayments(income, Date.now()).filter(p => !later.includes(p.key)) : []
  // bills only once the contract is the Pi's (an example contract would ask for bills that are not the user's)
  const bills = contractSync?.state === 'pi' ? dueBills(activeContract, Date.now(), 12, { waterPeriodOf })
    .map(b => ({ ...b, bill: true, key: `bill:${b.cat}:${b.id || ''}:${b.key}`, billKey: b.key })).filter(b => !later.includes(b.key)) : []
  const due = [...pays, ...bills]
  const p = due[0]
  if (!p) return null
  const amount = parseFloat(String(value).replace(/[,¥\s]/g, ''))
  const save = () => { if (!(amount > 0)) return
    if (p.bill) updateContract(withBill(activeContract, { cat: p.cat, id: p.id, key: p.billKey }, amount)); else setIncome(withAmount(income, p, amount))
    setValue('') }
  const when = p.bill ? null : new Date(p.date).toLocaleDateString(locale(), { weekday: 'short', month: 'short', day: 'numeric' })
  return (
    <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-2)', flexWrap: 'wrap', padding: 'var(--sp-1) var(--sp-4)',
      background: 'var(--bg2)', borderBottom: '0.5px solid var(--border)', fontSize: 'var(--fs-sm)' }}>
      <span aria-hidden="true">{p.bill ? '🧾' : '💴'}</span>
      {p.bill ? <span><b>{p.label}</b> {tr('bill: amount?')}</span>
        : <span><b>{p.label}</b> <span style={{ color: 'var(--text3)' }}>{tr('paid {when}', { when })}</span>: {tr('amount received?')}</span>}
      <input inputMode="numeric" value={value} onChange={e => setValue(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') save() }}
        placeholder="¥" aria-label={p.bill ? tr('Bill amount for {label}', { label: p.label }) : tr('Amount received for {label}', { label: p.label })}
        style={{ width: 120, padding: '3px 8px', borderRadius: 'var(--r-sm)', border: '0.5px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--mono)' }} />
      <button onClick={save} disabled={!(amount > 0)} className="hp-focus-visible"
        style={{ padding: '3px 10px', borderRadius: 'var(--r-sm)', border: 'none', background: amount > 0 ? 'var(--accent)' : 'var(--bg3)', color: amount > 0 ? '#fff' : 'var(--text3)', fontWeight: 600, cursor: amount > 0 ? 'pointer' : 'default' }}>{tr('Save')}</button>
      <button onClick={() => setLater(l => [...l, p.key])} className="hp-focus-visible"
        style={{ padding: '3px 8px', border: 'none', background: 'none', color: 'var(--text3)', cursor: 'pointer' }}>{tr('Later')}</button>
      {due.length > 1 && <span style={{ color: 'var(--warn)', fontSize: 'var(--fs-xs)' }}>{tr('{n} more missing', { n: due.length - 1 })}</span>}
    </div>
  )
}

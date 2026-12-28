import { useCallback, useEffect, useState } from 'react'
import { decode, readStatement } from '../energy/statements.js'

// The imported expenses, kept on the Pi only (v1.103.0, apps/api/expenses.py): never in this browser, nor in the
// offline copy. enabled false (presentation mode): nothing is read.
const URL_ = '/api/admin/expenses', PART = 1000, MAX_BYTES = 10e6
export const CHANGED = 'homepi-expenses'   // window event: the watched folder added something (expenseFolder.js)

export function useExpenses(enabled = true) {
  const [data, setData] = useState({ items: [], balance: null })
  const reload = useCallback(() => fetch(URL_).then(r => r.ok ? r.json() : null).then(d => { if (d?.items) setData(d) }).catch(() => {}), [])
  useEffect(() => { if (!enabled) return; reload(); window.addEventListener(CHANGED, reload); return () => window.removeEventListener(CHANGED, reload) }, [enabled, reload])
  const clear = useCallback(async () => { const r = await fetch(URL_, { method: 'DELETE' }); if (!r.ok) throw new Error(`HTTP ${r.status}`); setData({ items: [], balance: null }) }, [])
  return { ...(enabled ? data : { items: [], balance: null }), reload, clear }
}

// Every id the Pi has: read back before a file is deleted
export async function storedIds() {
  const r = await fetch(URL_, { cache: 'no-store' }); if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return new Set((await r.json()).items.map(x => x.id))
}

// files: a FileList (files, or everything in a folder). -> one line per CSV: { name, type (null: not recognised), read,
// added, unread, error, file, items }. Final card statements first, so that a purchase not final yet does not count as new.
export async function importFiles(files, nameOf = f => f.webkitRelativePath?.split('/').slice(1).join('/') || f.name) {
  const csv = [...files].filter(f => /\.csv$/i.test(f.name)), out = [], read = []
  for (const f of csv) {
    const name = nameOf(f)
    if (f.size > MAX_BYTES) { out.push({ name, file: f, type: null, tooLarge: true }); continue }
    try { const s = readStatement(decode(await f.arrayBuffer())); if (s) read.push({ name, s, f }); else out.push({ name, file: f, type: null }) }
    catch (e) { out.push({ name, file: f, error: e.message }) }
  }
  read.sort((a, b) => !!a.s.items[0]?.pending - !!b.s.items[0]?.pending)
  for (const { name, s, f } of read) {
    const line = { name, type: s.type, read: s.items.length, added: 0, unread: s.unread, file: f, items: s.items }
    try {
      for (let i = 0; i === 0 || i < s.items.length; i += PART) {
        const r = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: s.items.slice(i, i + PART), balance: s.balance }) })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        line.added += (await r.json()).added
      }
    } catch (e) { line.error = e.message }
    out.push(line)
  }
  return out
}

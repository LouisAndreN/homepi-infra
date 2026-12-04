// IndexedDB storage of the offline copy (v1.74.0): 'meta' (the keys, wrapped) and 'entries' (the sealed responses).
// The interface offline/copy.js expects; nothing stored here is readable without unlocking.
const DB = 'homepi-offline'
let dbp = null
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => { r.result.createObjectStore('meta'); r.result.createObjectStore('entries') }
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error)
  })
  return dbp
}
async function run(store, mode, fn) {
  const d = await db()
  return new Promise((res, rej) => {
    const tx = d.transaction(store, mode), s = tx.objectStore(store), out = fn(s)
    tx.oncomplete = () => res(out?.result); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error)
  })
}
export const idbStorage = {
  getMeta: () => run('meta', 'readonly', s => s.get('meta')).then(v => v ?? null),
  setMeta: m => run('meta', 'readwrite', s => m ? s.put(m, 'meta') : s.delete('meta')),
  getEntry: k => run('entries', 'readonly', s => s.get(k)),
  putEntry: (k, e) => run('entries', 'readwrite', s => s.put(e, k)),
  deleteEntry: k => run('entries', 'readwrite', s => s.delete(k)),
  clear: () => run('entries', 'readwrite', s => s.clear()),
  async entries() {
    const d = await db()
    return new Promise((res, rej) => {
      const out = [], tx = d.transaction('entries', 'readonly'), c = tx.objectStore('entries').openCursor()
      c.onsuccess = () => { const cur = c.result; if (cur) { out.push([cur.key, cur.value]); cur.continue() } }
      tx.oncomplete = () => res(out); tx.onerror = () => rej(tx.error)
    })
  },
}

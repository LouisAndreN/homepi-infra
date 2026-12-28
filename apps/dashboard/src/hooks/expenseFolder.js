import { useSyncExternalStore } from 'react'
import { scanFolder } from '../energy/watchFolder.js'
import { importFiles, storedIds, CHANGED } from './useExpenses.js'
import { isDemo } from '../demo/mode.js'

// The expenses folder of this computer (v1.104.0), watched while HomePi is open in a tab. The folder's handle is kept
// in this browser (IndexedDB); the browser itself asks for the permission, once per visit or for good.
// Computers only: not the public demo (nothing is stored there, and it must never delete a visitor's file), not Android.
export const canWatch = typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function' && !isDemo() && !/Android/i.test(navigator.userAgent)
const EVERY = 10000, MODE = remove => ({ mode: remove ? 'readwrite' : 'read' })

let state = { name: null, remove: true, access: 'none', busy: false, last: null, error: null }, handle = null, timer = null
let memory = { met: new Set(), done: new Set() }
const subs = new Set(), set = p => { state = { ...state, ...p }; subs.forEach(f => f()) }
export const useExpenseFolder = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, () => state)

const store = (mode, fn) => new Promise((res, rej) => {
  const r = indexedDB.open('homepi-expenses', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('folder'); r.onerror = () => rej(r.error)
  r.onsuccess = () => { const tx = r.result.transaction('folder', mode), out = fn(tx.objectStore('folder')); tx.oncomplete = () => { r.result.close(); res(out.result) }; tx.onerror = () => rej(tx.error) }
})
const save = () => store('readwrite', s => s.put({ handle, remove: state.remove }, 'folder'))

export async function scanNow() {
  if (!handle || state.busy) return
  const access = await handle.queryPermission(MODE(state.remove)); if (access !== state.access) set({ access })
  if (access !== 'granted') return
  // one tab at a time
  await navigator.locks.request('homepi-expenses', { ifAvailable: true }, async lock => {
    if (!lock) return
    set({ busy: true })
    try {
      const lines = await scanFolder(handle, { remove: state.remove, memory, importFiles, stored: storedIds })
      if (lines.length) { set({ last: { at: Date.now(), lines } }); window.dispatchEvent(new Event(CHANGED)) }
      set({ error: null })
    } catch (e) { set({ error: e.name === 'NotFoundError' ? 'folder not found' : e.message }) }
    set({ busy: false })
  })
}
export async function startWatching() {
  if (!canWatch || timer) return
  timer = setInterval(() => scanNow().catch(() => {}), EVERY)
  try { const s = await store('readonly', o => o.get('folder')); if (s?.handle) { handle = s.handle; set({ name: handle.name, remove: s.remove }); await scanNow() } } catch { /* no folder kept */ }
}
export function stopWatching() { clearInterval(timer); timer = null }

export async function chooseFolder(remove) {
  let h; try { h = await window.showDirectoryPicker({ id: 'homepi-expenses', ...MODE(remove) }) } catch (e) { if (e.name === 'AbortError') return; throw e }
  handle = h; memory = { met: new Set(), done: new Set() }; set({ name: h.name, remove, last: null, error: null, access: 'granted' }); await save(); await scanNow()
}
export async function allowFolder() { set({ access: await handle.requestPermission(MODE(state.remove)) }); await scanNow() }
export async function forgetFolder() { handle = null; set({ name: null, access: 'none', last: null, error: null }); await store('readwrite', s => s.delete('folder')) }

// The offline copy in the app (v1.74.0): window.fetch wrapped once at start-up (main.jsx), so every screen keeps
// its own requests unchanged.
//   Online: each copied read (offline/copy.js copied()) is answered by the Pi as usual, and a clone of the response
//   is sealed into the copy in the background.
//   Pi unreachable (no VPN, no network: a probe of the Pi's own address fails too): the copy answers, once
//   unlocked (fingerprint or PIN, asked by components/OfflineGate.jsx); the screens get an ordinary response.
//   A session expired online is not "offline": the probe reaches the Pi, the error goes through as before.
import { createCopy, copied, keyOf } from './copy.js'
import { idbStorage } from './idb.js'

export const copy = createCopy(idbStorage)
// what the gate shows: offline (served from the copy), servedAt (the newest copy served), needUnlock
let state = { offline: false, servedAt: null, needUnlock: false }
const listeners = new Set()
const set = patch => { state = { ...state, ...patch }; listeners.forEach(f => f(state)) }
export const offlineState = () => state
export const onOfflineState = f => { listeners.add(f); return () => listeners.delete(f) }

let waiters = [], dismissed = 0
// "Not now": the screens get their usual errors; not asked again for 10 minutes
const waitUnlock = () => new Promise((res, rej) => waiters.push({ res, rej }))
export function unlocked() { set({ needUnlock: false }); waiters.splice(0).forEach(w => w.res()) }
export function notNow() { dismissed = Date.now() + 600000; set({ needUnlock: false }); waiters.splice(0).forEach(w => w.rej(new Error('Offline copy locked'))) }

// Is the Pi reachable? Its page, without following the login redirect; remembered 15 s
let probe = { at: 0, up: true }
async function piReachable(orig) {
  if (Date.now() - probe.at < 15000) return probe.up
  let up = true
  try { await orig('/', { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' }) } catch { up = false }
  probe = { at: Date.now(), up }
  return up
}

export function installOfflineCopy() {
  if (typeof window === 'undefined' || window.__homepiOffline) return
  window.__homepiOffline = true
  const orig = window.fetch.bind(window)
  copy.purge().catch(() => {})
  window.fetch = async (input, init = {}) => {
    const req = input instanceof Request ? input : null
    const u = new URL(req ? req.url : String(input), location.href), method = (init.method || req?.method || 'GET').toUpperCase()
    if (u.origin !== location.origin || !copied(method, u.pathname)) return orig(input, init)
    const body = typeof init.body === 'string' ? init.body : ''
    try {
      const r = await orig(input, init)
      const type = r.headers.get('content-type') || ''
      if (r.ok && !r.redirected && !type.includes('text/html'))
        r.clone().arrayBuffer().then(async b => copy.put(await keyOf(method, u.href, body), new Uint8Array(b), type)).catch(() => {})
      if (state.offline) set({ offline: false, servedAt: null })
      probe = { at: Date.now(), up: true }
      return r
    } catch (err) {
      if (!(await copy.configured()) || await piReachable(orig)) throw err
      if (!copy.unlocked()) { if (Date.now() < dismissed) throw err; if (!state.needUnlock) set({ needUnlock: true }); await waitUnlock() }
      const e = await copy.get(await keyOf(method, u.href, body))
      if (!e) throw err
      set({ offline: true, servedAt: Math.max(state.servedAt || 0, e.at) })
      return new Response(e.bytes, { status: 200, headers: { 'Content-Type': e.type, 'X-HomePi-Copy': String(e.at) } })
    }
  }
}

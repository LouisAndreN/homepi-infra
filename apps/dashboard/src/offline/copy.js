// The offline copy (v1.74.0): what the dashboard read from the Pi, sealed on the phone, readable without the VPN.
//
// What is copied: the reads of the energy (InfluxDB), of the system's health (Prometheus) and of the contracts with
// the income (/api/admin/contracts), as the dashboard makes them: each response received online replaces the copy
// of the same request (at most once a minute per request), so the copy is as fresh as the last time the dashboard
// was open, without any extra download. Writes are never copied.
// The same request a few hours later carries other timestamps (a day's start, "now"): requests are matched with
// their absolute times masked, so offline the latest response of the same kind answers (the data as of the copy).
// Responses over 8 MB are not copied (the year's hourly weather is about 4 MB); entries older than 7 days are dropped; 5 wrong PINs in a row erase the copy.
//
// v1.75.0: one way to unlock per device, chosen on each device: the fingerprint OR the PIN. With the fingerprint
// on, the PIN's wrap of the private key is deleted from the device (a PIN kept in reserve could still be forced
// offline); turning it off asks for the fingerprint and a new PIN.
//
// storage: { getMeta(), setMeta(meta|null), getEntry(key), putEntry(key, entry), entries() -> [[key, entry]],
//            deleteEntry(key), clear() } (offline/idb.js in the browser, a Map in the tests).
import { newKeyPair, importPrivate, pinKey, prfKey, wrap, unwrap, seal, open, random, b64, unb64, sha256hex } from './crypto.js'

export const MAX_BYTES = 8 * 1024 * 1024, MAX_AGE = 7 * 864e5, MAX_FAILURES = 5, MIN_WRITE_GAP = 60000
const enc = new TextEncoder(), dec = new TextDecoder()

// Which requests are copied: method + path
export function copied(method, pathname) {
  method = (method || 'GET').toUpperCase()
  if (method === 'POST' && pathname === '/influx/api/v2/query') return true
  if (method === 'GET' && /^\/prom-api\/api\/v1\/(query|query_range)$/.test(pathname)) return true
  if (method === 'GET' && pathname === '/api/admin/contracts') return true
  return false
}
// The request with its absolute times masked: ISO times in the body, epoch start/end/time in the query string
const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?/g
export function maskedRequest(method, url, body) {
  const u = new URL(url, 'http://x')
  for (const p of ['start', 'end', 'time']) if (u.searchParams.has(p)) u.searchParams.set(p, 'T')
  return `${(method || 'GET').toUpperCase()} ${u.pathname}?${u.searchParams.toString()}\n${String(body || '').replace(ISO, 'T')}`
}
export const keyOf = (method, url, body) => sha256hex(maskedRequest(method, url, body))

export function createCopy(storage, { now = () => Date.now() } = {}) {
  let priv = null          // the private key, in memory once unlocked (never stored unwrapped)
  let pub = null           // the public key, cached
  const lastWrite = new Map()

  async function meta() { return storage.getMeta() }
  return {
    async configured() { return !!(await meta()) },
    unlocked: () => !!priv,
    lock() { priv = null },
    async hasFingerprint() { return !!(await meta())?.prf },
    async hasPin() { return !!(await meta())?.pin },

    // Set up with a PIN: a new key pair, its private key wrapped by the PIN; any earlier copy erased
    async setup(pin) {
      if (!/^\d{6,12}$/.test(String(pin))) throw new Error('The PIN is 6 to 12 digits')
      await storage.clear()
      const { publicJwk, privatePkcs8 } = await newKeyPair(), salt = random(16)
      const m = { v: 1, publicJwk, pin: { salt: b64(salt), w: await wrap(await pinKey(pin, salt), privatePkcs8) }, prf: null, failures: 0, createdAt: now() }
      await storage.setMeta(m); pub = publicJwk; priv = await importPrivate(privatePkcs8)
      return m
    },
    // Switch to the fingerprint: the PIN opens the private key once more, the fingerprint wraps it, and the PIN's wrap
    // is deleted (v1.75.0: the fingerprint alone from then on)
    async addFingerprint(pin, prfOutput, credentialId, prfSalt) {
      const m = await meta(); if (!m?.pin) throw new Error('Not set up with a PIN')
      const pkcs8 = await unwrap(await pinKey(pin, unb64(m.pin.salt)), m.pin.w)
      const salt = random(16)
      m.prf = { credentialId: b64(credentialId), prfSalt: b64(prfSalt), salt: b64(salt), w: await wrap(await prfKey(prfOutput, salt), pkcs8) }
      m.pin = null; m.failures = 0
      await storage.setMeta(m); return m
    },
    // Switch back to a PIN: the fingerprint opens the private key, a new PIN wraps it, the fingerprint's wrap deleted
    async switchToPin(prfOutput, pin) {
      if (!/^\d{6,12}$/.test(String(pin))) throw new Error('The PIN is 6 to 12 digits')
      const m = await meta(); if (!m?.prf) throw new Error('The fingerprint is not on')
      let pkcs8
      try { pkcs8 = await unwrap(await prfKey(prfOutput, unb64(m.prf.salt)), m.prf.w) } catch { throw new Error('Fingerprint not recognised') }
      const salt = random(16)
      m.pin = { salt: b64(salt), w: await wrap(await pinKey(pin, salt), pkcs8) }; m.prf = null; m.failures = 0
      await storage.setMeta(m); priv = await importPrivate(pkcs8); return m
    },
    async fingerprintParams() { const m = await meta(); return m?.prf ? { credentialId: unb64(m.prf.credentialId), prfSalt: unb64(m.prf.prfSalt) } : null },

    // Unlock with the PIN: a wrong one counts; the 5th in a row erases the copy. -> { ok, left, erased }
    async unlockPin(pin) {
      const m = await meta(); if (!m?.pin) return { ok: false, left: 0, erased: false, noPin: true }
      try {
        priv = await importPrivate(await unwrap(await pinKey(pin, unb64(m.pin.salt)), m.pin.w))
        if (m.failures) { m.failures = 0; await storage.setMeta(m) }
        return { ok: true }
      } catch {
        m.failures = (m.failures || 0) + 1
        if (m.failures >= MAX_FAILURES) { await this.erase(); return { ok: false, left: 0, erased: true } }
        await storage.setMeta(m); return { ok: false, left: MAX_FAILURES - m.failures, erased: false }
      }
    },
    async unlockPrf(prfOutput) {
      const m = await meta(); if (!m?.prf) return false
      try { priv = await importPrivate(await unwrap(await prfKey(prfOutput, unb64(m.prf.salt)), m.prf.w)); return true } catch { return false }
    },
    async erase() { priv = null; pub = null; lastWrite.clear(); await storage.clear(); await storage.setMeta(null) },

    // Copy a response (bytes, content type); skipped when not set up, too big, or written less than a minute ago
    async put(key, bytes, contentType) {
      if (bytes.length > MAX_BYTES) return false
      const t = now(); if (t - (lastWrite.get(key) || 0) < MIN_WRITE_GAP) return false
      if (!pub) { const m = await meta(); if (!m) return false; pub = m.publicJwk }
      lastWrite.set(key, t)
      await storage.putEntry(key, { at: t, type: contentType || '', sealed: await seal(pub, bytes, key) })
      return true
    },
    // Read a copied response -> { bytes, type, at } or null (locked, missing, too old)
    async get(key) {
      if (!priv) return null
      const e = await storage.getEntry(key); if (!e) return null
      if (now() - e.at > MAX_AGE) { await storage.deleteEntry(key); return null }
      try { return { bytes: await open(priv, e.sealed, key), type: e.type, at: e.at } } catch { return null }
    },
    // Drop the entries older than 7 days; -> { count, newest }
    async purge() {
      let count = 0, newest = null
      for (const [k, e] of await storage.entries()) {
        if (now() - e.at > MAX_AGE) { await storage.deleteEntry(k); continue }
        count++; newest = Math.max(newest ?? 0, e.at)
      }
      return { count, newest }
    },
  }
}
export const textOf = bytes => dec.decode(bytes)
export const bytesOf = text => enc.encode(text)

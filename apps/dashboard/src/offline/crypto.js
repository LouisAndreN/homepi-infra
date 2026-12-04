// Encryption of the offline copy (v1.74.0). WebCrypto only (browser and Node 20+), no dependency.
//
// The copy is written with a PUBLIC key: every response the dashboard receives online is sealed without asking for
// anything (no fingerprint, no PIN, no extra network). Reading it back needs the PRIVATE key, stored wrapped twice:
//   - by a key derived from the fingerprint (WebAuthn PRF: a secret held by the phone's hardware, released only
//     after the fingerprint), through HKDF;
//   - by a key derived from the PIN (PBKDF2-SHA-256, 600,000 iterations), the fallback.
// Seal = ephemeral ECDH P-256 + HKDF-SHA-256 + AES-256-GCM, the entry's cache key as additional data (an entry
// cannot be swapped for another). Tested in tests/offline-crypto.test.mjs.
const subtle = () => globalThis.crypto.subtle
const enc = new TextEncoder()
const ECDH = { name: 'ECDH', namedCurve: 'P-256' }
const AES = { name: 'AES-GCM', length: 256 }
export const PIN_ITERATIONS = 600000

export const random = n => globalThis.crypto.getRandomValues(new Uint8Array(n))
export function b64(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
export const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0))

// A new key pair: the public key (JWK, stored in clear) and the private key (PKCS#8 bytes, to be wrapped at once
// and forgotten)
export async function newKeyPair() {
  const kp = await subtle().generateKey(ECDH, true, ['deriveBits'])
  return { publicJwk: await subtle().exportKey('jwk', kp.publicKey), privatePkcs8: new Uint8Array(await subtle().exportKey('pkcs8', kp.privateKey)) }
}
export const importPrivate = pkcs8 => subtle().importKey('pkcs8', pkcs8, ECDH, false, ['deriveBits'])

// Wrapping keys
export async function pinKey(pin, salt, iterations = PIN_ITERATIONS) {
  const base = await subtle().importKey('raw', enc.encode(String(pin)), 'PBKDF2', false, ['deriveKey'])
  return subtle().deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, AES, false, ['encrypt', 'decrypt'])
}
export async function prfKey(prfOutput, salt) {
  const base = await subtle().importKey('raw', prfOutput, 'HKDF', false, ['deriveKey'])
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('homepi-offline-wrap') }, base, AES, false, ['encrypt', 'decrypt'])
}
export async function wrap(key, bytes) {
  const iv = random(12)
  return { iv: b64(iv), ct: b64(await subtle().encrypt({ name: 'AES-GCM', iv }, key, bytes)) }
}
// Throws on a wrong key (AES-GCM authentication)
export async function unwrap(key, w) {
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: unb64(w.iv) }, key, unb64(w.ct)))
}

async function sharedKey(privateKey, publicKey, epkJwk, usage) {
  const bits = await subtle().deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256)
  const base = await subtle().importKey('raw', bits, 'HKDF', false, ['deriveKey'])
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode(epkJwk.x + epkJwk.y), info: enc.encode('homepi-offline-seal') }, base, AES, false, [usage])
}
// Seal bytes for the public key; aad: the entry's cache key
export async function seal(publicJwk, bytes, aad = '') {
  const pub = await subtle().importKey('jwk', publicJwk, ECDH, false, [])
  const eph = await subtle().generateKey(ECDH, true, ['deriveBits'])
  const epk = await subtle().exportKey('jwk', eph.publicKey)
  const key = await sharedKey(eph.privateKey, pub, epk, 'encrypt'), iv = random(12)
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, bytes)
  return { epk: { kty: epk.kty, crv: epk.crv, x: epk.x, y: epk.y }, iv: b64(iv), ct: b64(ct) }
}
export async function open(privateKey, sealed, aad = '') {
  const epk = await subtle().importKey('jwk', sealed.epk, ECDH, false, [])
  const key = await sharedKey(privateKey, epk, sealed.epk, 'decrypt')
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: unb64(sealed.iv), additionalData: enc.encode(aad) }, key, unb64(sealed.ct)))
}

export async function sha256hex(s) {
  const h = new Uint8Array(await subtle().digest('SHA-256', enc.encode(s)))
  return [...h].map(b => b.toString(16).padStart(2, '0')).join('')
}

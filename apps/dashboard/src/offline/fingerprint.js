// The fingerprint as a key (v1.74.0): a WebAuthn credential on this phone with the PRF extension. The phone's
// hardware keeps a secret per credential and returns PRF(secret, salt) only after the fingerprint (or the screen
// lock): that output, through HKDF, unwraps the copy's private key (offline/copy.js). Local only: no server checks
// the assertion, the challenge is random and nothing leaves the phone.
import { random } from './crypto.js'

export async function fingerprintAvailable() {
  try { return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable() } catch { return false }
}
// Create the credential; -> { credentialId, prfSalt, prfOutput }. Throws when the phone has no PRF.
export async function registerFingerprint() {
  const prfSalt = random(32)
  const cred = await navigator.credentials.create({ publicKey: {
    rp: { name: 'HomePi offline copy', id: location.hostname },
    user: { id: random(16), name: 'homepi-offline', displayName: 'HomePi offline copy' },
    challenge: random(32),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
    timeout: 60000,
    extensions: { prf: { eval: { first: prfSalt } } },
  } })
  const ext = cred.getClientExtensionResults()
  if (!ext.prf?.enabled) throw Object.assign(new Error('This phone cannot derive a key from the fingerprint (WebAuthn PRF is not supported)'), { code: 'no-prf' })
  const credentialId = new Uint8Array(cred.rawId)
  const first = ext.prf.results?.first
  return { credentialId, prfSalt, prfOutput: first ? new Uint8Array(first) : await evaluateFingerprint(credentialId, prfSalt) }
}
// Ask for the fingerprint; -> the PRF output
export async function evaluateFingerprint(credentialId, prfSalt) {
  const a = await navigator.credentials.get({ publicKey: {
    challenge: random(32), rpId: location.hostname, timeout: 60000, userVerification: 'required',
    allowCredentials: [{ type: 'public-key', id: credentialId }],
    extensions: { prf: { eval: { first: prfSalt } } },
  } })
  const r = a.getClientExtensionResults().prf?.results?.first
  if (!r) throw new Error('No key returned by the fingerprint')
  return new Uint8Array(r)
}

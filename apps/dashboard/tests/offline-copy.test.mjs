import { seal, open, newKeyPair, importPrivate, pinKey, wrap, unwrap, random } from '../src/offline/crypto.js'
import { createCopy, copied, maskedRequest, keyOf, bytesOf, textOf, MAX_AGE } from '../src/offline/copy.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const mem = () => { let meta = null; const m = new Map()
  return { getMeta: async () => meta, setMeta: async x => { meta = x && JSON.parse(JSON.stringify(x)) }, getEntry: async k => m.get(k), putEntry: async (k, e) => { m.set(k, e) },
    entries: async () => [...m], deleteEntry: async k => { m.delete(k) }, clear: async () => m.clear(), _m: m } }
const rejects = async p => { try { await p; return false } catch { return true } }

// crypto: seal for the public key, open with the private one; the aad binds the entry to its key
const kp = await newKeyPair(), priv = await importPrivate(kp.privatePkcs8)
const s = await seal(kp.publicJwk, bytesOf('hello'), 'k1')
ok(textOf(await open(priv, s, 'k1')) === 'hello', 'seal / open')
ok(await rejects(open(priv, s, 'k2')), 'another cache key cannot open it (aad)')
const other = await importPrivate((await newKeyPair()).privatePkcs8)
ok(await rejects(open(other, s, 'k1')), 'another private key cannot open it')
const salt = random(16), w = await wrap(await pinKey('123456', salt, 1000), kp.privatePkcs8)
ok((await unwrap(await pinKey('123456', salt, 1000), w)).length === kp.privatePkcs8.length && await rejects(unwrap(await pinKey('123457', salt, 1000), w)), 'PIN wrap: the right PIN only')

// which requests, masked times
ok(copied('POST', '/influx/api/v2/query') && copied('GET', '/prom-api/api/v1/query_range') && copied('GET', '/api/admin/contracts'), 'copied: influx, prometheus, contracts')
ok(!copied('PUT', '/api/admin/contracts') && !copied('GET', '/loki-api/x') && !copied('POST', '/api/leds'), 'not copied: writes, logs, the rest')
const q = d => `from(bucket:"b") |> range(start: time(v: "${d}"), stop: now())`
ok(maskedRequest('POST', '/influx/api/v2/query?org=o', q('2026-12-04T00:00:00.000Z')) === maskedRequest('POST', '/influx/api/v2/query?org=o', q('2026-12-05T00:00:00.000Z')), 'the same query on another day: the same key')
ok(maskedRequest('GET', '/prom-api/api/v1/query_range?query=up&start=1&end=2&step=60') === maskedRequest('GET', '/prom-api/api/v1/query_range?query=up&start=9&end=99&step=60')
  && maskedRequest('GET', '/prom-api/api/v1/query_range?query=up&step=60') !== maskedRequest('GET', '/prom-api/api/v1/query_range?query=up&step=300'), 'prometheus: start/end masked, the step kept')

// the copy
let t = 1e12; const st = mem(), c = createCopy(st, { now: () => t })
ok(!(await c.configured()) && !(await c.put('k', bytesOf('x'), 'text/csv')), 'not set up: nothing copied')
ok(await rejects(c.setup('12345')), 'a PIN of 5 digits is refused')
await c.setup('246810')
const k = await keyOf('POST', '/influx/api/v2/query?org=o', q('2026-12-04T00:00:00Z'))
ok(await c.put(k, bytesOf('a,b\n1,2'), 'application/csv') && !(await c.put(k, bytesOf('newer'), 'application/csv')), 'copied once, not again within a minute')
ok(!JSON.stringify([...st._m.values()]).includes('1,2'), 'stored sealed: the data are not readable in the storage')
c.lock()
ok((await c.get(k)) === null, 'locked: nothing readable')
const bad = await c.unlockPin('000000')
ok(!bad.ok && bad.left === 4, 'a wrong PIN: 4 tries left')
ok((await c.unlockPin('246810')).ok && textOf((await c.get(k)).bytes) === 'a,b\n1,2', 'the right PIN: the copy readable')
t += 61000; await c.put(k, bytesOf('a,b\n3,4'), 'application/csv')
ok(textOf((await c.get(k)).bytes) === 'a,b\n3,4' && (await c.get(k)).at === t, 'a minute later: replaced by the newer response')
// fingerprint (PRF output simulated)
const prf = random(32)
await c.addFingerprint('246810', prf, random(16), random(32)); c.lock()
ok(!(await c.unlockPrf(random(32))) && await c.unlockPrf(prf) && (await c.get(k)) !== null, 'fingerprint: the right PRF output unlocks, another not')
// v1.75.0: the fingerprint alone: the PIN's wrap deleted from the device
c.lock()
ok(!(await c.hasPin()) && !JSON.stringify(await st.getMeta()).includes('"pin":{') && (await c.unlockPin('246810')).noPin, 'fingerprint on: no PIN kept, the old PIN opens nothing')
ok(await rejects(c.switchToPin(random(32), '13579135')), 'back to a PIN: refused without the right fingerprint')
await c.switchToPin(prf, '13579135'); c.lock()
ok(!(await c.hasFingerprint()) && !(await c.unlockPrf(prf)) && (await c.unlockPin('13579135')).ok && (await c.get(k)) !== null, 'back to a PIN: the new PIN alone opens the same copy')
// age, failures
t += MAX_AGE + 1
ok((await c.get(k)) === null && (await c.purge()).count === 0, 'older than 7 days: dropped')
c.lock(); for (let i = 0; i < 4; i++) await c.unlockPin('111111')
const r5 = await c.unlockPin('111111')
ok(r5.erased && !(await c.configured()), '5 wrong PINs in a row: the copy erased')
console.log('FAILS:', f); process.exit(f ? 1 : 0)

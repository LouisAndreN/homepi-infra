import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { securityState, SECURITY_ALERTS } from '../src/security.js'
const svc = (...v) => ({ value: v.map((x, i) => ({ metric: { name: `s${i}.service` }, value: [0, String(x)] })), error: null }), none = { value: [], error: null }
assert.equal(securityState(svc(1, 1), none).state, 'ok')
assert.deepEqual(securityState(svc(1, 0), none), { state: 'bad', problems: ['s1'] })
assert.deepEqual(securityState(svc(1), { value: [{ metric: { alertname: 'CrlSyncStale' } }, { metric: { alertname: 'CrlSyncStale' } }], error: null }).problems, ['CrlSyncStale'])
// never green without proof
for (const [s, a, off] of [[{ value: null, error: null }, none], [none, none], [{ ...svc(1), error: 'x' }, none], [svc(1), { value: [], error: 'x' }], [svc(1), { value: null }], [svc(1), none, true]])
  assert.equal(securityState(s, a, off).state, 'unknown')
// every alert named here exists in the Prometheus rules (a renamed rule would leave the shield green)
const dir = new URL('../../../ansible/roles/observability_core/files/prometheus/rules/', import.meta.url)
const rules = readdirSync(dir).map(f => readFileSync(new URL(f, dir), 'utf8')).join('\n')
for (const a of SECURITY_ALERTS) assert.ok(new RegExp(`alert: ${a}\\b`).test(rules), `alert ${a} exists`)
console.log('security: ok')

import assert from 'node:assert/strict'
import { roomsToday, dayScale } from '../src/energy/dayStats.js'
const T = i => new Date(1.7e12 + i * 3e5).toISOString(), row = (d, i, v, f = 'temperature') => ({ device_id: d, _field: f, _time: T(i), _value: String(v) })
const rooms = { a: { key: 'k1', label: 'Living' }, b: { key: 'k1', label: 'Living' }, c: { key: 'k2', label: 'Bedroom' } }
const of = id => rooms[id]
const h = [row('a', 0, 20), row('b', 0, 22), row('a', 1, 23), row('b', 1, 25), row('c', 0, 18), row('c', 1, 19), row('a', 0, 55, 'humidity')]
const r = roomsToday(h, [row('a', 2, 26), row('b', 2, 24)], 'temperature', of)
assert.deepEqual(r.map(x => x.label), ['Bedroom', 'Living'])
const [bed, liv] = r
assert.equal(liv.last, 25); assert.equal(liv.avg, 22.5); assert.equal(liv.min, 21); assert.equal(liv.max, 25); assert.ok(liv.live)
assert.equal(bed.live, false, 'no reading in the last 10 minutes'); assert.equal(bed.last, 19); assert.equal(bed.at, Date.parse(T(1)))
assert.deepEqual(roomsToday([], [], 'temperature', of), [])
const m = roomsToday([], [row('a', 2, 26)], 'temperature', of)[0]; assert.equal(m.avg, 26, 'just after midnight'); assert.equal(m.min, 26)
assert.deepEqual(dayScale([{ min: 20, max: 20.2 }], 2).hi - dayScale([{ min: 20, max: 20.2 }], 2).lo > 1.99, true)
assert.deepEqual(dayScale([{ min: 18, max: 25 }], 2), { lo: 18, hi: 25 })
console.log('dayStats: ok')

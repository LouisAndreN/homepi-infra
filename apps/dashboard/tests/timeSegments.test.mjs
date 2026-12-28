import assert from 'node:assert/strict'
import { splitGaps, medianStep, polylineOf } from '../src/hooks/timeSegments.js'
const M = 60000, H = 60 * M
// 24 h window, 5 min points, an outage, then two live points
const now = 1e12, from = now - 24 * H
const old = Array.from({ length: 60 }, (_, i) => ({ t: from + i * 5 * M, v: 20 }))
const live = [{ t: now - 5 * M, v: 22 }, { t: now, v: 22 }]
const segs = splitGaps([...live, ...old], 15 * M)
assert.equal(segs.length, 2, 'the outage splits the line')
assert.deepEqual(segs.map(s => s.length), [60, 2])
const x = t => (t - from) / (24 * H) * 100
assert.ok(x(segs[0].at(-1).t) < 21, 'old points stay at their own time')
assert.ok(x(segs[1][0].t) > 99, 'live points are at the right edge, not after the old ones')
assert.equal(medianStep([...old, ...live]), 5 * M)
assert.equal(splitGaps(old, 15 * M).length, 1, 'no split without a gap')
assert.equal(polylineOf([{ t: now, v: 1 }], x, v => v), '100.0,1.0 100.0,1.0', 'a lone point is still visible')
assert.deepEqual(splitGaps([], M), []); assert.equal(medianStep([]), 0)
console.log('timeSegments: ok')

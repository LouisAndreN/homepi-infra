import assert from 'node:assert/strict'
import { bestBox } from '../src/energy/roomLabels.js'
import { trendOf, TREND_STEP } from '../src/energy/trend.js'
const W = (x1, y1, x2, y2) => ({ x1, y1, x2, y2, thickness: 0 }), poly = p => p.map((a, i) => W(...a, ...p[(i + 1) % p.length]))
const cells = inside => { const o = []; for (let x = 12; x < 700; x += 24) for (let y = 12; y < 700; y += 24) if (inside(x, y)) o.push({ x, y }); return o }
const near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m}: ${a} vs ${b}`)
// a rectangle: the middle, and a box as wide as the room
let b = bestBox(cells((x, y) => x < 400 && y < 200), poly([[0, 0], [400, 0], [400, 200], [0, 200]]), 2, 1)
near(b.x, 200, 14, 'middle x'); near(b.y, 100, 6, 'middle y'); near(b.scale, 200, 14, 'fills the room')
// an L: 600 × 100 along the top, a 300 × 400 block at the bottom left; the centre of mass is not the best place
const L = [[0, 0], [600, 0], [600, 100], [300, 100], [300, 500], [0, 500]], inL = (x, y) => y < 100 ? x < 600 : x < 300 && y < 500
b = bestBox(cells(inL), poly(L), 1.5, 1)
assert.ok(b.x > 130 && b.x < 170, `in the wide block (${b.x})`); near(b.scale, 200, 10, 'as wide as the block')
for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) assert.ok(inL(b.x + sx * 0.75 * b.scale * 0.97, b.y + sy * 0.5 * b.scale * 0.97), 'every corner of the box is in the room')
// a wall inside the room, and the walls' thickness, make the box smaller
const r = poly([[0, 0], [400, 0], [400, 400], [0, 400]]), sq = cells((x, y) => x < 400 && y < 400)
assert.ok(bestBox(sq, [...r, W(200, 0, 200, 250)], 1, 1).scale < bestBox(sq, r, 1, 1).scale)
assert.ok(bestBox(sq, r.map(w => ({ ...w, thickness: 20 })), 1, 1).scale < bestBox(sq, r, 1, 1).scale - 15)
assert.equal(bestBox([], r, 1, 1), null)

const now = 1.8e12, pts = f => Array.from({ length: 7 }, (_, i) => ({ t: now - (6 - i) * 3e5, v: f(i) })), T = TREND_STEP.temperature
assert.equal(trendOf(pts(i => 20 + i * 0.1), T, now), 'up'); assert.equal(trendOf(pts(i => 20 - i * 0.1), T, now), 'down')
assert.equal(trendOf(pts(() => 20), T, now), 'flat'); assert.equal(trendOf(pts(i => 20 + (i % 2) * 0.2), T, now), 'flat', 'noise is not a trend')
assert.equal(trendOf(pts(i => i === 3 ? 20.6 : 20), T, now), 'flat', 'one odd point does not turn the arrow')
assert.equal(trendOf(pts(i => 20 + i).slice(0, 2), T, now), null, 'too few points'); assert.equal(trendOf([], T, now), null)
assert.equal(trendOf(pts(i => 20 + i), T, now + 15 * 60000), null, 'silent for 15 minutes: no arrow')
console.log('roomLabels: ok')

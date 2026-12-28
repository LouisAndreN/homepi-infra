// Where to write a room's values (v1.101.0, the phone's plan): the largest box of a given shape that fits between the
// walls, so an L-shaped room gets its text in its wide part, not on the corner its centre falls on. Pure geometry,
// unit-tested (tests/roomLabels.test.mjs).

// The scale at which a box of half-size a × b centred on (cx, cy) first touches the segment
function touchScale(cx, cy, a, b, w) {
  const x1 = (w.x1 - cx) / a, y1 = (w.y1 - cy) / b, dx = (w.x2 - w.x1) / a, dy = (w.y2 - w.y1) / b
  // max(|x|, |y|) along the segment is convex: its minimum is at an end, where x or y is 0, or where |x| = |y|
  const ts = [0, 1]
  if (dx) ts.push(-x1 / dx)
  if (dy) ts.push(-y1 / dy)
  if (dx - dy) ts.push((y1 - x1) / (dx - dy))
  if (dx + dy) ts.push(-(x1 + y1) / (dx + dy))
  let m = Infinity
  for (const t of ts) if (t >= 0 && t <= 1) m = Math.min(m, Math.max(Math.abs(x1 + t * dx), Math.abs(y1 + t * dy)))
  return m
}

// cells: the room's grid cells [{x, y}]; walls: every wall of the floor; w, h: the shape of the box.
// -> { x, y, scale }: the centre of the largest w × h box, scale 1 being w × h itself. Between equal places, the one
// nearest to the middle of the room.
export function bestBox(cells, walls, w, h) {
  if (!cells.length) return null
  const mx = cells.reduce((s, c) => s + c.x, 0) / cells.length, my = cells.reduce((s, c) => s + c.y, 0) / cells.length
  const half = Math.max(0, ...walls.map(q => q.thickness || 0)) / 2
  const at = (x, y) => { let s = Infinity; for (const q of walls) { s = Math.min(s, touchScale(x, y, w / 2, h / 2, q)); if (s < best.scale * 0.9) break } return s }
  let best = { x: cells[0].x, y: cells[0].y, scale: 0, d: Infinity }
  const tryAt = (x, y) => { const s = at(x, y), d = Math.hypot(x - mx, y - my)
    if (s > best.scale * 1.01 || (s >= best.scale * 0.99 && d < best.d - 1e-6)) best = { x, y, scale: Math.max(s, best.scale * 0.99), d } }
  for (const c of cells) tryAt(c.x, c.y)
  // then around the best cell, finer than the grid; a box that touches no wall cannot have left the room
  for (const step of [8, 3]) { const o = best; for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) tryAt(o.x + i * step, o.y + j * step) }
  // room for the walls' thickness
  const s = at(best.x, best.y)
  return { x: best.x, y: best.y, scale: Math.max(0, s - half / Math.min(w, h) * 2) }
}

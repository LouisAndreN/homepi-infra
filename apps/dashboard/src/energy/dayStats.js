// Today by room (v1.99.0, the phone's Sensors page): the latest value, the day's mean and its range. Pure functions,
// unit-tested with node (tests/dayStats.test.mjs).
// history: rows { device_id, _field, _time, _value } of 5-min means since midnight; last: the latest raw rows of the
// last 10 minutes; roomOf(device_id) -> { key, label, color }. Several sensors in a room: their mean.
const num = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : null }

// -> [{ key, label, color, last, at (ms), live (false: no reading in the last 10 min), avg, min, max }], by name
export function roomsToday(history, last, field, roomOf) {
  const rooms = new Map()
  const of = id => { const r = roomOf(id); if (!rooms.has(r.key)) rooms.set(r.key, { ...r, slots: new Map(), lasts: [] }); return rooms.get(r.key) }
  for (const r of history) {
    const v = num(r._value), t = Date.parse(r._time)
    if (r._field !== field || !r.device_id || v == null || !Number.isFinite(t)) continue
    const s = of(r.device_id).slots; if (!s.has(t)) s.set(t, []); s.get(t).push(v)
  }
  for (const r of last) {
    const v = num(r._value), t = Date.parse(r._time)
    if (r._field === field && r.device_id && v != null) of(r.device_id).lasts.push({ v, t })
  }
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length
  return [...rooms.values()].map(({ slots, lasts, ...r }) => {
    const pts = [...slots.entries()].sort((a, b) => a[0] - b[0]).map(([t, a]) => ({ t, v: mean(a) }))
    const live = lasts.length > 0, end = pts.at(-1)
    const now = live ? mean(lasts.map(x => x.v)) : end?.v ?? null
    // the latest reading belongs to the day: it widens the range, the mean stays the one of the windows
    const vs = [...pts.map(p => p.v), ...(live ? [now] : [])]
    return { ...r, last: now, at: live ? Math.max(...lasts.map(x => x.t)) : end?.t ?? null, live,
      avg: pts.length ? mean(pts.map(p => p.v)) : now, min: Math.min(...vs), max: Math.max(...vs) }
  }).filter(r => r.last != null).sort((a, b) => a.label.localeCompare(b.label))
}

// One scale for a metric's rooms: from the lowest to the highest value of the day, at least minSpan wide so a
// steady room does not look as if it swung
export function dayScale(rooms, minSpan) {
  if (!rooms.length) return { lo: 0, hi: minSpan }
  const lo = Math.min(...rooms.map(r => r.min)), hi = Math.max(...rooms.map(r => r.max)), pad = Math.max(0, minSpan - (hi - lo)) / 2
  return { lo: lo - pad, hi: hi + pad }
}

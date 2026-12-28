// Points placed on a time axis: pure functions (tests/timeSegments.test.mjs).
// A chart that spaces its points evenly by index closes every gap: after an outage the new points were drawn
// right after the last old ones, as if nothing was missing (2026-12-28, 15 h without sensor data).

// Split points [{t, v}] (t in ms, any order) wherever two neighbours are more than maxGap apart
export function splitGaps(points, maxGap) {
  const out = []
  for (const p of [...points].sort((a, b) => a.t - b.t)) {
    const seg = out.at(-1)
    if (seg && p.t - seg.at(-1).t <= maxGap) seg.push(p); else out.push([p])
  }
  return out
}
// The usual spacing of a series (median), for charts that do not know their window; 0 below two points
export function medianStep(points) {
  const t = points.map(p => p.t).sort((a, b) => a - b), d = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b)
  return d[Math.floor(d.length / 2)] || 0
}
// SVG polyline points; a lone point is written twice, so a round line cap draws it as a dot
export const polylineOf = (seg, x, y) => (seg.length === 1 ? [seg[0], seg[0]] : seg).map(p => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')

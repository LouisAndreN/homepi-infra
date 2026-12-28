// Is a value going up, going down or steady (v1.101.0, the phone's plan)? Pure, unit-tested (tests/roomLabels.test.mjs).
// points: [{ t (ms), v }] of the last half hour (5-min means). The slope of the line through them (least squares), so
// one noisy point does not turn the arrow, times 30 minutes: under the metric's step it is steady.
export const TREND_MS = 30 * 60000
// a step above the sensors' noise and small enough to notice an opened window or a filled room
export const TREND_STEP = { temperature: 0.3, humidity: 2, co2: 40 }

// 'up' | 'down' | 'flat', or null when the last half hour is not known well enough to say (never "steady" by default)
export function trendOf(points, step, now = Date.now()) {
  const p = points.filter(x => x.t > now - TREND_MS - 5 * 60000 && x.t <= now + 60000 && Number.isFinite(x.v))
  if (p.length < 4 || p.at(-1).t - p[0].t < 15 * 60000 || p.at(-1).t < now - 11 * 60000) return null
  const mt = p.reduce((a, x) => a + x.t, 0) / p.length, mv = p.reduce((a, x) => a + x.v, 0) / p.length
  const den = p.reduce((a, x) => a + (x.t - mt) ** 2, 0), slope = p.reduce((a, x) => a + (x.t - mt) * (x.v - mv), 0) / den
  const d = slope * TREND_MS
  return Math.abs(d) < step ? 'flat' : d > 0 ? 'up' : 'down'
}

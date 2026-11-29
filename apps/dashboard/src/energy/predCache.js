// Last prediction of the day kept in the browser (v1.27.0), so a reload shows the prediction, the best similar
// day and the axis at once instead of waiting for the 28 days of history it is computed from (a few seconds),
// then replaced by the fresh one. Per device, per day; the two most recent days are kept: hi0 of yesterday
// (the top of its range as first computed that day) is the axis of today until today's prediction exists.
// Pure functions (tests/predCache.test.mjs); EnergyTab does the localStorage reads and writes.
export const PRED_CACHE_KEY = 'homepi_pred_cache_v1'
const r3 = v => Math.round(v * 1000) / 1000

// prediction (energy/similar.js similarPrediction) -> plain JSON, its best similar day reduced to what the chart reads
export function packPred(pred) {
  if (!pred) return null
  const b = pred.best
  return {
    total: r3(pred.total), lo: r3(pred.lo), hi: r3(pred.hi), n: pred.n,
    curve: pred.curve.map(p => [p.m, r3(p.mid), r3(p.lo), r3(p.hi)]),
    best: b ? { key: b.key, total: r3(b.total), step: b.step, kwh: b.kwh.map(r3), cum: b.cum.map(r3) } : null,
  }
}

export function unpackPred(o) {
  if (!o || !Array.isArray(o.curve)) return null
  return { total: o.total, lo: o.lo, hi: o.hi, n: o.n, cached: true,
    curve: o.curve.map(([m, mid, lo, hi]) => ({ m, mid, lo, hi })), best: o.best || null }
}

// cache {dayKey: {pred, hi0}} + today's prediction -> new cache (hi0 kept from the day's first prediction)
export function storePred(cache, dayKey, pred) {
  const prev = cache?.[dayKey]
  const out = { [dayKey]: { pred: packPred(pred), hi0: prev?.hi0 ?? r3(pred.hi) } }
  const older = Object.keys(cache || {}).filter(k => k < dayKey).sort().at(-1)
  if (older) out[older] = cache[older]
  return out
}

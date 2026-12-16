// The mains as the NILM board reads it (v1.97.0). Pure, unit-tested with node.
const isNum = v => v != null && Number.isFinite(v)

// v1.97.0: mains rows {_time,_field,_value} -> live frequency and voltage (mean of the last 30 s), the 5-min
// frequency range, and the nominal grid (Japan: 50 Hz east, 60 Hz west). Stale (> 30 s) = no live figure.
export function mainsSummary(rows, now = Date.now()) {
  const by = f => (rows || []).filter(r => r._field === f && isNum(+r._value)).map(r => ({ t: Date.parse(r._time), v: +r._value }))
  const fr = by('f_hz'), vr = by('V_rms')
  const live = a => { const r = a.filter(p => now - p.t <= 30000); return r.length ? r.reduce((s, p) => s + p.v, 0) / r.length : null }
  const f = live(fr)
  return { f, v: live(vr), fMin: fr.length ? Math.min(...fr.map(p => p.v)) : null, fMax: fr.length ? Math.max(...fr.map(p => p.v)) : null,
    nominal: isNum(f) ? (Math.abs(f - 50) < Math.abs(f - 60) ? 50 : 60) : null }
}

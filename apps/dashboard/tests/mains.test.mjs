// v1.97.0: mains frequency and voltage from the NILM rows
import { mainsSummary } from '../src/energy/mains.js'
let fails = 0
const ok = (c, m) => { if (!c) fails++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const now = Date.parse('2026-12-16T12:00:00Z'), at = s => new Date(now - s * 1000).toISOString()
const rows = [[200, 'f_hz', 59.95], [20, 'f_hz', 60.01], [5, 'f_hz', 60.03], [5, 'V_rms', 101.2], [20, 'V_rms', 101.0]]
  .map(([s, f, v]) => ({ _time: at(s), _field: f, _value: String(v) }))
const m = mainsSummary(rows, now)
ok(Math.abs(m.f - 60.02) < 1e-9 && Math.abs(m.v - 101.1) < 1e-9, 'live = mean of the last 30 s')
ok(m.fMin === 59.95 && m.fMax === 60.03, 'range over everything fetched')
ok(m.nominal === 60 && mainsSummary([{ _time: at(3), _field: 'f_hz', _value: '49.98' }], now).nominal === 50, 'nominal grid 50 or 60 Hz')
const stale = mainsSummary([{ _time: at(90), _field: 'f_hz', _value: '60' }], now)
ok(stale.f === null && stale.nominal === null && stale.fMax === 60, 'stale: no live figure, the range stays')
ok(mainsSummary(null, now).f === null, 'no data')
console.log('FAILS:', fails); process.exit(fails ? 1 : 0)

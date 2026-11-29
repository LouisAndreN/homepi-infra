import { packPred, unpackPred, storePred } from '../src/energy/predCache.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const best = { key: '2026-11-20', total: 9.2, step: 5, kwh: [0.1, 0.2], cum: [0, 0.1, 0.3], midnight: 1, legKwh: {} }
const pred = { total: 10.4567, lo: 9.1, hi: 11.2, n: 5, curve: [{ m: 600, mid: 5, lo: 5, hi: 5 }, { m: 605, mid: 5.1, lo: 5.05, hi: 5.2 }], best }
const back = unpackPred(JSON.parse(JSON.stringify(packPred(pred))))
ok(back.total === 10.457 && back.hi === 11.2 && back.cached, 'prediction survives JSON, rounded to Wh')
ok(back.curve[1].hi === 5.2 && back.curve.length === 2, 'curve kept')
ok(back.best.cum.length === 3 && back.best.key === '2026-11-20' && !('legKwh' in back.best), 'best similar day reduced to what the chart reads')
let c = storePred({}, '2026-11-29', pred)
c = storePred(c, '2026-11-29', { ...pred, hi: 12 })
ok(c['2026-11-29'].hi0 === 11.2 && c['2026-11-29'].pred.hi === 12, 'hi0 is the first prediction of the day, pred the last')
c = storePred(c, '2026-11-30', { ...pred, hi: 8 })
ok(c['2026-11-29'].hi0 === 11.2 && c['2026-11-30'].hi0 === 8, 'yesterday kept with its hi0')
c = storePred(c, '2026-12-01', pred)
ok(!c['2026-11-29'] && c['2026-11-30'] && c['2026-12-01'], 'only the two most recent days')
ok(unpackPred(null) === null && packPred(null) === null, 'nothing in, nothing out')
console.log(f ? `${f} FAILED` : 'all ok'); process.exit(f ? 1 : 0)

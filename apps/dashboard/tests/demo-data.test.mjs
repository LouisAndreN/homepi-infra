import { influx, prometheus, demoContracts, power } from '../src/demo/data.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const now = new Date(2026, 11, 4, 10, 30).getTime()
const rows = csv => csv.split('\n').filter(l => l.startsWith(',_result'))
// the same moment, the same value (deterministic)
ok(JSON.stringify(power(now)) === JSON.stringify(power(now)) && power(now)[0] > 0, 'power: deterministic and positive')
// the archive and the live days agree on a past day
const arch = rows(influx('from(bucket: "iot-archives") |> range(start: -40d) |> filter(fn: (r) => r._measurement == "nilm_daily")', now))
const live = rows(influx('|> range(start: -31d) |> aggregateWindow(every: 1d, fn: sum, createEmpty: false, timeSrc: "_start")', now))
const day = new Date(2026, 10, 20).toISOString()
const whArch = +arch.find(r => r.includes(day) && r.includes('P_L1,wh')).split(',').at(-1)
const sumLive = +live.find(r => r.includes(day) && r.includes('P_L1')).split(',').at(-1) * 5 / 60
ok(Math.abs(whArch - sumLive) < 1, `a past day: archive ${whArch.toFixed(0)} Wh = live ${sumLive.toFixed(0)} Wh`)
const kwh = whArch / 1000
ok(kwh > 4 && kwh < 20, `a plausible day: ${kwh.toFixed(1)} kWh`)
// today is partial in the counts
const cnt = rows(influx('|> range(start: -2d) |> aggregateWindow(every: 1d, fn: count, createEmpty: false)', now))
ok(+cnt.at(-1).split(',').at(-1) === 126, 'today counted up to now (10:30 -> 126 five-minute means)')
// sensors: last values for 3 rooms x fields
const last = rows(influx('|> range(start: -10m) |> filter(fn: (r) => r._field == "temperature" or r._field == "co2") |> last()', now))
ok(last.length === 6 && last.every(r => r.split(',').length === 7), 'sensors: last temperature and CO2 of 3 rooms')
// prometheus shapes
const inst = prometheus('/prom-api/api/v1/query', new URLSearchParams({ query: 'node_load5' }), now)
const rng = prometheus('/prom-api/api/v1/query_range', new URLSearchParams({ query: 'up', start: '1000', end: '4600', step: '60s' }), now)
ok(inst.data.resultType === 'vector' && rng.data.result[0].values.length === 61, 'prometheus: a vector, a matrix of 61 points')
// the contracts carry obviously sample names and an income
const c = demoContracts(now)
ok(c.list[0].name === 'Demo contract' && c.income.salary.company === 'Demo Corp.' && c.income.account.balance > 0, 'contracts: demo names, an income')
console.log('FAILS:', f); process.exit(f ? 1 : 0)

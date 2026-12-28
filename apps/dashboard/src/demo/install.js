// Demo mode (v1.78.0): window.fetch answered from demo/data.js for every data path (InfluxDB, Prometheus, Loki,
// the admin API), wrapped outermost, after the offline copy (main.jsx): no data request reaches the Pi or the
// offline copy, and writes (a contract edited in the demo) stay in memory for the visit. The page itself and its
// assets still load normally (or from the service worker).
import { isDemo } from './mode.js'
import * as D from './data.js'

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } })
const text = t => new Response(t, { status: 200, headers: { 'Content-Type': 'application/csv' } })

export function installDemo() {
  if (typeof window === 'undefined' || !isDemo() || window.__homepiDemo) return
  window.__homepiDemo = true
  const orig = window.fetch.bind(window)
  let contracts = D.demoContracts(), presets = [], expenses = D.demoExpenses()
  window.fetch = async (input, init = {}) => {
    const req = input instanceof Request ? input : null
    const u = new URL(req ? req.url : String(input), location.href), method = (init.method || req?.method || 'GET').toUpperCase(), p = u.pathname
    const body = typeof init.body === 'string' ? init.body : ''
    if (u.origin !== location.origin) return orig(input, init)
    if (p === '/influx/api/v2/query') return text(D.influx(body))
    if (p.startsWith('/prom-api/')) return json(D.prometheus(p, u.searchParams))
    if (p.startsWith('/loki-api/')) return json(D.lokiLines())
    if (!p.startsWith('/api/')) return orig(input, init)
    // the admin API
    if (p === '/api/admin/contracts') { if (method === 'PUT') { try { contracts = { ...contracts, ...JSON.parse(body) } } catch {} } return json(contracts) }
    // v1.103.0: imported files stay in this page's memory, like every other write of the demo
    if (p === '/api/admin/expenses') {
      if (method === 'DELETE') { expenses = { items: [], balance: null }; return json({ ok: true }) }
      if (method === 'POST') { const b = JSON.parse(body || '{}'), known = new Set(expenses.items.map(x => x.id)), fresh = (b.items || []).filter(x => !known.has(x.id))
        expenses = { items: [...expenses.items, ...fresh], balance: b.balance || expenses.balance }; return json({ added: fresh.length, received: (b.items || []).length, total: expenses.items.length }) }
      return json(expenses)
    }
    if (p === '/api/admin/devices') return json(D.devicesList())
    if (p.startsWith('/api/admin/devices/')) return json({ ok: true })
    if (p === '/api/admin/routines') return json(method === 'PUT' ? JSON.parse(body || '{}') : D.ROUTINES)
    if (p === '/api/admin/nilm/calibration') return json(D.CALIBRATION)
    // v1.97.0: the wizard's end-to-end check; the demo does not keep it
    if (p === '/api/admin/nilm/calibration/verification') return json({ ok: true })
    if (p === '/api/admin/floorplans') return json(D.FLOORPLAN)
    if (p.startsWith('/api/admin/location')) return json(D.LOCATION)
    if (p === '/api/admin/firmware') return json(D.FIRMWARE)
    if (p === '/api/admin/rollouts') return json({ rollouts: [] })
    if (p === '/api/admin/led/presets') { if (method === 'POST') { try { presets = [...presets, JSON.parse(body)] } catch {} } return json({ presets }) }
    if (p.startsWith('/api/admin/led/')) return json({ ok: true })
    return json({ detail: 'Not in the demo' }, 404)
  }
}

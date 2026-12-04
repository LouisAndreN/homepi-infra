// Security details in the dashboard (v1.80.0): the SOC counters from Prometheus (services, blocks on this network
// and from the community list, blocks by reason, log lines analysed by source, bouncer requests). Aggregate counts
// only: no IP address, no log line. In the demo they are sample data; in the presentation mode they are the real
// counters (and they stay readable offline through the copy); the full Grafana dashboard is linked only in the
// personal mode (it masks nothing and needs the VPN).
import { usePromInstant, Q, scalar, allSeries } from '../hooks/usePrometheus.js'
import { useTr } from '../store/index.jsx'

function Bars({ items, unit }) {
  const max = Math.max(1, ...items.map(x => x.v))
  return items.length ? <div style={{ display: 'grid', gap: 6 }}>
    {items.map(x => (
      <div key={x.k} style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 40%) 1fr auto', gap: 'var(--sp-2)', alignItems: 'center', fontSize: 'var(--fs-xs)' }}>
        <span style={{ color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'var(--mono)' }} title={x.k}>{x.k}</span>
        <span style={{ height: 8, borderRadius: 4, background: 'var(--bg3)' }}><span style={{ display: 'block', height: '100%', width: `${x.v / max * 100}%`, borderRadius: 4, background: 'var(--accent)' }} /></span>
        <span style={{ fontFamily: 'var(--mono)', color: 'var(--text)' }}>{Math.round(x.v).toLocaleString()}{unit || ''}</span>
      </div>))}
  </div> : <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>—</div>
}

export function SecurityDetails() {
  const tr = useTr()
  const svcs = usePromInstant(Q.secServices, 30000), local = usePromInstant(Q.bansLocal, 60000), comm = usePromInstant(Q.bansCommunity, 300000)
  const reasons = usePromInstant(Q.bansByReasonLocal, 60000), logs = usePromInstant(Q.logsAnalyzed, 60000), bouncers = usePromInstant(Q.bouncerCalls, 60000)
  const list = (r, label) => allSeries(r.value ?? []).map(s => ({ k: s.labels?.[label] || '—', v: s.last })).sort((a, b) => b.v - a.v)
  const card = (title, body) => <div className="hp-card" style={{ padding: 'var(--sp-4)', marginTop: 'var(--sp-3)' }}>
    <div className="hp-eyebrow" style={{ marginBottom: 'var(--sp-3)' }}>{title}</div>{body}</div>
  const svcList = allSeries(svcs.value ?? [])
  return (
    <div>
      {card(tr('Security services'), <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
        {svcList.length ? svcList.map(s => <span key={s.labels?.name} style={{ fontSize: 'var(--fs-xs)', fontFamily: 'var(--mono)', padding: '3px 10px', borderRadius: 999,
          border: `1px solid ${s.last === 1 ? 'var(--ok)' : 'var(--danger)'}`, color: s.last === 1 ? 'var(--ok)' : 'var(--danger)' }}>{s.last === 1 ? '●' : '○'} {String(s.labels?.name || '').replace('.service', '')}</span>)
          : <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>—</span>}
      </div>)}
      {card(tr('Active blocks'), <div style={{ display: 'flex', gap: 'var(--sp-6)', flexWrap: 'wrap' }}>
        <div><div style={{ fontFamily: 'var(--mono)', fontSize: 'var(--fs-xl)', fontWeight: 700 }}>{scalar(local.value).toLocaleString()}</div><div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>{tr('from this network')}</div></div>
        <div><div style={{ fontFamily: 'var(--mono)', fontSize: 'var(--fs-xl)', fontWeight: 700 }}>{scalar(comm.value).toLocaleString()}</div><div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>{tr('from the community blocklist')}</div></div>
      </div>)}
      {card(tr('Blocks by reason (this network)'), <Bars items={list(reasons, 'reason')} />)}
      {card(tr('Log lines analysed, by source'), <Bars items={list(logs, 'source')} />)}
      {card(tr('Bouncer requests'), <Bars items={list(bouncers, 'bouncer')} />)}
    </div>
  )
}

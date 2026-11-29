import { useState, useRef, useEffect } from 'react'
import { StoreProvider, useStore, useT } from './store/index.jsx'
// import { SystemTab }    from './tabs/SystemTab.jsx'
import { SecurityTab }  from './tabs/SecurityTab.jsx'
import { SensorsTab }   from './tabs/SensorsTab.jsx'
import { EnergyTab, ENERGY_SUB_TABS } from './tabs/EnergyTab.jsx'
import { FloorPlanTab } from './tabs/FloorPlanTab.jsx'
import { FleetTab }     from './tabs/FleetTab.jsx'
import { LedTab }       from './tabs/LedTab.jsx'
import { SettingsTab }  from './tabs/SettingsTab.jsx'
import { currentEditorMode } from './editorMode.js'
import { swipeIntent, applySwipe } from './swipe.js'
import { APP_VERSION } from './version.js'
import './styles/tokens.css'
import { createPortal } from 'react-dom'

const CSS = `
  *,*::before,*::after{box-sizing:border-box;margin:0;padding:0;}
  html,body,#root{height:100%;overflow:hidden;}
  body{font-family:var(--font);background:var(--bg);color:var(--text);font-size:var(--fs-base);-webkit-font-smoothing:antialiased;}
  button,input,select,textarea{font-family:var(--font);font-size:inherit;color:inherit;}
  button{-webkit-tap-highlight-color:transparent;}
  @keyframes spin{to{transform:rotate(360deg);}}
  ::-webkit-scrollbar{width:3px;height:3px;}
  ::-webkit-scrollbar-track{background:transparent;}
  ::-webkit-scrollbar-thumb{background:var(--border);border-radius:2px;}

  html, body { overscroll-behavior: none; }

  /* Breakpoints: 3 navigation modes, no ambiguous zone */
  .hp-shell{ display:flex; height:100dvh; background:var(--bg); color:var(--text); }
  .hp-nav-desktop{ display:none; }
  .hp-nav-compact{ display:none; }
  .hp-nav-mobile{ display:none; }
  .hp-topbar{ display:none; }

  /* Navigation by the screen's orientation (v1.12.0), set by App as data-nav on the shell:
     bottom  = portrait, any size: the tabs in a row at the bottom (thumb zone)
     compact = landscape under 1024 px: icon sidebar
     full    = landscape from 1024 px: sidebar with labels
     The screen orientation is used, not the window's: an on-screen keyboard shrinks the window of a phone in
     portrait into "landscape" and would flip the layout while typing. */
  .hp-shell[data-nav="bottom"] .hp-nav-mobile{ display:flex; }
  .hp-shell[data-nav="bottom"] .hp-topbar{ display:flex; }
  .hp-shell[data-nav="bottom"] .hp-main{ padding-bottom: var(--bottomnav-h); }
  .hp-shell[data-nav="compact"] .hp-nav-compact{ display:flex; }
  .hp-shell[data-nav="compact"] .hp-topbar{ display:flex; }
  .hp-shell[data-nav="full"] .hp-nav-desktop{ display:flex; }
`

// Navigation mode from the screen's orientation (not the window's: see the CSS above)
function navModeNow(){
  const t=window.screen?.orientation?.type
  const portrait=t?t.startsWith('portrait'):window.innerHeight>window.innerWidth
  return portrait?'bottom':window.innerWidth>=1024?'full':'compact'
}

const TABS_META=[
  // {id:'system',   icon:'▣',color:'#378ADD'},
  {id:'security', icon:'⬡',color:'#D85A30'},
  {id:'energy',   icon:'◎',color:'#BA7517'},
  // Sensors = the Timeline (one panel per metric + the event strip), between Energy and the floor plan
  {id:'sensors',  icon:'◈',color:'#1D9E75'},
  {id:'floorPlan',icon:'▦',color:'#7F77DD'},
  {id:'led',      icon:'☀',color:'#F5A623'},
  {id:'devices',  icon:'◉',color:'#5BA8F5'},
  {id:'settings', icon:'⚙',color:'#8b90a8'},
]

// ─── Full sidebar (desktop ≥1024px), collapsible ────────────────────────
function SidebarDesktop({ tabs, active, onSelect, collapsed, onToggleCollapse }) {
  return (
    <nav className="hp-nav-desktop" style={{
      width: collapsed ? 'var(--sidebar-w-compact)' : 'var(--sidebar-w)', flexShrink:0, flexDirection:'column',
      borderRight:'0.5px solid var(--border)', background:'var(--bg2)',
      transition:'width var(--dur-base) var(--ease)', overflow:'hidden',
    }}>
      <div style={{ display:'flex', alignItems:'center', gap:10, padding: collapsed ? '0 12px' : '0 var(--sp-4)', height:'var(--header-h)', borderBottom:'0.5px solid var(--border)' }}>
        <Logo/>
        {!collapsed && <span style={{ fontSize:'var(--fs-md)', fontWeight:700, letterSpacing:'-.02em', whiteSpace:'nowrap' }}>HomePi</span>}
      </div>
      <div style={{ flex:1, overflow:'auto', padding:'var(--sp-3) var(--sp-2)', display:'flex', flexDirection:'column', gap:2 }}>
        {tabs.map((t,i) => {
          const isActive = active === i
          return (
            <button key={t.id} onClick={() => onSelect(i)} title={collapsed ? t.label : undefined} className="hp-focus-visible" style={{
              display:'flex', alignItems:'center', gap:12, padding: collapsed ? '10px' : '10px 12px', justifyContent: collapsed ? 'center' : 'flex-start',
              borderRadius:'var(--r-sm)', border:'none', cursor:'pointer', textAlign:'left',
              background: isActive ? 'var(--accent-soft)' : 'transparent',
              color: isActive ? t.color : 'var(--text2)',
              transition:'background var(--dur-fast) var(--ease), color var(--dur-fast) var(--ease)',
            }}>
              <span style={{ fontSize:16, width:18, textAlign:'center', flexShrink:0 }}>{t.icon}</span>
              {!collapsed && <span style={{ fontSize:'var(--fs-base)', fontWeight: isActive?600:500, whiteSpace:'nowrap' }}>{t.label}</span>}
              {!collapsed && isActive && <span style={{ marginLeft:'auto', width:5, height:5, borderRadius:'50%', background:t.color, flexShrink:0 }}/>}
            </button>
          )
        })}
      </div>
      <div style={{ display:'flex', justifyContent:'center', padding:'var(--sp-2)', borderTop:'0.5px solid var(--border)' }}>
        <RefreshButton label={collapsed ? '' : 'Reload'}/>
      </div>
      <button onClick={onToggleCollapse} className="hp-focus-visible" title={collapsed ? 'Expand' : 'Collapse'} style={{
        display:'flex', alignItems:'center', justifyContent:'center', gap:8,
        border:'none', borderTop:'0.5px solid var(--border)', background:'transparent',
        color:'var(--text3)', cursor:'pointer', padding:'var(--sp-2)', fontSize:14,
      }}>
        {collapsed ? '»' : '« Collapse'}
      </button>
      {!collapsed && (
        <div style={{ padding:'var(--sp-2) var(--sp-4)', borderTop:'0.5px solid var(--border)', fontSize:'var(--fs-2xs)', color:'var(--text3)' }}>
          <div>homepi.internal · Zero-Trust IoT</div>
          <div style={{ fontFamily:'var(--mono)', marginTop:2 }} title="Dashboard release · loaded bundle">{versionLabel()}</div>
        </div>
      )}
    </nav>
  )
}

// ─── Compact icon sidebar (tablet 768–1023px) ─────────────────────────
function SidebarCompact({ tabs, active, onSelect }) {
  return (
    <nav className="hp-nav-compact" style={{
      width:'var(--sidebar-w-compact)', flexShrink:0, flexDirection:'column', alignItems:'center',
      borderRight:'0.5px solid var(--border)', background:'var(--bg2)', paddingTop:'var(--sp-2)', gap:2,
    }}>
      {tabs.map((t,i) => {
        const isActive = active === i
        return (
          <button key={t.id} onClick={() => onSelect(i)} title={t.label} className="hp-focus-visible" style={{
            width:44, height:44, display:'flex', alignItems:'center', justifyContent:'center',
            borderRadius:'var(--r-sm)', border:'none', cursor:'pointer',
            background: isActive ? 'var(--accent-soft)' : 'transparent',
            color: isActive ? t.color : 'var(--text2)', fontSize:18,
          }}>
            {t.icon}
          </button>
        )
      })}
    </nav>
  )
}

// ─── Bottom tabs (mobile < 768px) ──────────────────────────────────────────
function NavMobile({ tabs, active, onSelect }) {
  return (
    <nav className="hp-nav-mobile" style={{
      position:'fixed', left:0, right:0, bottom:0, height:'var(--bottomnav-h)',
      borderTop:'0.5px solid var(--border)', background:'var(--bg2)', zIndex:30,
      paddingBottom:'env(safe-area-inset-bottom)',
    }}>
      {tabs.map((t,i) => {
        const isActive = active === i
        return (
          <button key={t.id} onClick={() => onSelect(i)} className="hp-focus-visible" style={{
            flex:1, border:'none', background:'transparent', cursor:'pointer',
            display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:3,
            color: isActive ? t.color : 'var(--text3)', position:'relative',
          }}>
            <span style={{ fontSize:17, lineHeight:1 }}>{t.icon}</span>
            <span style={{ fontSize:'var(--fs-2xs)', fontWeight:500, letterSpacing:'.02em' }}>{t.label}</span>
            {isActive && <div style={{ position:'absolute', top:0, left:'28%', right:'28%', height:2, borderRadius:2, background:t.color }}/>}
          </button>
        )
      })}
    </nav>
  )
}

// ─── Logo: plain badge, no decorative gradient ────────────────────────
function Logo(){
  return (
    <div style={{
      width:28, height:28, borderRadius:'var(--r-sm)', flexShrink:0,
      background:'var(--bg3)', border:'0.5px solid var(--border-strong)',
      display:'flex', alignItems:'center', justifyContent:'center',
      fontSize:13, fontWeight:700, color:'var(--accent)', fontFamily:'var(--mono)',
    }}>P</div>
  )
}

// ─── Refresh and new-version detection ─────────────────────────────────
// An installed PWA has no browser reload button, and a new release is only picked up on a fresh load.
// hardRefresh(): asks the service worker to update, drops its caches, reloads from the network.
// useNewVersion(): compares the bundle this page runs with the one the Pi serves now (index.html,
// no-store), every 5 min and whenever the app comes back to the foreground.
const currentBundle = () => document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') || null
// "v1.3.4 · COEMsjAk": release tag + hash of the bundle loaded in this page (dev: no hash)
const versionLabel = () => { const h = currentBundle()?.match(/index-([\w-]+)\.js/)?.[1]; return h ? `${APP_VERSION} · ${h}` : `${APP_VERSION} · dev` }

async function hardRefresh(){
  try{
    const regs = await navigator.serviceWorker?.getRegistrations?.() || []
    await Promise.all(regs.map(r => r.update().catch(() => {})))
    const keys = await window.caches?.keys?.() || []
    await Promise.all(keys.map(k => caches.delete(k)))
  }catch{}
  window.location.reload()
}

function useNewVersion(){
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    const mine = currentBundle()
    if (!mine) return   // dev server: no hashed bundle
    let stop = false
    async function check(){
      try{
        const r = await fetch('/', { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' })
        if (!r.ok) return   // 302 to the login page when the session expired: not a version change
        const served = (await r.text()).match(/\/assets\/index-[\w-]+\.js/)?.[0]
        if (!stop && served && !mine.endsWith(served)) setAvailable(true)
      }catch{}
    }
    const vis = () => { if (document.visibilityState === 'visible') check() }
    const t = setInterval(check, 5 * 60000)
    document.addEventListener('visibilitychange', vis)
    check()
    return () => { stop = true; clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [])
  return available
}

function RefreshButton({ label }){
  const [busy, setBusy] = useState(false)
  return (
    <button onClick={() => { setBusy(true); hardRefresh() }} className="hp-focus-visible" title="Reload the dashboard (latest version and data)"
      aria-label="Reload the dashboard" style={{ display:'flex', alignItems:'center', gap:6, border:'0.5px solid var(--border)', background:'var(--bg2)',
        color:'var(--text2)', cursor:'pointer', borderRadius:'var(--r-sm)', padding:'4px 10px', fontSize:'var(--fs-xs)', fontWeight:600 }}>
      <span aria-hidden="true" style={{ display:'inline-block', animation: busy ? 'spin 0.8s linear infinite' : 'none' }}>⟳</span>{label}
    </button>
  )
}

function NewVersionBanner(){
  if (!useNewVersion()) return null
  return (
    <div role="status" style={{ position:'fixed', left:'50%', bottom:'calc(var(--bottomnav-h, 0px) + 12px)', transform:'translateX(-50%)', zIndex:900,
      display:'flex', alignItems:'center', gap:'var(--sp-3)', padding:'var(--sp-2) var(--sp-3)', borderRadius:'var(--r-md, 10px)',
      background:'var(--bg2)', border:'0.5px solid var(--accent-vivid)', boxShadow:'var(--shadow-3)', fontSize:'var(--fs-sm)' }}>
      <span>A new dashboard version is deployed (running {APP_VERSION}).</span>
      <RefreshButton label="Reload"/>
    </div>
  )
}

// ─── Top bar: mobile and tablet only ──────────────────────────────────
function Topbar({ current }){
  return (
    <div className="hp-topbar" style={{
      height:'var(--header-h)', alignItems:'center', padding:'0 var(--sp-4)',
      borderBottom:'0.5px solid var(--border)', flexShrink:0, gap:'var(--sp-3)',
      background:'var(--bg)', position:'sticky', top:0, zIndex:20,
    }}>
      <Logo/>
      <span style={{ fontSize:'var(--fs-md)', fontWeight:700, letterSpacing:'-.02em' }}>HomePi</span>
      <div style={{ width:1, height:16, background:'var(--border)', marginLeft:2 }}/>
      <span style={{ fontSize:'var(--fs-base)', color:'var(--text2)' }}>{current.label}</span>
      <span style={{ marginLeft:'auto', fontSize:'var(--fs-2xs)', color:'var(--text3)', fontFamily:'var(--mono)' }} title="Dashboard release · loaded bundle">{APP_VERSION}</span>
      <RefreshButton/>
    </div>
  )
}

function AppInner(){
  const{state}=useStore()
  const t=useT()
  const[tab,setTab]=useState(0)
  // Energy sub-tab (Overview, Week, Calendar, Per-device): here so that a swipe goes through them first
  const[energySub,setEnergySub]=useState(0)
  // A tab is mounted the first time it or a neighbour is shown, then kept: the neighbours must be there
  // for the page to show under the finger during a swipe (its queries do not run before)
  const[seen,setSeen]=useState(()=>new Set([0,1]))
  useEffect(()=>{ setSeen(s=>[tab-1,tab,tab+1].every(i=>i<0||i>=TABS_META.length||s.has(i))?s:new Set([...s,tab-1,tab,tab+1].filter(i=>i>=0&&i<TABS_META.length))) },[tab])
  const[sidebarCollapsed,setSidebarCollapsed]=useState(()=>{
    try{ return localStorage.getItem('homepi_sidebar_collapsed')==='1' }catch{ return false }
  })
  const touch=useRef(null)
  const mainTrack=useRef(null)
  // Main navigation (v1.12.0): in portrait the tabs are a row at the bottom, in landscape a sidebar lists them
  // vertically. Swipes follow it:
  //   sidebar    -> vertical swipe = main tab, horizontal swipe = sub-tab (Energy)
  //   bottom bar -> horizontal swipe = sub-tab, then main tab past the first/last sub-tab
  const[navMode,setNavMode]=useState(navModeNow)
  useEffect(()=>{
    const on=()=>setNavMode(navModeNow())
    window.addEventListener('resize',on); screen.orientation?.addEventListener?.('change',on)
    return()=>{ window.removeEventListener('resize',on); screen.orientation?.removeEventListener?.('change',on) }
  },[])
  const navVertical=navMode!=='bottom'

  const theme=state.settings.theme==='auto'
    ?(window.matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light')
    :state.settings.theme

  const TABS=TABS_META.map(m=>({...m,label:t.tabs[m.id]}))
  const current=TABS[tab]

  useEffect(() => { document.documentElement.setAttribute('data-theme', theme) }, [theme])
  useEffect(() => { try{ localStorage.setItem('homepi_sidebar_collapsed', sidebarCollapsed?'1':'0') }catch{} }, [sidebarCollapsed])

  // First visit on a layout: the pages nudge once along their axis, then the Energy sub-tabs sideways,
  // to show that they can be swiped (remembered per layout on this device)
  useEffect(()=>{
    const key='homepi_swipe_hint', want=navVertical?'v':'h'
    let seenHint=''; try{ seenHint=localStorage.getItem(key)||'' }catch{}
    if(seenHint.includes(want))return
    const id=setTimeout(()=>{
      const el=mainTrack.current; if(!el?.animate)return
      const b=el.style.transform, ax=navVertical?'Y':'X'
      el.animate([{transform:b},{transform:`${b} translate${ax}(-40px)`},{transform:b}],{duration:900,easing:'ease-in-out'})
      try{ localStorage.setItem(key, seenHint+want) }catch{}
    },1500)
    return()=>clearTimeout(id)
  },[navVertical])

  useEffect(()=>{
    if(TABS[tab]?.id!=='energy')return
    let h=''; try{ h=localStorage.getItem('homepi_swipe_hint')||'' }catch{}
    if(h.includes('s'))return
    const id=setTimeout(()=>{
      const el=mainTrack.current?.children[tab]?.querySelector('[data-subtrack]'); if(!el?.animate)return
      const b=el.style.transform
      el.animate([{transform:b},{transform:`${b} translateX(-40px)`},{transform:b}],{duration:900,easing:'ease-in-out'})
      try{ localStorage.setItem('homepi_swipe_hint', h+'s') }catch{}
    },700)
    return()=>clearTimeout(id)
  },[tab]) // eslint-disable-line react-hooks/exhaustive-deps

  // The nearest scrolling box under the finger: a vertical swipe changes tab only from its top or bottom edge,
  // so scrolling a long page never jumps to another tab
  function scrollBoxOf(el){
    for(let n=el;n&&!n.classList?.contains('hp-main');n=n.parentElement){
      const oy=getComputedStyle(n).overflowY
      if((oy==='auto'||oy==='scroll')&&n.scrollHeight>n.clientHeight+1)return n
    }
    return null
  }
  function onTouchStart(e){
    // A chart with a cursor (data-no-swipe) reads values under the finger; sliders keep their own gesture
    if(e.touches.length>1||e.target.closest?.('[data-no-swipe], input[type="range"], input[type="color"]')){ touch.current=null; return }
    // Floor plan in edit mode: dragging on the plan moves items; a swipe elsewhere on the tab (toolbar, panels) still navigates
    if(TABS[tab].id==='floorPlan'&&currentEditorMode==='edit'&&e.target.closest?.('canvas, svg')){ touch.current=null; return }
    const box=scrollBoxOf(e.target)
    touch.current={ x:e.touches[0].clientX, y:e.touches[0].clientY,
      atTop:!box||box.scrollTop<=0, atBottom:!box||box.scrollTop+box.clientHeight>=box.scrollHeight-1, drag:null, locked:false }
  }
  // The page follows the finger while it moves (v1.11.0): that is what tells a swipe is possible. Past the
  // first or last page it resists (rubber band). The transform is set on the element directly, then put back.
  function dragTarget(t0, axis, dir){
    const isEnergy=TABS[tab].id==='energy'
    if(axis==='x'){
      const sub=isEnergy?mainTrack.current?.children[tab]?.querySelector('[data-subtrack]'):null
      if(sub&&energySub+dir>=0&&energySub+dir<ENERGY_SUB_TABS.length)return { el:sub, axis, free:true }
      if(!navVertical)return { el:mainTrack.current, axis, free:tab+dir>=0&&tab+dir<TABS.length }
      return sub?{ el:sub, axis, free:false }:null
    }
    if(!navVertical||!(dir>0?t0.atBottom:t0.atTop))return null
    return { el:mainTrack.current, axis, free:tab+dir>=0&&tab+dir<TABS.length }
  }
  function onTouchMove(e){
    const t0=touch.current; if(!t0)return
    const dx=e.touches[0].clientX-t0.x, dy=e.touches[0].clientY-t0.y
    if(!t0.locked){
      if(Math.max(Math.abs(dx),Math.abs(dy))<12)return
      t0.locked=true
      const axis=Math.abs(dx)>Math.abs(dy)?'x':'y'
      const d=dragTarget(t0, axis, (axis==='x'?dx:dy)<0?1:-1)
      if(d&&d.el){ d.base=d.el.style.transform; d.trans=d.el.style.transition; d.el.style.transition='none'; t0.drag=d }
    }
    const d=t0.drag; if(!d)return
    const v=(d.axis==='x'?dx:dy)*(d.free?1:0.25)
    d.el.style.transform=`${d.base} translate${d.axis==='x'?'X':'Y'}(${v}px)`
  }
  function endDrag(t0){
    const d=t0?.drag; if(!d)return
    d.el.style.transition=d.trans; d.el.style.transform=d.base
  }
  function onTouchEnd(e){
    const t0=touch.current; touch.current=null
    if(!t0)return
    endDrag(t0)
    const dx=e.changedTouches[0].clientX-t0.x, dy=e.changedTouches[0].clientY-t0.y
    const isEnergy=TABS[tab].id==='energy'
    const r=applySwipe(swipeIntent({ dx, dy, navVertical, atTop:t0.atTop, atBottom:t0.atBottom }),
      { tab, sub:isEnergy?energySub:0, nTabs:TABS.length, nSubs:isEnergy?ENERGY_SUB_TABS.length:1, navVertical })
    if(r.tab===tab){ if(isEnergy&&r.sub!==energySub)setEnergySub(r.sub); return }
    // Entering Energy forwards lands on its first sub-tab, backwards on its last
    // (beside a sidebar the tabs move vertically: Energy keeps the sub-tab it was left on)
    if(TABS[r.tab].id==='energy'&&!navVertical)setEnergySub(r.tab>tab?0:ENERGY_SUB_TABS.length-1)
    setTab(r.tab)
  }

  return(
    <>
      <style>{CSS}</style>
      <div data-theme={theme} data-nav={navMode} className="hp-shell">

        <SidebarDesktop tabs={TABS} active={tab} onSelect={setTab} collapsed={sidebarCollapsed} onToggleCollapse={()=>setSidebarCollapsed(c=>!c)}/>
        <SidebarCompact tabs={TABS} active={tab} onSelect={setTab}/>

        <div style={{ flex:1, display:'flex', flexDirection:'column', minWidth:0, overflow:'hidden' }}>
          <Topbar current={current}/>

          <div className="hp-main" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={()=>{ endDrag(touch.current); touch.current=null }}
            style={{flex:1,overflow:'hidden',position:'relative'}}>
            {/* the tabs slide along the axis of the navigation: up/down beside a sidebar, left/right above the bottom bar */}
            {/* page rail beside a sidebar: the tabs are stacked vertically, a vertical swipe moves between them */}
            {/* rail of the main tabs beside a sidebar: their icons and colours, so it reads as "another subject",
                unlike the plain dots of the sub-tabs of one subject (Energy) */}
            {navVertical&&<div className="hp-pager v main" aria-hidden="true">{TABS.map((t2,i)=>(
              <b key={t2.id} className={i===tab?'on':''} style={{color:i===tab?t2.color:'var(--text3)',...(i===tab?{background:`color-mix(in srgb, ${t2.color} 22%, transparent)`,borderColor:t2.color}:{})}}>{t2.icon}</b>
            ))}</div>}
            <div ref={mainTrack} style={navVertical
              ?{display:'flex',flexDirection:'column',width:'100%',height:`${TABS.length*100}%`,transform:`translateY(-${tab*(100/TABS.length)}%)`,transition:'transform 0.28s var(--ease)'}
              :{display:'flex',width:`${TABS.length*100}%`,height:'100%',transform:`translateX(-${tab*(100/TABS.length)}%)`,transition:'transform 0.28s var(--ease)'}}>
              {TABS.map((t2,i)=>(
                <div key={t2.id} aria-hidden={i!==tab} style={navVertical
                  ?{width:'100%',height:`${100/TABS.length}%`,overflow:'hidden',flexShrink:0}
                  :{width:`${100/TABS.length}%`,height:'100%',overflow:'hidden',flexShrink:0}}>
                  {seen.has(i)&&<>
                  {/* {t2.id==='system'    &&<SystemTab/>} */}
                  {t2.id==='security'  &&<SecurityTab/>}
                  {t2.id==='energy'    &&<EnergyTab sub={energySub} onSub={setEnergySub}/>}
                  {t2.id==='sensors'   &&<SensorsTab/>}
                  {t2.id==='floorPlan' &&<FloorPlanTab/>}
                  {t2.id==='led'       &&<LedTab/>}
                  {t2.id==='devices'   &&<FleetTab/>}
                  {t2.id==='settings'  &&<SettingsTab/>}
                  </>}
                </div>
              ))}
            </div>
          </div>
        </div>

        <NavMobile tabs={TABS} active={tab} onSelect={setTab}/>
        <NewVersionBanner/>
      </div>
    </>
  )
}

export default function App(){
  return <StoreProvider><AppInner/></StoreProvider>
}

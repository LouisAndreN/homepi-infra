import { tr } from './i18n/tr.js'   // v1.80.0: translated texts
import { useChartTextK } from './hooks/usePhone.js'
import { startWatching, stopWatching } from './hooks/expenseFolder.js'
import { DemoBanner } from './components/DemoBanner.jsx'
import { PresentationBanner } from './components/PresentationBanner.jsx'
import { OfflineGate } from './components/OfflineGate.jsx'
import { useState, useRef, useEffect, useId } from 'react'
import { StoreProvider, useStore, useT, useTr } from './store/index.jsx'
// import { SystemTab }    from './tabs/SystemTab.jsx'
import { SecurityShield } from './components/SecurityShield.jsx'
import { SensorsTab }   from './tabs/SensorsTab.jsx'
import { EnergyTab, ENERGY_SUB_TABS } from './tabs/EnergyTab.jsx'
import { FloorPlanTab } from './tabs/FloorPlanTab.jsx'
import { FleetTab }     from './tabs/FleetTab.jsx'
import { LedTab }       from './tabs/LedTab.jsx'
import { SettingsTab }  from './tabs/SettingsTab.jsx'
import { currentEditorMode, useEditorMode } from './editorMode.js'
import { swipeIntent, applySwipe, mainAxisOf, wheelStep, keyIntent } from './swipe.js'
import { useFinePointer } from './hooks/useFinePointer.js'
import { useRoomFocus, setRoomFocus, onOpenSensors } from './roomFocus.js'
import { useRoutines } from './hooks/useRoutines.js'
import { RoutinesEditor } from './components/RoutinesEditor.jsx'
import { Modal } from './components/Modal.jsx'
import { PayPrompt } from './components/PayPrompt.jsx'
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
  /* viewport-fit=cover (index.html): the app draws under the system bars of a phone or tablet (Android's
     three-button bar, the status bar, a notch). The whole shell keeps out of them, in every orientation, so
     nothing (the main-tab pager at the bottom in landscape) ends up under a bar (v1.19.0) */
  /* height: the window's inner height measured in JS (useAppHeight, v1.22.0). 100dvh alone is wrong on Android
     after the app comes back from the background or is reloaded: it then includes the navigation bar */
  .hp-shell{ display:flex; height:min(var(--app-h, 100dvh), 100dvh); background:var(--bg); color:var(--text); box-sizing:border-box;
    padding:env(safe-area-inset-top,0px) max(env(safe-area-inset-right,0px), env(safe-area-inset-left,0px)) env(safe-area-inset-bottom,0px) max(env(safe-area-inset-right,0px), env(safe-area-inset-left,0px)); }
  /* the same inset on both sides (v1.31.0): a system bar or a camera on one side no longer pushes the pages off the middle of the screen */

  /* v1.13.0: no sidebar nor bottom bar. The top bar shows the tab you are on; the main-tab pager
     (MainPager) sits along the axis that changes it: data-nav = bottom (portrait) or compact/full (landscape) */
  .hp-topbar{ display:flex; }
  .hp-topbar-title{ position:absolute; left:50%; transform:translateX(-50%); pointer-events:none; white-space:nowrap;
    font-size:var(--fs-lg); font-weight:700; color:var(--text); }
  @media (max-width: 1000px){ .hp-topbar-title{ position:static; transform:none; flex:1; text-align:center; font-size:var(--fs-md); overflow:hidden; text-overflow:ellipsis; min-width:0; } }
  /* narrow screens: the brand and the release go, the tab's buttons keep their icon only, the live status
     its coloured dot (its text stays in the tooltip) */
  /* top-bar actions are icons only (v1.53.0): the name is in their tooltip and aria-label */
  .hp-act-label{ display:none; }
  @media (max-width: 640px){ .hp-topbar-brand, .hp-topbar-version{ display:none; } }
  /* v1.99.0: with the shield, six buttons share the bar of a phone */
  @media (max-width: 640px){ .hp-topbar{ gap:6px !important; padding:0 8px !important; } .hp-topbar button, .hp-topbar a{ padding-left:7px !important; padding-right:7px !important; } }
  @media (max-width: 480px){ .hp-status-text{ display:none; } }
  .hp-mainpager{ display:flex; align-items:center; justify-content:center; gap:8px; flex-shrink:0; }
  .hp-mainpager.v{ flex-direction:column; width:44px; }
  .hp-mainpager.h{ height:48px; }
  .hp-mainpager button{ display:flex; align-items:center; justify-content:center; width:26px; height:26px; padding:0; border-radius:13px;
    border:1.5px solid transparent; background:none; cursor:pointer; color:var(--text3); font-size:16px; transition:all .28s var(--ease); }
  .hp-mainpager button i{ display:block; width:10px; height:10px; border-radius:5px; background:var(--text3); opacity:.55; }
  .hp-mainpager button:hover i{ opacity:1; }
  .hp-mainpager button.on{ width:38px; height:38px; border-radius:19px; font-size:20px; }
  /* the tab reached: its name opens beside its icon in the pager, stays a moment, then folds back into the
     icon, towards the right (landscape column) or into its centre (portrait row) */
  .hp-mainpager button.on{ position:relative; overflow:visible; }
  .hp-mainpager .pill{ position:absolute; top:-1.5px; height:38px; display:flex; align-items:center; border-radius:19px; border:1.5px solid;
    background:inherit; white-space:nowrap; z-index:5; }
  .hp-mainpager.v .pill{ right:-1.5px; }
  .hp-mainpager.h .pill{ left:50%; transform:translateX(-50%); }
  .hp-mainpager .pill .name{ max-width:0; opacity:0; overflow:hidden; font-size:var(--fs-sm); font-weight:700; color:var(--text);
    transition:max-width .45s var(--ease), opacity .3s var(--ease), padding .45s var(--ease); }
  .hp-mainpager .pill.named .name, .hp-mainpager button.on:hover .pill .name{ max-width:180px; opacity:1; padding:0 4px 0 14px; }
  .hp-mainpager.h .pill.named .name, .hp-mainpager.h button.on:hover .pill .name{ padding:0 4px 0 14px; }
  .hp-mainpager .pill .ic{ width:35px; display:flex; justify-content:center; flex-shrink:0; }
  /* v1.92.0, mouse or trackpad: every tab named, in a bar along the bottom; the dots stay for touch screens */
  .hp-mainpager.labeled{ height:52px; gap:4px; padding:0 var(--sp-3); justify-content:center; overflow-x:auto; border-top:0.5px solid var(--border); }
  .hp-mainpager.labeled button, .hp-mainpager.labeled button.on{ width:auto; height:36px; padding:0 14px; gap:8px; border-radius:18px;
    font-size:var(--fs-sm); font-weight:600; color:var(--text2); flex-shrink:0; }
  .hp-mainpager.labeled button:hover{ background:var(--bg2); color:var(--text); }
  .hp-mainpager.labeled button.on{ color:var(--text); }
  .hp-mainpager.labeled .ic{ font-size:17px; line-height:1; }
  @media (max-width: 760px){ .hp-mainpager.labeled .lbl{ display:none; } }
  /* a mouse drag between tabs: no text selected on the way */
  .hp-dragging, .hp-dragging *{ user-select:none !important; -webkit-user-select:none !important; cursor:grabbing !important; }
`

// Navigation mode from the screen's orientation (not the window's: see the CSS above)
function navModeNow(){
  const t=window.screen?.orientation?.type
  const portrait=t?t.startsWith('portrait'):window.innerHeight>window.innerWidth
  return portrait?'bottom':window.innerWidth>=1024?'full':'compact'
}

// Order (v1.20.0): Energy first (the app opens on it), the floor plan, Sensors (the timeline), LED, devices;
// then Settings. v1.99.0: Security is a shield in the top bar (components/SecurityShield.jsx), no longer a tab
const TABS_META=[
  // {id:'system',   icon:'▣',color:'#378ADD'},
  {id:'energy',   icon:'◎',color:'#BA7517'},
  {id:'floorPlan',icon:'▦',color:'#7F77DD'},
  // Sensors = the Timeline (one panel per metric + the event strip)
  {id:'sensors',  icon:'◈',color:'#1D9E75'},
  {id:'led',      icon:'☀',color:'#F5A623'},
  {id:'devices',  icon:'◉',color:'#5BA8F5'},
  {id:'settings', icon:'⚙',color:'#8b90a8'},
]

// ─── Main-tab pager (v1.13.0): replaces the sidebars and the bottom bar ───────────────────
// Along the axis that changes the main tab: a column on the right in landscape (vertical swipe), a row at
// the bottom in portrait (horizontal swipe). Every tab is a dot; the one shown is its icon in its colour,
// so it reads as "the subject you are on", unlike the neutral named dots of a tab's own pages (Energy).
// On a change of tab its name opens beside the icon for a moment, then folds back into it (v1.15.0).
// The dots are buttons: with a mouse, where there is no swipe, a click goes to the tab.
// v1.92.0, labeled (mouse or trackpad): every tab shows its icon and its name, the one shown in its colour.
function MainPager({ tabs, active, onSelect, vertical, labeled }) {
  // after a change of tab, its name shows for a moment (not on the first load)
  const [named, setNamed] = useState(false)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    setNamed(true); const id = setTimeout(() => setNamed(false), 1400); return () => clearTimeout(id)
  }, [active])
  if (labeled) return (
    <nav aria-label={tr('Main tabs')} className="hp-mainpager h labeled">
      {tabs.map((t, i) => (
        <button key={t.id} onClick={() => onSelect(i)} aria-current={i === active ? 'page' : undefined} title={`${t.label} (${i + 1})`}
          className={`hp-focus-visible${i === active ? ' on' : ''}`}
          style={i === active ? { borderColor: t.color, background: `color-mix(in srgb, ${t.color} 18%, var(--bg))` } : undefined}>
          <span className="ic" style={{ color: t.color }} aria-hidden="true">{t.icon}</span><span className="lbl">{t.label}</span>
        </button>
      ))}
    </nav>
  )
  return (
    <nav aria-label={tr('Main tabs')} className={`hp-mainpager ${vertical ? 'v' : 'h'}`}>
      {tabs.map((t, i) => (
        <button key={t.id} onClick={() => onSelect(i)} aria-label={t.label} aria-current={i === active ? 'page' : undefined} title={t.label}
          className={`hp-focus-visible${i === active ? ' on' : ''}`}
          style={i === active ? { color: t.color, borderColor: 'transparent' } : undefined}>
          {i === active
            ? <span className={`pill${named ? ' named' : ''}`} style={{ borderColor: t.color, background: `color-mix(in srgb, ${t.color} 18%, var(--bg))` }}>
                <span className="name">{t.label}</span><span className="ic">{t.icon}</span>
              </span>
            : <i />}
        </button>
      ))}
    </nav>
  )
}


// ─── Logo: plain badge, no decorative gradient ────────────────────────
function Logo(){
  // v1.93.1: the app icon at 28 px (branding/mark-small.svg), drawn, not a font glyph: the mono "P" changed
  // with the fonts each device had. The tile stays dark in both themes, like the icon on a home screen.
  const g = useId()
  const s = { stroke:`url(#${g})`, strokeWidth:34, strokeLinecap:'round', strokeLinejoin:'round', fill:'none' }
  const via = { fill:'#0A0C11', stroke:'#2F8CFF', strokeWidth:12, r:17 }
  return (
    <svg viewBox="0 0 512 512" width={28} height={28} aria-hidden="true" style={{ flexShrink:0, display:'block' }}>
      <defs>
        <linearGradient id={g} x1="0" y1="230" x2="0" y2="400" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#EEF0F7"/><stop offset="0.55" stopColor="#4FA3FF"/><stop offset="1" stopColor="#2F8CFF"/>
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="112" fill="#0A0C11"/>
      <g transform="translate(0 -14) translate(256 256) scale(1.08) translate(-256 -256)">
        <path {...s} d="M148 318 V246 H112 L256 114 L400 246 H364 V318"/>
        <path {...s} d="M148 318 Q148 342 172 342 H180 Q204 342 204 366 V400"/>
        <path {...s} d="M364 318 Q364 342 340 342 H332 Q308 342 308 366 V400"/>
        <path {...s} d="M224 300 V236 Q224 206 254 206 H264 Q296 206 296 240 Q296 274 264 274 H248"/>
        <path {...s} d="M256 318 V415"/>
        <circle {...via} cx="204" cy="419"/><circle {...via} cx="308" cy="419"/><circle {...via} cx="256" cy="434"/>
      </g>
    </svg>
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
    <button onClick={() => { setBusy(true); hardRefresh() }} className="hp-focus-visible" title={tr('Reload the dashboard (latest version and data)')}
      aria-label={tr('Reload the dashboard')} style={{ display:'flex', alignItems:'center', gap:6, border:'0.5px solid var(--border)', background:'var(--bg2)',
        color:'var(--text2)', cursor:'pointer', borderRadius:'var(--r-sm)', padding:'4px 10px', fontSize:'var(--fs-xs)', fontWeight:600 }}>
      <span aria-hidden="true" style={{ display:'inline-block', fontSize:'var(--fs-md)', lineHeight:1, animation: busy ? 'spin 0.8s linear infinite' : 'none' }}>⟳</span>{label}
    </button>
  )
}

function NewVersionBanner(){
  const tr = useTr()
  if (!useNewVersion()) return null
  return (
    <div role="status" style={{ position:'fixed', left:'50%', bottom:'calc(58px + env(safe-area-inset-bottom, 0px))', transform:'translateX(-50%)', zIndex:900,
      display:'flex', alignItems:'center', gap:'var(--sp-3)', padding:'var(--sp-2) var(--sp-3)', borderRadius:'var(--r-md, 10px)',
      background:'var(--bg2)', border:'0.5px solid var(--accent-vivid)', boxShadow:'var(--shadow-3)', fontSize:'var(--fs-sm)' }}>
      <span>{tr('A new dashboard version is deployed (running {v}).', { v: APP_VERSION })}</span>
      <RefreshButton label={tr('Reload')}/>
    </div>
  )
}

// ─── Top bar: the tab you are on, the release, reload, sign out ───────────
// Routines (v1.47.0): in the top bar on every tab, beside the release; edited here, followed by every view
function RoutinesButton(){
  const tr = useTr()
  const [routines, setRoutines] = useRoutines()
  const [open, setOpen] = useState(false)
  const n = routines.filter(r => r.enabled !== false).length
  return (<>
    <button onClick={() => setOpen(true)} className="hp-focus-visible" aria-label={tr('Routines')} title={n ? tr('Routines ({n} declared)', { n }) : tr('Routines')}
      style={{ flexShrink:0, padding:'var(--sp-1) var(--sp-3)', borderRadius:'var(--r-sm)', fontSize:'var(--fs-xs)', fontWeight:600, border:'0.5px solid var(--border)', background:'var(--bg2)', color:'var(--text2)', cursor:'pointer' }}>
      <span aria-hidden="true">⏱</span><span className="hp-act-label"> {tr('Routines')}{n ? ` (${n})` : ''}</span></button>
    {open && createPortal(<Modal onClose={() => setOpen(false)}>
      <RoutinesEditor routines={routines} onSaved={d => setRoutines(d.routines || [])} onClose={() => setOpen(false)} />
    </Modal>, document.body)}
  </>)
}

// Sign out (v1.52.0): ends the Authelia session on the Pi, then the login page comes back. Authelia owns the
// session, so this only sends the browser to its logout page; it returns to the dashboard (rd), which redirects
// to the login. Two taps within 3 s, so a stray tap on the tablet does not cost a new 2FA login.
// The demo build (v1.86.0) has no Authelia and must not carry internal host names: import.meta.env is
// replaced at build time, so the URL and the button are dropped from the public bundle.
const DEMO_BUILD = import.meta.env.VITE_DEMO === '1'
const LOGOUT_URL = DEMO_BUILD ? '' : `https://auth.homepi.internal/logout?rd=${encodeURIComponent('https://homepi.internal/')}`
function LogoutButton(){
  const tr = useTr()
  const [armed, setArmed] = useState(false)
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 3000); return () => clearTimeout(t) }, [armed])
  return (
    <button onClick={() => armed ? window.location.assign(LOGOUT_URL) : setArmed(true)} className="hp-focus-visible"
      aria-label={armed ? tr('Tap again to sign out') : tr('Sign out')} title={armed ? tr('Tap again to sign out') : tr('Sign out of HomePi (Authelia)')}
      style={{ flexShrink:0, padding:'var(--sp-1) var(--sp-3)', borderRadius:'var(--r-sm)', fontSize:'var(--fs-xs)', fontWeight:600,
        border:`0.5px solid ${armed ? 'var(--danger)' : 'var(--border)'}`, background:'var(--bg2)',
        color: armed ? 'var(--danger)' : 'var(--text2)', cursor:'pointer', whiteSpace:'nowrap' }}>
      {/* drawn, not the ⏻ character (v1.55.0): Android and Windows fonts lack it and showed a rectangle */}
      <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" style={{ verticalAlign: '-2px' }}>
        <path d="M12 3v8" /><path d="M6.3 6.8a8 8 0 1 0 11.4 0" /></svg>
      <span className="hp-act-label"> {tr('Sign out')}</span>{armed && '?'}</button>
  )
}

// The tab's name; on the floor plan in landscape, "Floor Plan" and "Sensors" are also switches (v1.47.0): a tap on
// Sensors shows its history charts, on Floor Plan the plan with the cards alone. On the Sensors tab (portrait) its
// name toggles the history.
function TabName({ tab, active, onClick, style }){
  const Tag = onClick ? 'button' : 'span'
  return (
    <Tag onClick={onClick} className={onClick ? 'hp-focus-visible' : undefined} aria-pressed={onClick ? !!active : undefined}
      style={{ fontSize:'var(--fs-base)', color: active ? 'var(--text)' : 'var(--text2)', fontWeight: active ? 700 : 400, display:'flex', alignItems:'center', gap:6,
        background:'none', border:'none', padding:'2px 4px', borderRadius:'var(--r-sm)', cursor: onClick ? 'pointer' : 'default',
        borderBottom: active ? '2px solid currentColor' : '2px solid transparent', ...style }}>
      <span aria-hidden="true" style={{ color:tab.color }}>{tab.icon}</span>{tab.label}</Tag>
  )
}

function Topbar({ current, also }){
  const split = !!also
  return (
    <div className="hp-topbar" style={{
      height:'var(--header-h)', alignItems:'center', padding:'0 var(--sp-4)',
      borderBottom:'0.5px solid var(--border)', flexShrink:0, gap:'var(--sp-3)',
      background:'var(--bg)', position:'sticky', top:0, zIndex:20,
    }}>
      <Logo/>
      <div className="hp-topbar-brand" style={{ width:1, height:16, background:'var(--border)', marginLeft:2 }}/>
      {/* v1.56.0: names only, no switch (Sensors always shows its charts, the split is the middle) */}
      <TabName tab={current}/>
      {/* landscape floor plan in navigation (v1.34.0): Sensors shares the screen; its name stands over its half
          (v1.35.0), where its charts start */}
      {split&&<TabName tab={also} style={{ position:'absolute', left:'calc(var(--fp-split, 50%) + 1px + var(--sp-4))' }}/>}
      {/* places kept for the tab shown (v1.15.0): its status after its name, its actions beside the release
          and Reload; the tab fills them through a portal (EnergyTab: Live, Contract, NILM) */}
      <div id="hp-topbar-status" style={{ display:'flex', alignItems:'center', minWidth:0, overflow:'hidden' }}/>
      {/* the page's title (v1.31.0), in the middle of the screen; on a narrow screen between the status and the actions */}
      <div id="hp-topbar-title" className="hp-topbar-title"/>
      <div id="hp-topbar-actions" style={{ marginLeft:'auto', display:'flex', alignItems:'center', flexShrink:0 }}/>
      <SecurityShield/>
      <RoutinesButton/>
      <span className="hp-topbar-version" style={{ fontSize:'var(--fs-2xs)', color:'var(--text3)', fontFamily:'var(--mono)', whiteSpace:'nowrap' }} title={`Dashboard release · loaded bundle ${versionLabel()}`}>{APP_VERSION}</span>
      <RefreshButton/>
      {!DEMO_BUILD && <LogoutButton/>}
    </div>
  )
}

// Height of the app = window.innerHeight, kept in the CSS var --app-h (v1.22.0). Read again on every resize,
// rotation, return to the app (visibilitychange, pageshow) and a moment after each of them: Android reports
// the final size only once its system bars have settled.
function useAppHeight(){
  useEffect(()=>{
    const timers=[]
    const set=()=>document.documentElement.style.setProperty('--app-h',`${window.innerHeight}px`)
    const settle=()=>{ set(); requestAnimationFrame(set); timers.push(setTimeout(set,250),setTimeout(set,1000)) }
    const onVis=()=>{ if(document.visibilityState==='visible') settle() }
    settle()
    const evs=['resize','orientationchange','pageshow','focus']
    evs.forEach(e=>window.addEventListener(e,settle))
    document.addEventListener('visibilitychange',onVis)
    return ()=>{ evs.forEach(e=>window.removeEventListener(e,settle)); document.removeEventListener('visibilitychange',onVis); timers.forEach(clearTimeout) }
  },[])
}

// v1.80.0: the app remounted when the language changes, so every tr() text is read again
function ExpenseWatcher(){ useEffect(()=>{ startWatching(); return stopWatching },[]); return null }
function AppByLanguage(){ const { state } = useStore(); return <AppInner key={state.settings.language || 'en'}/> }

function AppInner(){
  useAppHeight()
  const{state,presenting}=useStore()
  const t=useT()
  // the tab shown survives a reload (the Reload button, v1.34.0): kept by id for this browser tab's session
  const[tab,setTab]=useState(()=>{try{const id=sessionStorage.getItem('homepi_tab');const i=TABS_META.filter(m=>!(navModeNow()!=='bottom'&&m.id==='sensors')).findIndex(m=>m.id===id);return i>=0?i:0}catch{return 0}})
  // Energy sub-tab (Overview, Week, Calendar, Per-device): here so that a swipe goes through them first
  // v1.67.0: the Energy chart shown (day, month, year) survives a reload, like the tab
  const[energySub,setEnergySub]=useState(()=>{try{const v=parseInt(sessionStorage.getItem('homepi_energy_sub'),10);return v>=0&&v<ENERGY_SUB_TABS.length?v:0}catch{return 0}})
  useEffect(()=>{ try{sessionStorage.setItem('homepi_energy_sub',String(energySub))}catch{} },[energySub])
  // A tab is mounted the first time it or a neighbour is shown, then kept: the neighbours must be there
  // for the page to show under the finger during a swipe (its queries do not run before)
  const touch=useRef(null)
  const mainTrack=useRef(null)
  // Orientation of the screen (navModeNow: the screen's, not the window's): 'bottom' = portrait
  const[navMode,setNavMode]=useState(navModeNow)
  useEffect(()=>{
    const on=()=>setNavMode(navModeNow())
    window.addEventListener('resize',on); screen.orientation?.addEventListener?.('change',on)
    return()=>{ window.removeEventListener('resize',on); screen.orientation?.removeEventListener?.('change',on) }
  },[])
  // v1.17.0: a horizontal swipe changes the main tab; in landscape a vertical one the tab's own pages
  // (swipe.js). v1.96.0: portrait too swipes the tabs horizontally, and its pages scroll freely.
  // The main tabs slide, and their pager sits, along mainAxis (mainY stays for a vertical axis, unused now).
  const landscape=navMode!=='bottom', mainAxis=mainAxisOf(landscape), mainY=mainAxis==='y'
  const editorMode=useEditorMode()
  // v1.92.0: a mouse or a trackpad: tabs named in a bar, wheel and drag move like a swipe, keys too
  const fine=useFinePointer()
  // v1.94.0: the chart text of Settings, smaller on a phone (hooks/usePhone.js)
  const chartK=useChartTextK()

  const theme=state.settings.theme==='auto'
    ?(window.matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light')
    :state.settings.theme

  // landscape (v1.33.0): the floor plan holds Sensors on its right, so Sensors is not a tab of its own there
  // The public demo has no LED strip, so its tab would only show an empty page (v1.93.7)
  const TABS=TABS_META.filter(m=>!(landscape&&m.id==='sensors')&&!(DEMO_BUILD&&m.id==='led')).map(m=>({...m,label:t.tabs[m.id]}))
  // v1.96.0: a room tapped on the plan in portrait opens Sensors on that room (roomFocus.js); in landscape
  // Sensors already sits beside the plan, and Sensors is not a tab there
  const roomFocus=useRoomFocus()
  const tabsRef=useRef(TABS); tabsRef.current=TABS
  useEffect(()=>onOpenSensors(()=>{ const i=tabsRef.current.findIndex(m=>m.id==='sensors'); if(i>=0)setTab(i) }),[])
  const current=TABS[tab]||TABS[0]
  // the tab shown stays the same across a rotation (Sensors in portrait -> the floor plan in landscape)
  const lastId=useRef(TABS[tab]?.id)
  useEffect(()=>{
    const i=TABS.findIndex(x=>x.id===lastId.current)
    const j=i>=0?i:TABS.findIndex(x=>x.id==='floorPlan')
    if(j>=0&&j!==tab)setTab(j)
  },[landscape]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{ if(TABS[tab]){ lastId.current=TABS[tab].id; try{sessionStorage.setItem('homepi_tab',TABS[tab].id)}catch{} } },[tab,landscape]) // eslint-disable-line react-hooks/exhaustive-deps
  // A tab is mounted the first time it or a neighbour is shown, then kept: the neighbours must be there
  // for the page to show under the finger during a swipe (its queries do not run before). Kept by id (v1.33.0).
  const[seen,setSeen]=useState(()=>new Set(['energy','floorPlan']))
  useEffect(()=>{ const ids=[tab-1,tab,tab+1].map(i=>TABS[i]?.id).filter(Boolean)
    setSeen(s=>ids.every(id=>s.has(id))?s:new Set([...s,...ids])) },[tab,landscape]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { document.documentElement.setAttribute('data-theme', theme) }, [theme])
  // v1.79.0: the page's language follows the setting (screen readers, fonts)
  useEffect(() => { document.documentElement.setAttribute('lang', state.settings.language || 'en') }, [state.settings.language])

  // First visit on an orientation: the pages nudge once along the axis that changes the main tab, then the
  // Energy pages along theirs, to show that they can be swiped (remembered per orientation on this device;
  // a new key in v1.17.0, the axes changed)
  useEffect(()=>{
    // homepi_swipe_hint3 (v1.96.0): the portrait axis changed, so the nudge shows once again
    const key='homepi_swipe_hint3', want=landscape?'l':'p'
    let seenHint=''; try{ seenHint=localStorage.getItem(key)||'' }catch{}
    if(seenHint.includes(want))return
    const id=setTimeout(()=>{
      const el=mainTrack.current; if(!el?.animate)return
      const b=el.style.transform, ax=mainY?'Y':'X'
      el.animate([{transform:b},{transform:`${b} translate${ax}(-40px)`},{transform:b}],{duration:900,easing:'ease-in-out'})
      try{ localStorage.setItem(key, seenHint+want) }catch{}
    },1500)
    return()=>clearTimeout(id)
  },[landscape]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{
    if(TABS[tab]?.id!=='energy')return
    let h=''; try{ h=localStorage.getItem('homepi_swipe_hint3')||'' }catch{}
    if(h.includes('s'))return
    const id=setTimeout(()=>{
      const el=mainTrack.current?.children[tab]?.querySelector('[data-subtrack]'); if(!el?.animate)return
      const b=el.style.transform
      el.animate([{transform:b},{transform:`${b} translateY(-40px)`},{transform:b}],{duration:900,easing:'ease-in-out'})
      try{ localStorage.setItem('homepi_swipe_hint3', h+'s') }catch{}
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
  // v1.92.0: one gesture, from a finger (touch events) or a mouse (pointer events): start, move, end
  function startGesture(x, y, target){
    // A chart with a cursor (data-no-swipe) reads values under the finger; sliders keep their own gesture
    if(target.closest?.('[data-no-swipe], input[type="range"], input[type="color"], input[type="text"]'))return null
    // Floor plan in edit mode: dragging on the plan moves items; a swipe elsewhere on the tab (toolbar, panels) still navigates
    if(TABS[tab].id==='floorPlan'&&currentEditorMode==='edit'&&target.closest?.('canvas, svg'))return null
    const box=scrollBoxOf(target)
    // v1.96.0: a row that scrolls sideways (a table, a chip list) keeps the horizontal swipe until its end,
    // as a long page keeps the vertical one
    const xb=scrollBoxXOf(target)
    return { x, y, atTop:!box||box.scrollTop<=0, atBottom:!box||box.scrollTop+box.clientHeight>=box.scrollHeight-1,
      atLeft:!xb||xb.scrollLeft<=0, atRight:!xb||xb.scrollLeft+xb.clientWidth>=xb.scrollWidth-1, drag:null, locked:false }
  }
  // The page follows the finger while it moves (v1.11.0): that is what tells a swipe is possible. Past the
  // first or last page it resists (rubber band). The transform is set on the element directly, then put back.
  function dragTarget(t0, axis, dir){
    // a vertical move counts only from the top or bottom of a page that scrolls (as swipeIntent)
    if(axis==='y'&&!(dir>0?t0.atBottom:t0.atTop))return null
    if(axis==='x'&&!(dir>0?t0.atRight:t0.atLeft))return null
    if(axis===mainAxis)return { el:mainTrack.current, axis, free:tab+dir>=0&&tab+dir<TABS.length }
    // the other axis: the tab's own pages (Energy in landscape), resisting past the first or last
    const sub=TABS[tab].id==='energy'?mainTrack.current?.children[tab]?.querySelector('[data-subtrack]'):null
    return sub?{ el:sub, axis, free:energySub+dir>=0&&energySub+dir<ENERGY_SUB_TABS.length }:null
  }
  // -> true once the gesture is a drag (past 12 px)
  function moveGesture(t0, x, y){
    const dx=x-t0.x, dy=y-t0.y
    if(!t0.locked){
      if(Math.max(Math.abs(dx),Math.abs(dy))<12)return false
      t0.locked=true
      const axis=Math.abs(dx)>Math.abs(dy)?'x':'y'
      const d=dragTarget(t0, axis, (axis==='x'?dx:dy)<0?1:-1)
      if(d&&d.el){ d.base=d.el.style.transform; d.trans=d.el.style.transition; d.el.style.transition='none'; t0.drag=d }
    }
    const d=t0.drag; if(!d)return true
    const v=(d.axis==='x'?dx:dy)*(d.free?1:0.25)
    d.el.style.transform=`${d.base} translate${d.axis==='x'?'X':'Y'}(${v}px)`
    return true
  }
  function endDrag(t0){
    const d=t0?.drag; if(!d)return
    d.el.style.transition=d.trans; d.el.style.transform=d.base
  }
  // a swipe, a wheel step or a key: the same intent, the same result
  function applyIntent(intent){
    if(!intent)return
    const isEnergy=TABS[tab].id==='energy'
    // Energy has pages of its own in landscape only (in portrait its charts share one screen)
    const pages=isEnergy&&landscape
    const r=applySwipe(intent, { tab, sub:pages?energySub:0, nTabs:TABS.length, nSubs:pages?ENERGY_SUB_TABS.length:1, mainAxis })
    if(r.tab===tab){ if(pages&&r.sub!==energySub)setEnergySub(r.sub); return }
    setTab(r.tab)   // a tab keeps the page it was left on
  }
  function endGesture(t0, x, y){
    if(!t0)return
    endDrag(t0)
    applyIntent(swipeIntent({ dx:x-t0.x, dy:y-t0.y, atTop:t0.atTop, atBottom:t0.atBottom, atLeft:t0.atLeft, atRight:t0.atRight }))
  }

  function onTouchStart(e){
    // a second finger (a pinch, v1.35.0) ends any swipe the first one started, page put back
    if(e.touches.length>1){ endDrag(touch.current); touch.current=null; return }
    touch.current=startGesture(e.touches[0].clientX, e.touches[0].clientY, e.target)
  }
  function onTouchMove(e){ if(touch.current)moveGesture(touch.current, e.touches[0].clientX, e.touches[0].clientY) }
  function onTouchEnd(e){
    const t0=touch.current; touch.current=null
    endGesture(t0, e.changedTouches[0].clientX, e.changedTouches[0].clientY)
  }

  // v1.92.0, mouse: press, drag, release = a swipe. Buttons, links and fields keep their click; after a drag the
  // click that the release would send is swallowed, so letting go over a button does not press it.
  const mouse=useRef(null), dragged=useRef(false)
  function onPointerDown(e){
    if(e.pointerType!=='mouse'||e.button!==0)return
    if(e.target.closest?.('button, a, input, select, textarea, label, [contenteditable="true"], [role="slider"], [role="dialog"]'))return
    mouse.current=startGesture(e.clientX, e.clientY, e.target)
    if(mouse.current)mouse.current.pid=e.pointerId
  }
  function onPointerMove(e){
    const t0=mouse.current; if(!t0||e.pointerId!==t0.pid)return
    const was=t0.locked
    if(moveGesture(t0, e.clientX, e.clientY)&&!was){
      // from here it is a drag: the page holds the pointer, and no text gets selected
      try{ e.currentTarget.setPointerCapture(e.pointerId) }catch{ /* pointer gone */ }
      try{ window.getSelection()?.removeAllRanges() }catch{ /* none */ }
      document.documentElement.classList.add('hp-dragging')
      dragged.current=true
    }
  }
  function onPointerEnd(e){
    const t0=mouse.current; if(!t0||e.pointerId!==t0.pid)return
    mouse.current=null
    document.documentElement.classList.remove('hp-dragging')
    try{ e.currentTarget.releasePointerCapture(e.pointerId) }catch{ /* released */ }
    // the click this release sends comes right away; any later click is a real one
    if(dragged.current)setTimeout(()=>{ dragged.current=false },0)
    if(e.type==='pointercancel'){ endDrag(t0); return }
    endGesture(t0, e.clientX, e.clientY)
  }
  function onClickCapture(e){
    if(dragged.current){ dragged.current=false; e.preventDefault(); e.stopPropagation() }
  }

  // v1.92.0, wheel and trackpad: one page per gesture (swipe.js wheelStep). Anything under the pointer that uses
  // the wheel itself (the day chart's zoom, the floor plan's) marks the event, and the gesture is left to it.
  const wheel=useRef(null)
  function scrollBoxXOf(el){
    for(let n=el;n&&!n.classList?.contains('hp-main');n=n.parentElement){
      const ox=getComputedStyle(n).overflowX
      if((ox==='auto'||ox==='scroll')&&n.scrollWidth>n.clientWidth+1)return n
    }
    return null
  }
  function onWheel(e){
    if(e.ctrlKey)return   // a pinch on a trackpad, or the browser's zoom
    const k=e.deltaMode===1?16:e.deltaMode===2?(window.innerHeight||800):1
    const box=scrollBoxOf(e.target)
    // a row that scrolls sideways keeps sideways wheel moves
    const dx=scrollBoxXOf(e.target)?0:e.deltaX*k
    const r=wheelStep(wheel.current, { dx, dy:e.deltaY*k, t:e.timeStamp||performance.now(), taken:e.defaultPrevented,
      atTop:!box||box.scrollTop<=0, atBottom:!box||box.scrollTop+box.clientHeight>=box.scrollHeight-1 })
    wheel.current=r.state
    applyIntent(r.intent)
  }

  // v1.92.0, keyboard: arrows along the two axes (as a swipe), PageUp/PageDown the tab's pages, 1-9 a tab.
  // Not while typing, in a dialog, or on the floor plan being edited (its keys move items).
  const keyRef=useRef(null)
  keyRef.current=e=>{
    if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey)return
    const el=e.target
    if(el?.closest?.('input, textarea, select, [contenteditable="true"], [role="slider"], [role="dialog"], [aria-modal="true"]'))return
    if(document.querySelector('[aria-modal="true"], [role="dialog"]'))return
    if(TABS[tab].id==='floorPlan'&&currentEditorMode==='edit')return
    if(/^[1-9]$/.test(e.key)){ const i=+e.key-1; if(i<TABS.length){ setTab(i); e.preventDefault() } return }
    const intent=keyIntent(e.key); if(!intent)return
    e.preventDefault()
    applyIntent(intent)
  }
  useEffect(()=>{
    const on=e=>keyRef.current(e)
    window.addEventListener('keydown',on); return()=>window.removeEventListener('keydown',on)
  },[])

  return(
    <>
      <style>{CSS}</style>
      {/* --chart-k: the chart text size chosen in Settings, for the HTML labels over the charts (v1.16.0) */}
      <div data-theme={theme} data-nav={navMode} className="hp-shell" style={{ '--chart-k': chartK }}>

        <div style={{ flex:1, display:'flex', flexDirection:'column', minWidth:0, overflow:'hidden' }}>
          {/* v1.78.0: on every screen while the data are samples */}
          <DemoBanner/>
          {/* v1.84.0: the single mode to show the dashboard: real system, money hidden */}
          <PresentationBanner/>
          <Topbar current={current} also={current.id==='floorPlan'&&landscape&&editorMode!=='edit'?{...TABS_META.find(m=>m.id==='sensors'),label:t.tabs.sensors}:null}/>
          {/* v1.77.0: no salary or bill prompts in presentation mode */}
          {!presenting && <PayPrompt/>}
          {/* v1.104.0: the expenses folder, watched on every page (hooks/expenseFolder.js) */}
          {!presenting && <ExpenseWatcher/>}
          <OfflineGate/>

          {/* the page and, along the axis that changes the main tab, its pager: a row at the bottom
              (horizontal swipe, both orientations since v1.96.0) */}
          <div className="hp-main" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={()=>{ endDrag(touch.current); touch.current=null }}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
            onClickCapture={onClickCapture} onWheel={onWheel}
            style={{flex:1,overflow:'hidden',display:'flex',flexDirection:mainY?'row':'column',minHeight:0}}>
            <div style={{flex:1,overflow:'hidden',position:'relative',minWidth:0,minHeight:0}}>
              {/* the tabs slide along the same axis: left/right */}
              <div ref={mainTrack} style={mainY
                ?{display:'flex',flexDirection:'column',width:'100%',height:`${TABS.length*100}%`,transform:`translateY(-${tab*(100/TABS.length)}%)`,transition:'transform 0.28s var(--ease)'}
                :{display:'flex',width:`${TABS.length*100}%`,height:'100%',transform:`translateX(-${tab*(100/TABS.length)}%)`,transition:'transform 0.28s var(--ease)'}}>
                {TABS.map((t2,i)=>(
                  <div key={t2.id} aria-hidden={i!==tab} style={mainY
                    ?{width:'100%',height:`${100/TABS.length}%`,overflow:'hidden',flexShrink:0}
                    :{width:`${100/TABS.length}%`,height:'100%',overflow:'hidden',flexShrink:0}}>
                    {seen.has(t2.id)&&<>
                    {/* {t2.id==='system'    &&<SystemTab/>} */}
                    {t2.id==='energy'    &&<EnergyTab sub={energySub} onSub={setEnergySub} layout={landscape?'tabs':'stack'} active={i===tab} pointer={fine?'fine':'touch'}/>}
                    {t2.id==='sensors'   &&<SensorsTab selKey={roomFocus} onClearSel={()=>setRoomFocus(null)}/>}
                    {t2.id==='floorPlan' &&<FloorPlanTab split={landscape}/>}
                    {t2.id==='led'       &&<LedTab/>}
                    {t2.id==='devices'   &&<FleetTab/>}
                    {t2.id==='settings'  &&<SettingsTab/>}
                    </>}
                  </div>
                ))}
              </div>
            </div>
            <MainPager tabs={TABS} active={tab} onSelect={setTab} vertical={mainY} labeled={fine&&!mainY}/>
          </div>
        </div>

        <NewVersionBanner/>
      </div>
    </>
  )
}

export default function App(){
  return <StoreProvider><AppByLanguage/></StoreProvider>
}

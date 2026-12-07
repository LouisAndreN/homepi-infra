import { translate, setLanguage } from '../i18n/tr.js'
import { isDemo } from '../demo/mode.js'
import { usePresentation, presentedMoney } from '../presentation.js'
import { setMoneyMasked } from '../money.js'
import { createContext, useContext, useReducer, useCallback, useEffect, useRef, useState, useMemo } from 'react'
import { getTranslations } from '../i18n/index.js'
import { API_BASE } from '../config.js'

const STORE_KEY = 'homepi_store_v3'

export const DEFAULT_CONTRACT = {
  id:'default', name:'TEPCO Standard B', validFrom:'2024-01-01', currency:'JPY',
  scope:{ type:'global', id:null },
  utilities:{
    electricity:{ enabled:true, standingChargePerDay:50,
      tiers:[
        {id:'t1',label:'Tier 1',from:0,  to:120, ratePerKwh:29.80},
        {id:'t2',label:'Tier 2',from:120,to:300, ratePerKwh:36.40},
        {id:'t3',label:'Tier 3',from:300,to:null,ratePerKwh:40.49},
      ],
      peakSchedule:[
        {label:'Peak',    from:9, to:23,multiplier:1.0 },
        {label:'Off-peak',from:23,to:9, multiplier:0.85},
      ],
    },
    water:{ enabled:false },   // v1.53.0: the bill (amount, every N months, a billing date), set in the contract
    gas:  { enabled:false },
  },
}

const DEFAULT_EDITOR = {
  snapEnabled:true, snapDist:15, showGrid:true, showMeasurements:true,
  measureUnit:'cm', defaultZoom:1.5, defaultWallThickness:10, defaultGridCm:20,
}

const DEFAULT_SETTINGS = {
  language:'en', theme:'dark', defaultTimeWindow:'h24', refreshInterval:15,
  chartText:1.3,   // size of the text in the charts (v1.16.0): 1 small .. 2 extra large, kept per device
  editor:DEFAULT_EDITOR,
}

function load() {
  try { const r=localStorage.getItem(STORE_KEY); return r?JSON.parse(r):null } catch { return null }
}
// the income (salary, bonuses: v1.60.0) is never cached in the browser, it stays on the Pi
// v1.78.0: in demo mode only the settings are saved; the real contracts kept in this browser stay as they were
function persist(s) { try {
  if(isDemo()){ const old=load()||{}; localStorage.setItem(STORE_KEY,JSON.stringify({...old,settings:s.settings})); return }
  localStorage.setItem(STORE_KEY,JSON.stringify({...s,contracts:{activeId:s.contracts.activeId,list:s.contracts.list}})) } catch {} }

const saved=load()
const savedContracts=isDemo()?null:saved?.contracts   // v1.78.0: the demo starts from its own contracts
const initialState={
  settings:{ ...DEFAULT_SETTINGS,...(saved?.settings||{}), editor:{...DEFAULT_EDITOR,...(saved?.settings?.editor||{})} },
  contracts:{
    activeId: savedContracts?.activeId||'default',
    list:     savedContracts?.list?.length ? savedContracts.list : [DEFAULT_CONTRACT],
    income:   null,   // read from the Pi only (null until then)
  },
}

function reducer(state,action){
  switch(action.type){
    case 'SET_SETTINGS_BULK':
      return {...state,settings:{...state.settings,...action.settings,editor:{...state.settings.editor,...(action.settings.editor||{})}}}
    case 'SET_SETTING':
      return {...state,settings:{...state.settings,[action.key]:action.value}}
    case 'SET_EDITOR_SETTING':
      return {...state,settings:{...state.settings,editor:{...state.settings.editor,[action.key]:action.value}}}
    case 'ADD_CONTRACT':{
      const c={...action.contract,id:`c-${Date.now()}`}
      return {...state,contracts:{...state.contracts,list:[...state.contracts.list,c]}}
    }
    case 'UPDATE_CONTRACT':
      return {...state,contracts:{...state.contracts,list:state.contracts.list.map(c=>c.id===action.contract.id?action.contract:c)}}
    case 'DELETE_CONTRACT':{
      const rest=state.contracts.list.filter(c=>c.id!==action.id)
      return {...state,contracts:{...state.contracts,list:rest,activeId:state.contracts.activeId===action.id?(rest[0]?.id||null):state.contracts.activeId}}
    }
    case 'SET_ACTIVE_CONTRACT':
      return {...state,contracts:{...state.contracts,activeId:action.id}}
    case 'SET_CONTRACTS':   // the Pi's copy (v1.54.0)
      return {...state,contracts:{activeId:action.contracts.activeId||action.contracts.list[0]?.id||null,list:action.contracts.list,income:action.contracts.income??state.contracts.income}}
    case 'SET_INCOME':      // salary and bonuses (v1.60.0)
      return {...state,contracts:{...state.contracts,income:action.income}}
    default: return state
  }
}

export const StoreContext = createContext(null)

export function StoreProvider({children}){
  const [state,dispatch]=useReducer(reducer,initialState)
  setLanguage(state.settings.language)   // v1.80.0: tr() anywhere follows the setting
  useEffect(()=>{ persist(state) },[state])

  // Contracts live on the Pi (v1.54.0, /api/admin/contracts), one copy for every device; localStorage keeps a
  // copy only for the first paint. On load the Pi's copy wins. If the Pi has none yet, this browser's contract
  // is sent once (it was the only copy), unless it is the untouched example (DEFAULT_CONTRACT), which is never
  // stored as if it were yours. Every change is then saved on the Pi; sync says where the shown copy comes from.
  const [sync,setSync]=useState({state:'loading',error:null})
  const pushNext=useRef(false)
  const putContracts=useCallback(c=>{
    setSync(s=>({...s,state:'saving'}))
    return fetch(`${API_BASE}/api/admin/contracts`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({activeId:c.activeId,list:c.list,...(c.income?{income:c.income}:{})})})   // no income sent before the Pi's was read: the Pi keeps its own
      .then(async r=>{ if(!r.ok) throw new Error(`HTTP ${r.status}${r.status===422?': '+((await r.json().catch(()=>null))?.detail?.[0]?.msg||'invalid'):''}`)
        const d=await r.json(); dispatch({type:'SET_CONTRACTS',contracts:d}); setSync({state:'pi',error:null}) })
      .catch(e=>setSync({state:'error',error:e.message}))
  },[])
  useEffect(()=>{
    let gone=false
    fetch(`${API_BASE}/api/admin/contracts`).then(r=>{ if(!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() }).then(d=>{
      if(gone) return
      if(d?.list?.length){ dispatch({type:'SET_CONTRACTS',contracts:d}); setSync({state:'pi',error:null}); return }
      if(d?.income) dispatch({type:'SET_INCOME',income:d.income})
      const local=initialState.contracts
      if(JSON.stringify(local.list)!==JSON.stringify([DEFAULT_CONTRACT])) putContracts(local)
      else setSync({state:'example',error:null})
    }).catch(e=>{ if(!gone) setSync({state:'error',error:e.message}) })
    return ()=>{ gone=true }
  },[putContracts])
  useEffect(()=>{ if(pushNext.current){ pushNext.current=false; putContracts(state.contracts) } },[state.contracts,putContracts])
  const mutate=a=>{ pushNext.current=true; dispatch(a) }

  const setSettingsBulk   = useCallback(s=>dispatch({type:'SET_SETTINGS_BULK',settings:s}),[])
  const setSetting        = useCallback((k,v)=>dispatch({type:'SET_SETTING',key:k,value:v}),[])
  const setEditorSetting  = useCallback((k,v)=>dispatch({type:'SET_EDITOR_SETTING',key:k,value:v}),[])
  const addContract       = useCallback(c=>mutate({type:'ADD_CONTRACT',contract:c}),[])          // eslint-disable-line react-hooks/exhaustive-deps
  const updateContract    = useCallback(c=>mutate({type:'UPDATE_CONTRACT',contract:c}),[])       // eslint-disable-line react-hooks/exhaustive-deps
  const deleteContract    = useCallback(id=>mutate({type:'DELETE_CONTRACT',id}),[])              // eslint-disable-line react-hooks/exhaustive-deps
  const setActiveContract = useCallback(id=>mutate({type:'SET_ACTIVE_CONTRACT',id}),[])
  const setIncome         = useCallback(income=>mutate({type:'SET_INCOME',income}),[])          // eslint-disable-line react-hooks/exhaustive-deps
  const realContract        = state.contracts.list.find(c=>c.id===state.contracts.activeId)||state.contracts.list[0]||DEFAULT_CONTRACT
  // v1.77.0: presentation mode (presentation.js); v1.84.0: the money is sample, every yen figure ¥••••
  const presenting        = usePresentation() && !isDemo()   // v1.78.0: the demo's data are not personal
  // v1.84.0: in presentation the money is the demo's sample (presentation.js), and every yen figure reads ¥•••• (money.js)
  const sample            = useMemo(() => presenting ? presentedMoney() : null, [presenting])
  setMoneyMasked(presenting)
  const activeContract    = presenting ? sample.contract : realContract

  return(
    <StoreContext.Provider value={{state,setSetting,setSettingsBulk,setEditorSetting,addContract,updateContract,deleteContract,setActiveContract,activeContract,contractSync:sync,income:presenting?sample.income:state.contracts.income,setIncome:presenting?(()=>{}):setIncome,presenting}}>
      {children}
    </StoreContext.Provider>
  )
}

export function useStore(){
  const ctx=useContext(StoreContext)
  if(!ctx)throw new Error('useStore outside StoreProvider')
  return ctx
}

// Reactive translation hook — re-renders automatically when language changes
// v1.79.0: tr('English text', vars) in the language of the settings (i18n/tr.js); English by default
export function useTr(){
  const lang=useContext(StoreContext)?.state?.settings?.language||'en'
  return useCallback((text,vars)=>translate(lang,text,vars),[lang])
}

export function useT(){
  const ctx=useContext(StoreContext)
  return getTranslations(ctx?.state?.settings?.language)
}

export function computeElecCost(kwhTotal,contract){
  const elec=contract?.utilities?.electricity
  if(!elec?.enabled)return 0
  let remaining=kwhTotal, cost=(elec.standingChargePerDay||0)*30
  for(const tier of (elec.tiers||[])){
    if(remaining<=0)break
    const cap=tier.to!=null?tier.to-tier.from:Infinity
    const used=Math.min(remaining,cap)
    cost+=used*tier.ratePerKwh
    remaining-=used
  }
  return cost
}

// Build cumulative cost curve for pricing chart
export function buildCostCurve(tiers,maxKwh=600){
  const pts=[]
  let totalCost=0,prev=0
  for(const tier of tiers){
    const end=Math.min(tier.to??maxKwh,maxKwh)
    pts.push({kwh:prev,cost:totalCost,rate:tier.ratePerKwh})
    totalCost+=(end-prev)*tier.ratePerKwh
    pts.push({kwh:end,cost:totalCost,rate:tier.ratePerKwh})
    prev=end
    if(prev>=maxKwh)break
  }
  return pts
}
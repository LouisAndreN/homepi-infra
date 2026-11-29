import { useState, useRef, useEffect } from 'react'
import { useEditorMode } from '../editorMode.js'
import { FloorPlanEditor } from '../editor/FloorPlanEditor.jsx'
import { useFlux, FLUX } from '../hooks/useInflux.js'
import { useT } from '../store/index.jsx'
import { SensorsTab } from './SensorsTab.jsx'

// Mirrors TIMELINE_RANGES of FloorPlanEditor.jsx; duplicated here because this file cannot
// import an internal, non-exported const of the editor. If you change the ranges
// there, remember to mirror them here too.
const RANGE_QUERY = {
  h24: { start: '-24h', every: '5m' },
  d7:  { start: '-7d',  every: '1h' },
  d30: { start: '-30d', every: '6h' },
}

// split (landscape, v1.33.0): the plan on the left, Sensors (the timeline) on the right
export function FloorPlanTab({ split = false }) {
  const t = useT()
  const [rangeKey, setRangeKey] = useState('h24')
  // shared with Sensors beside the plan (v1.34.0): the plan (zone colours edited show at once) and the zone picked
  const [plan, setPlan] = useState(null)
  const [zoneSel, setZoneSel] = useState(null)
  const mode = useEditorMode()
  const showSensors = split && mode !== 'edit'   // editing: the plan takes the whole screen
  // the limit between the plan and Sensors can be dragged (v1.36.0): the plan's share of the width, kept per
  // device; the plan refits and the charts follow their new width. The top bar's Sensors name follows it too.
  const [ratio, setRatio] = useState(() => { try { const v = parseFloat(localStorage.getItem('homepi_fp_split')); if (v >= 0.25 && v <= 0.8) return v; return localStorage.getItem('homepi_sensors_history') === '1' ? 1 / 3 : 2 / 3 } catch { return 2 / 3 } })
  useEffect(() => { try { localStorage.setItem('homepi_fp_split', String(ratio)) } catch { /* memory only */ } }, [ratio])
  useEffect(() => {
    document.documentElement.style.setProperty('--fp-split', showSensors ? `${ratio * 100}%` : '50%')
  }, [ratio, showSensors])
  const boxRef = useRef(null), drag = useRef(null)
  const onDividerDown = e => { drag.current = e.pointerId; try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* gone */ } }
  const onDividerMove = e => {
    if (drag.current !== e.pointerId) return
    const r = boxRef.current?.getBoundingClientRect(); if (!r?.width) return
    setRatio(Math.max(0.25, Math.min(0.8, (e.clientX - r.left) / r.width)))
  }
  const onDividerUp = e => { if (drag.current === e.pointerId) drag.current = null }
  const { start, every } = RANGE_QUERY[rangeKey] || RANGE_QUERY.h24

  // Live sensor data: the same queries as SensorsTab, so that the
  // detail panel opened by a click on the plan shows real values and
  // not an empty object (deviceReadings was never fed before).
  const allLast  = useFlux(FLUX.allLast(),  10000)


  const byDevice = {}
  for (const row of allLast.data ?? []) {
    if (!row.device_id || !row._field || !row._value) continue
    if (!byDevice[row.device_id]) byDevice[row.device_id] = {}
    byDevice[row.device_id][row._field] = row._value
  }

  return (
    <div ref={boxRef} style={{ display:'flex', flexDirection: split ? 'row' : 'column', height:'100%', overflow:'hidden' }}>
      <div style={{ flex: showSensors ? `0 0 ${ratio * 100}%` : 1, minWidth:0, minHeight:0, display:'flex', flexDirection:'column', overflow:'hidden' }}>
        <FloorPlanEditor deviceReadings={byDevice} onRangeChange={setRangeKey} onDb={setPlan} zoneSel={zoneSel} onZoneSel={setZoneSel}/>
      </div>
      {showSensors && <div style={{ flex:'0 0 12px', position:'relative', display:'flex', alignItems:'center', justifyContent:'center', background:'var(--bg)',
          borderLeft:'1px solid var(--border-strong)', borderRight:'1px solid var(--border)', zIndex:5 }}>
        <span aria-hidden="true" style={{ width:3, height:36, borderRadius:2, background:'var(--text3)', opacity:0.6 }} />
        {/* the grip is wider than drawn (v1.39.0): 16 px more on each side */}
        <div data-no-swipe role="separator" aria-orientation="vertical" aria-label="Resize the plan and Sensors" aria-valuenow={Math.round(ratio * 100)}
          onPointerDown={onDividerDown} onPointerMove={onDividerMove} onPointerUp={onDividerUp} onPointerCancel={onDividerUp}
          style={{ position:'absolute', top:0, bottom:0, left:-16, right:-16, cursor:'col-resize', touchAction:'none' }} />
      </div>}
      {showSensors && <div style={{ flex:1, minWidth:0, minHeight:0, display:'flex', flexDirection:'column', overflow:'hidden' }}>
        {/* History on: the charts need room, the limit goes to a third of the width; off: the plan takes two thirds (v1.43.0) */}
        <SensorsTab plan={plan} selKey={zoneSel} onHistory={h => setRatio(h ? 1 / 3 : 2 / 3)}/>
      </div>}
    </div>
  )
}

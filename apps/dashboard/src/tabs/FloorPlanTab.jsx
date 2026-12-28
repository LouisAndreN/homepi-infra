import { useState, useEffect } from 'react'
import { useEditorMode } from '../editorMode.js'
import { FloorPlanEditor } from '../editor/FloorPlanEditor.jsx'
import { useFlux, FLUX } from '../hooks/useInflux.js'
import { useT } from '../store/index.jsx'
import { SensorsTab } from './SensorsTab.jsx'
import { useRoomFocus, setRoomFocus } from '../roomFocus.js'
import { usePhone } from '../hooks/usePhone.js'
import { PhonePlan } from '../components/PhonePlan.jsx'

// Mirrors TIMELINE_RANGES of FloorPlanEditor.jsx; duplicated here because this file cannot
// import an internal, non-exported const of the editor. If you change the ranges
// there, remember to mirror them here too.
const RANGE_QUERY = {
  h24: { start: '-24h', every: '5m' },
  d7:  { start: '-7d',  every: '1h' },
  d30: { start: '-30d', every: '6h' },
}

// v1.101.0: a phone consults the plan (PhonePlan: values and trends in each room), it never edits it
export function FloorPlanTab({ split = false }) {
  return usePhone() ? <PhoneFloorPlan split={split} /> : <EditableFloorPlan split={split} />
}

function PhoneFloorPlan({ split }) {
  const [plan, setPlan] = useState(null), sel = useRoomFocus()
  useEffect(() => { document.documentElement.style.setProperty('--fp-split', '50%') }, [])
  return (
    <div style={{ display:'flex', height:'100%', overflow:'hidden' }}>
      <div style={{ flex:1, minWidth:0 }}><PhonePlan onPlan={setPlan} sel={sel} onPick={key => setRoomFocus(key, { open: !split })}/></div>
      {split && <div style={{ flex:1, minWidth:0, minHeight:0, borderLeft:'1px solid var(--border-strong)', display:'flex', flexDirection:'column', overflow:'hidden' }}>
        <SensorsTab plan={plan} selKey={sel} onClearSel={() => setRoomFocus(null)}/>
      </div>}
    </div>
  )
}

// split (landscape, v1.33.0): the plan on the left, Sensors (the timeline) on the right
function EditableFloorPlan({ split = false }) {
  const t = useT()
  const [rangeKey, setRangeKey] = useState('h24')
  // shared with Sensors beside the plan (v1.34.0): the plan (zone colours edited show at once) and the zone picked.
  // v1.96.0: the zone picked is shared app-wide (roomFocus.js); in portrait, where Sensors is its own tab, a tap
  // on a room opens Sensors on that room
  const [plan, setPlan] = useState(null)
  const zoneSel = useRoomFocus()
  const pickZone = key => setRoomFocus(key, { open: !split })
  const mode = useEditorMode()
  const showSensors = split && mode !== 'edit'   // editing: the plan takes the whole screen
  // the limit between the plan and Sensors (v1.56.0): the middle, always; Sensors always shows its charts
  const ratio = 1 / 2
  useEffect(() => {
    document.documentElement.style.setProperty('--fp-split', showSensors ? `${ratio * 100}%` : '50%')
  }, [ratio, showSensors])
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
    <div style={{ display:'flex', flexDirection: split ? 'row' : 'column', height:'100%', overflow:'hidden' }}>
      <div style={{ flex: showSensors ? `0 0 ${ratio * 100}%` : 1, minWidth:0, minHeight:0, display:'flex', flexDirection:'column', overflow:'hidden' }}>
        <FloorPlanEditor deviceReadings={byDevice} onRangeChange={setRangeKey} onDb={setPlan} zoneSel={zoneSel} onZoneSel={pickZone}/>
      </div>
      {showSensors && <div aria-hidden="true" style={{ flex:'0 0 1px', background:'var(--border-strong)' }} />}
      {showSensors && <div style={{ flex:1, minWidth:0, minHeight:0, display:'flex', flexDirection:'column', overflow:'hidden' }}>
        <SensorsTab plan={plan} selKey={zoneSel} onClearSel={() => setRoomFocus(null)}/>
      </div>}
    </div>
  )
}

import { RoomTimeline } from '../components/RoomTimeline.jsx'

// Sensors: the Timeline (moved from Energy in v1.6.0). One panel per room metric (v1.58.0: no power panel) on one
// shared time axis, one line per room, the event strip at the bottom. The gauges and per-device cards that were here are gone:
// the floor plan and the Devices tab already show the latest values per sensor.
// selKey: the room picked on the plan, or null; onClearSel (v1.96.0): back to every room
export function SensorsTab({ plan = null, selKey = null, onClearSel = null }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <RoomTimeline plan={plan} selKey={selKey} onClearSel={onClearSel} />
    </div>
  )
}

import { RoomTimeline } from '../components/RoomTimeline.jsx'
import { RoomsToday } from '../components/RoomsToday.jsx'
import { usePhone } from '../hooks/usePhone.js'

// Sensors: the Timeline (moved from Energy in v1.6.0). One panel per room metric (v1.58.0: no power panel) on one
// shared time axis, one line per room, the event strip at the bottom. The gauges and per-device cards that were here are gone:
// the floor plan and the Devices tab already show the latest values per sensor.
// v1.99.0: on a phone, no history: today's values by room instead (RoomsToday)
// selKey: the room picked on the plan, or null; onClearSel (v1.96.0): back to every room
export function SensorsTab({ plan = null, selKey = null, onClearSel = null }) {
  const Page = usePhone() ? RoomsToday : RoomTimeline
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <Page plan={plan} selKey={selKey} onClearSel={onClearSel} />
    </div>
  )
}

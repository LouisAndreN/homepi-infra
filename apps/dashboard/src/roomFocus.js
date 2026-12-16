// The room picked on the floor plan (its zoneKey), shared with Sensors (v1.96.0). In landscape Sensors sits
// beside the plan; in portrait it is its own tab, so a tap on a room there also asks App.jsx to open it.
import { useEffect, useState } from 'react'
export let currentRoomFocus = null
const listeners = new Set(), openers = new Set()
// open: also go to the Sensors tab (portrait); only when a room is picked, never when the pick is cleared
export const setRoomFocus = (key, { open = false } = {}) => {
  currentRoomFocus = key
  // told after the render that changed it (a setState during another component's render is refused)
  queueMicrotask(() => {
    listeners.forEach(f => f(key))
    if (open && key != null) openers.forEach(f => f())
  })
}
export function useRoomFocus() {
  const [k, setK] = useState(currentRoomFocus)
  useEffect(() => { listeners.add(setK); setK(currentRoomFocus); return () => listeners.delete(setK) }, [])
  return k
}
// App.jsx: what to do when a room asks for Sensors
export function onOpenSensors(fn) { openers.add(fn); return () => openers.delete(fn) }

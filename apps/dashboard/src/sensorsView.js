// Sensors with or without its history charts (v1.47.0), shared by the top bar (a tap on "Sensors" shows the
// history, on "Floor Plan" the cards alone), the floor plan tab (the split follows it) and the Sensors view.
// Kept per device.
import { useEffect, useState } from 'react'
let history = (() => { try { return localStorage.getItem('homepi_sensors_history') === '1' } catch { return false } })()
const listeners = new Set()
export function setSensorsHistory(h) {
  history = !!h
  try { localStorage.setItem('homepi_sensors_history', history ? '1' : '0') } catch { /* memory only */ }
  listeners.forEach(f => f(history))
}
export function useSensorsHistory() {
  const [h, setH] = useState(history)
  useEffect(() => { listeners.add(setH); setH(history); return () => listeners.delete(setH) }, [])
  return [h, setSensorsHistory]
}

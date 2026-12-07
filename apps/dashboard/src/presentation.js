// Presentation mode (v1.77.0, single mode to show the dashboard since v1.84.0): this device shows the real system to
// others (an interview), the money hidden. Kept per device (localStorage), applied in the store (store/index.jsx):
// every yen figure reads ¥•••• (money.js), and the money behind the charts in yen (salary, bonuses, account, rent,
// subscriptions, tariffs, bills) is the demo's sample contract and income, so the layout stays whole and no bar is
// proportional to a real amount. Energy in kWh, the sensors, the system and security stay real; the home location,
// the contract editor and the prompts are hidden. A band says so on every screen. Nothing is changed on the Pi: only what this device shows. Leaving it asks for this device's
// offline-copy unlock (Android's prompt or the PIN), so a slip during a screen share cannot reveal anything.
import { useEffect, useState } from 'react'
import { demoContracts } from './demo/data.js'

const KEY = 'homepi_presentation', EVT = 'homepi-presentation'
export function isPresenting() { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
export function setPresenting(on) {
  try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY) } catch {}
  window.dispatchEvent(new Event(EVT))
}
export function usePresentation() {
  const [on, setOn] = useState(isPresenting)
  useEffect(() => {
    const f = () => setOn(isPresenting())
    window.addEventListener(EVT, f); window.addEventListener('storage', f)
    return () => { window.removeEventListener(EVT, f); window.removeEventListener('storage', f) }
  }, [])
  return on
}
// The money as shown in presentation mode (v1.84.0): the demo's sample contract and income, never the real ones
export function presentedMoney(now = Date.now()) {
  const d = demoContracts(now)
  return { contract: d.list[0], income: d.income }
}

// Presentation mode (v1.77.0): this device shows the dashboard to others (an interview) with the personal data
// hidden. Kept per device (localStorage), applied in the store (store/index.jsx): the screens get no income
// (salary, bonuses, account, savings) and a contract without the rent and the subscriptions, so every chart and
// figure built on them disappears or stays on the utilities; the home location, the contract editor and the
// prompts are hidden. Nothing is changed on the Pi: only what this device shows. Leaving it asks for this device's
// offline-copy unlock (Android's prompt or the PIN), so a slip during a screen share cannot reveal anything.
import { useEffect, useState } from 'react'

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
// The contract as shown in presentation mode: no rent, no subscriptions (the utilities stay)
export function presentedContract(c) {
  if (!c) return c
  return { ...c, utilities: { ...c.utilities, rent: { ...(c.utilities?.rent || {}), enabled: false } }, subscriptions: [] }
}

import { useEffect, useState } from 'react'

// A mouse or a trackpad is the main pointer (v1.92.0): the desktop layout of the navigation (named tabs,
// named pages that can be clicked). Follows the device: a tablet with a mouse plugged in switches too.
const QUERY = '(hover: hover) and (pointer: fine)'

export function finePointerNow() {
  try { return window.matchMedia(QUERY).matches } catch { return false }
}

export function useFinePointer() {
  const [fine, setFine] = useState(finePointerNow)
  useEffect(() => {
    let mq; try { mq = window.matchMedia(QUERY) } catch { return }
    const on = () => setFine(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return fine
}

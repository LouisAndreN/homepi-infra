import { useEffect, useState } from 'react'
import { useStore } from '../store/index.jsx'

// A phone (v1.94.0): the shorter side of the screen under PHONE_MAX CSS px, in either orientation. The same
// limit as the phone type scale in styles/tokens.css. Tablets and computers keep the sizes of Settings.
export const PHONE_MAX = 600
// On a phone the chart text of Settings is drawn smaller: its default (1.3) suits a tablet held at arm's length
export const PHONE_CHART_K = 0.75

export const isPhone = (w, h) => Math.min(w, h) < PHONE_MAX
const phoneNow = () => typeof window !== 'undefined' && isPhone(window.innerWidth, window.innerHeight)

export function usePhone() {
  const [phone, setPhone] = useState(phoneNow)
  useEffect(() => {
    const update = () => setPhone(phoneNow())
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return phone
}

// The chart text size to draw with: the one of Settings, smaller on a phone
export function useChartTextK() {
  const k = useStore().state.settings.chartText ?? 1.3
  return usePhone() ? k * PHONE_CHART_K : k
}

import { useEffect, useState } from 'react'
import { API_BASE } from '../config.js'

// Declared routines, one copy for the whole app (v1.47.0): the Routines button in the top bar edits them, and
// every view that draws them (the day chart, the Sensors event strip) follows at once. Read once from the Pi.
let current = null
let loading = null
const listeners = new Set()
const publish = r => { current = r; listeners.forEach(f => f(r)) }
function load() {
  if (!loading) loading = fetch(`${API_BASE}/api/admin/routines`).then(r => r.ok ? r.json() : null)
    .then(d => publish(d?.routines || [])).catch(() => { loading = null })
  return loading
}

export function useRoutines() {
  const [routines, setLocal] = useState(current || [])
  useEffect(() => { listeners.add(setLocal); if (current) setLocal(current); else load(); return () => listeners.delete(setLocal) }, [])
  return [routines, publish]
}

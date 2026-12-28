import { useEffect, useState } from 'react'

// The floor plan, read only (v1.101.0): from the Pi, again every minute; when the Pi cannot be reached, the copy the
// floor plan keeps on this device (same key as editor/FloorPlanEditor.jsx). given: the plan when the caller has it.
const LOCAL_KEY = 'homepi_fpdb_v5'
const local = () => { try { return JSON.parse(localStorage.getItem(LOCAL_KEY)) || null } catch { return null } }

export function useFloorPlan(given = null) {
  const [plan, setPlan] = useState(local)
  useEffect(() => {
    if (given) return
    const get = () => fetch('/api/admin/floorplans').then(r => r.ok ? r.json() : null).then(p => {
      if (!p?.buildings) return
      setPlan(p); try { localStorage.setItem(LOCAL_KEY, JSON.stringify(p)) } catch { /* storage full: the next read comes from the Pi */ }
    }).catch(() => {})
    get(); const t = setInterval(get, 60000); return () => clearInterval(t)
  }, [!!given]) // eslint-disable-line react-hooks/exhaustive-deps
  return given || plan
}

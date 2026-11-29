// The floor plan editor's mode ('navigate' or 'edit'), read outside the editor: App.jsx lets a swipe through
// only in navigation, and (v1.34.0) shows Sensors beside the plan in landscape only in navigation.
import { useEffect, useState } from 'react'
export let currentEditorMode = 'navigate'
const listeners = new Set()
export const setEditorMode = m => {
  if (m === currentEditorMode) return
  currentEditorMode = m
  // told after the render that changed it (a setState during another component's render is refused)
  queueMicrotask(() => listeners.forEach(f => f(m)))
}
export function useEditorMode() {
  const [m, setM] = useState(currentEditorMode)
  useEffect(() => { listeners.add(setM); setM(currentEditorMode); return () => listeners.delete(setM) }, [])
  return m
}
// Demo mode (v1.78.0): the dashboard on sample data, apart from the real system. On when this device asked for it
// (Settings › Demo, kept in localStorage) or when the bundle is built for the public demo (VITE_DEMO=1, `npm run
// build:demo`, which cannot leave it). Entering or leaving reloads the page, so every screen reads again from the
// right source.
const KEY = 'homepi_demo'
export const demoBuild = import.meta.env?.VITE_DEMO === '1'
export function isDemo() { if (demoBuild) return true; try { return localStorage.getItem(KEY) === '1' } catch { return false } }
export function enterDemo() { try { localStorage.setItem(KEY, '1') } catch {} location.reload() }
export function leaveDemo() { if (demoBuild) return; try { localStorage.removeItem(KEY) } catch {} location.reload() }

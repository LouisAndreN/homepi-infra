// Demo (v1.78.0): the dashboard on sample data, apart from the real system. Since v1.84.0 only in the bundle built
// for the public demo (VITE_DEMO=1, `npm run build:demo`), a separate app on its own address: the personal dashboard
// has a single mode to show to others, the presentation mode (presentation.js), and no demo switch.
export const demoBuild = import.meta.env?.VITE_DEMO === '1'
export function isDemo() { return demoBuild }
// a device that entered the in-app demo before v1.84.0 leaves it for good
if (!demoBuild) { try { localStorage.removeItem('homepi_demo') } catch {} }

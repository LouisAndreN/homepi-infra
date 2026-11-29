// Swipe decision (v1.10.0), pure so it can be tested without a browser. App.jsx applies the result.
// The axis follows the main navigation:
//   navVertical (sidebar, ≥768 px): vertical swipe = main tab, horizontal swipe = sub-tab only
//   bottom bar (<768 px):           horizontal swipe = sub-tab, then main tab past the first/last sub-tab
// A vertical swipe changes tab only from the top (finger down -> previous) or bottom (finger up -> next)
// of the scrolling page, so scrolling never jumps to another tab.
export const SWIPE_X = 65, SWIPE_Y = 90

// -> { axis: 'x', dir } | { axis: 'y', dir } | null ; dir +1 = next, -1 = previous
export function swipeIntent({ dx, dy, navVertical, atTop = true, atBottom = true }) {
  if (Math.abs(dx) > SWIPE_X && Math.abs(dx) > 1.5 * Math.abs(dy)) return { axis: 'x', dir: dx < 0 ? 1 : -1 }
  if (navVertical && Math.abs(dy) > SWIPE_Y && Math.abs(dy) > 2 * Math.abs(dx)) {
    if (dy < 0 && atBottom) return { axis: 'y', dir: 1 }
    if (dy > 0 && atTop) return { axis: 'y', dir: -1 }
  }
  return null
}

// -> { tab, sub } after the swipe (unchanged when it goes nowhere)
export function applySwipe(intent, { tab, sub, nTabs, nSubs, navVertical }) {
  if (!intent) return { tab, sub }
  const { axis, dir } = intent
  if (axis === 'x' && nSubs > 1 && sub + dir >= 0 && sub + dir < nSubs) return { tab, sub: sub + dir }
  if (axis === 'x' && navVertical) return { tab, sub }
  const nt = Math.max(0, Math.min(nTabs - 1, tab + dir))
  return { tab: nt, sub: nt === tab ? sub : null } // null: the new tab picks its own entry sub-tab
}

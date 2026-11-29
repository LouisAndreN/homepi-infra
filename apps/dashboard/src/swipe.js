// Swipe decision, pure so it can be tested without a browser. App.jsx applies the result.
// v1.17.0: each axis has one job, and it depends on the orientation of the screen:
//   landscape: horizontal swipe = main tab (Energy, Sensors...), vertical swipe = the tab's own pages (Day, Month, Year)
//   portrait:  vertical swipe = main tab, horizontal swipe = the tab's own pages, when it has some
// A swipe never goes from the last page of a tab to the next tab: the two axes stay separate.
// A vertical swipe counts only from the top (finger down -> previous) or bottom (finger up -> next) of a page
// that scrolls, so scrolling never jumps to another page.
export const SWIPE_X = 65, SWIPE_Y = 90

// -> { axis: 'x' | 'y', dir } | null ; dir +1 = next, -1 = previous
export function swipeIntent({ dx, dy, atTop = true, atBottom = true }) {
  if (Math.abs(dx) > SWIPE_X && Math.abs(dx) > 1.5 * Math.abs(dy)) return { axis: 'x', dir: dx < 0 ? 1 : -1 }
  if (Math.abs(dy) > SWIPE_Y && Math.abs(dy) > 2 * Math.abs(dx)) {
    if (dy < 0 && atBottom) return { axis: 'y', dir: 1 }
    if (dy > 0 && atTop) return { axis: 'y', dir: -1 }
  }
  return null
}

// mainAxis: the axis that changes the main tab ('x' in landscape, 'y' in portrait)
// -> { tab, sub } after the swipe; sub null when the tab changed (the new tab keeps its own page)
export function applySwipe(intent, { tab, sub, nTabs, nSubs, mainAxis }) {
  if (!intent) return { tab, sub }
  const { axis, dir } = intent
  if (axis === mainAxis) {
    const nt = Math.max(0, Math.min(nTabs - 1, tab + dir))
    return { tab: nt, sub: nt === tab ? sub : null }
  }
  if (nSubs > 1) return { tab, sub: Math.max(0, Math.min(nSubs - 1, sub + dir)) }
  return { tab, sub }
}

export const mainAxisOf = landscape => landscape ? 'x' : 'y'

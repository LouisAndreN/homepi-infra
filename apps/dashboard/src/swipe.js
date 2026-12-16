// Swipe decision, pure so it can be tested without a browser. App.jsx applies the result.
// v1.17.0: each axis has one job:
//   horizontal swipe = main tab (Energy, Sensors...), in every orientation (v1.96.0; until then portrait used
//     the vertical swipe, which fought with scrolling the long pages of a phone)
//   vertical swipe = the tab's own pages (Day, Month, Year) in landscape; in portrait it only scrolls
// A swipe never goes from the last page of a tab to the next tab: the two axes stay separate.
// A vertical swipe counts only from the top (finger down -> previous) or bottom (finger up -> next) of a page
// that scrolls, so scrolling never jumps to another page.
export const SWIPE_X = 65, SWIPE_Y = 90

// -> { axis: 'x' | 'y', dir } | null ; dir +1 = next, -1 = previous
// atLeft/atRight (v1.96.0): a row that scrolls sideways under the finger keeps the swipe until its end
export function swipeIntent({ dx, dy, atTop = true, atBottom = true, atLeft = true, atRight = true }) {
  if (Math.abs(dx) > SWIPE_X && Math.abs(dx) > 1.5 * Math.abs(dy)) {
    if (dx < 0 && atRight) return { axis: 'x', dir: 1 }
    if (dx > 0 && atLeft) return { axis: 'x', dir: -1 }
    return null
  }
  if (Math.abs(dy) > SWIPE_Y && Math.abs(dy) > 2 * Math.abs(dx)) {
    if (dy < 0 && atBottom) return { axis: 'y', dir: 1 }
    if (dy > 0 && atTop) return { axis: 'y', dir: -1 }
  }
  return null
}

// mainAxis: the axis that changes the main tab ('x', see mainAxisOf)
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

// v1.96.0: 'x' in both orientations. Kept as a function so the axis stays one decision in one place.
export const mainAxisOf = () => 'x'

// ─── Mouse wheel and trackpad (v1.92.0): the same intents as a swipe, from a wheel gesture ────────────────
// A gesture is a run of wheel events less than WHEEL_GAP ms apart (a trackpad's inertia included). It moves one
// page at most: after its step, or once something under the pointer used the wheel (a chart's zoom, a page that
// scrolled), the rest of the gesture is ignored. Along y it counts only if the page under the pointer was
// already at that edge when the gesture began, so scrolling to the end of a long page never jumps further.
// dx/dy in pixels, as the wheel event gives them (deltaY > 0 = down = next).
export const WHEEL_STEP = 40, WHEEL_GAP = 220

// state: null at first, then what this returns -> { state, intent }
export function wheelStep(state, { dx = 0, dy = 0, t, atTop = true, atBottom = true, taken = false }) {
  const fresh = !state || t - state.t > WHEEL_GAP
  const s = fresh ? { t, ax: 0, ay: 0, top: atTop, bottom: atBottom, done: false } : { ...state, t }
  if (taken) s.done = true
  if (s.done) return { state: s, intent: null }
  s.ax += dx; s.ay += dy
  let intent = null
  if (Math.abs(s.ay) >= WHEEL_STEP && Math.abs(s.ay) > Math.abs(s.ax)) {
    const dir = s.ay > 0 ? 1 : -1
    if (dir > 0 ? s.bottom : s.top) intent = { axis: 'y', dir }
    else s.done = true   // the page scrolls this way: the whole gesture belongs to it
  } else if (Math.abs(s.ax) >= WHEEL_STEP && Math.abs(s.ax) > Math.abs(s.ay)) {
    intent = { axis: 'x', dir: s.ax > 0 ? 1 : -1 }
  }
  if (intent) s.done = true
  return { state: s, intent }
}

// Keyboard (v1.92.0): arrows along the same two axes; PageUp/PageDown move the tab's own pages too
const KEYS = { ArrowRight: ['x', 1], ArrowLeft: ['x', -1], ArrowDown: ['y', 1], ArrowUp: ['y', -1], PageDown: ['y', 1], PageUp: ['y', -1] }
export function keyIntent(key) {
  const k = KEYS[key]
  return k ? { axis: k[0], dir: k[1] } : null
}

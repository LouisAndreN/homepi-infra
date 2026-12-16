import { swipeIntent, applySwipe, mainAxisOf, wheelStep, keyIntent } from '../src/swipe.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// intent
ok(eq(swipeIntent({ dx: -100, dy: 10 }), { axis: 'x', dir: 1 }), 'left swipe = next along x')
ok(eq(swipeIntent({ dx: 100, dy: 10 }), { axis: 'x', dir: -1 }), 'right swipe = previous along x')
ok(swipeIntent({ dx: 40, dy: 5 }) === null, 'short swipe ignored')
ok(swipeIntent({ dx: 80, dy: 70 }) === null, 'diagonal ignored')
ok(eq(swipeIntent({ dx: 5, dy: -150 }), { axis: 'y', dir: 1 }), 'finger up = next along y')
ok(eq(swipeIntent({ dx: 5, dy: 150 }), { axis: 'y', dir: -1 }), 'finger down = previous along y')
ok(swipeIntent({ dx: 5, dy: -150, atBottom: false }) === null, 'finger up mid-page scrolls')
ok(swipeIntent({ dx: 5, dy: 150, atTop: false }) === null, 'finger down mid-page scrolls')
ok(swipeIntent({ dx: 80, dy: 150 }) === null, 'vertical needs |dy| > 2|dx|')
ok(swipeIntent({ dx: -100, dy: 5, atRight: false }) === null, 'left swipe in a row that can still scroll right scrolls it')
ok(eq(swipeIntent({ dx: 100, dy: 5, atRight: false }), { axis: 'x', dir: -1 }), 'right swipe at the start of such a row = previous tab')
ok(swipeIntent({ dx: 100, dy: 5, atLeft: false }) === null, 'right swipe in a row scrolled sideways scrolls it back')

// landscape: x = main tab, y = pages of the tab
const L = o => ({ tab: 1, sub: 0, nTabs: 7, nSubs: 3, mainAxis: mainAxisOf(true), ...o })
const X = d => ({ axis: 'x', dir: d }), Y = d => ({ axis: 'y', dir: d })
ok(eq(applySwipe(X(1), L()), { tab: 2, sub: null }), 'landscape: horizontal = next main tab')
ok(eq(applySwipe(X(1), L({ sub: 1 })), { tab: 2, sub: null }), 'landscape: horizontal leaves the tab whatever its page')
ok(eq(applySwipe(Y(1), L()), { tab: 1, sub: 1 }), 'landscape: vertical = next page of the tab')
ok(eq(applySwipe(Y(1), L({ sub: 2 })), { tab: 1, sub: 2 }), 'landscape: last page stays, never the next tab')
ok(eq(applySwipe(Y(1), L({ tab: 3, nSubs: 1 })), { tab: 3, sub: 0 }), 'landscape: vertical on a tab without pages does nothing')
ok(eq(applySwipe(X(-1), L({ tab: 0 })), { tab: 0, sub: 0 }), 'first tab stays')

// portrait (v1.96.0): x = main tab, as in landscape; the tab has no pages of its own there (nSubs 1)
const P = o => ({ tab: 1, sub: 0, nTabs: 7, nSubs: 1, mainAxis: mainAxisOf(false), ...o })
ok(mainAxisOf(false) === 'x' && mainAxisOf(true) === 'x', 'both orientations: horizontal changes the main tab')
ok(eq(applySwipe(X(1), P()), { tab: 2, sub: null }), 'portrait: left swipe = next main tab')
ok(eq(applySwipe(X(-1), P({ tab: 6 })), { tab: 5, sub: null }), 'portrait: right swipe = previous main tab')
ok(eq(applySwipe(Y(1), P()), { tab: 1, sub: 0 }), 'portrait: vertical never changes the tab (it scrolls the page)')
ok(eq(applySwipe(X(1), P({ tab: 6 })), { tab: 6, sub: 0 }), 'portrait: last tab stays')
ok(eq(applySwipe(null, P()), { tab: 1, sub: 0 }), 'no intent, no change')

// wheel (v1.92.0)
const run = (evs, s = null) => { const out = []; for (const e of evs) { const r = wheelStep(s, e); s = r.state; out.push(r.intent) } return out }
const one = evs => run(evs).filter(Boolean)
ok(eq(one([{ dy: 100, t: 0 }]), [{ axis: 'y', dir: 1 }]), 'wheel: one notch down = next page')
ok(eq(one([{ dy: -100, t: 0 }]), [{ axis: 'y', dir: -1 }]), 'wheel: one notch up = previous page')
ok(eq(one([{ dy: 10, t: 0 }, { dy: 10, t: 16 }, { dy: 25, t: 32 }]), [{ axis: 'y', dir: 1 }]), 'wheel: small trackpad deltas add up')
ok(one([{ dy: 10, t: 0 }, { dy: 10, t: 500 }]).length === 0, 'wheel: a pause starts a new gesture (the sum restarts)')
ok(one(Array.from({ length: 60 }, (_, i) => ({ dy: 30, t: i * 16 }))).length === 1, 'wheel: a long inertial gesture moves one page only')
ok(one([{ dy: 100, t: 0 }, { dy: 100, t: 400 }]).length === 2, 'wheel: two separate notches move two pages')
ok(one([{ dy: 100, t: 0, atBottom: false }]).length === 0, 'wheel: down on a page that can still scroll down scrolls it')
ok(one([{ dy: 30, t: 0, atBottom: false }, { dy: 100, t: 16, atBottom: true }]).length === 0, 'wheel: reaching the bottom mid-gesture does not jump')
ok(eq(one([{ dy: -100, t: 0, atBottom: false }]), [{ axis: 'y', dir: -1 }]), 'wheel: up at the top of a page that scrolls down = previous page')
ok(one([{ dy: 100, t: 0, taken: true }, { dy: 100, t: 16 }]).length === 0, 'wheel: a gesture a chart used (zoom) never changes page')
ok(eq(one([{ dx: 80, dy: 5, t: 0 }]), [{ axis: 'x', dir: 1 }]), 'wheel: sideways (trackpad, shift+wheel) = along x')
ok(one([{ dx: 30, dy: 30, t: 0 }]).length === 0, 'wheel: below the step, nothing')

// keyboard (v1.92.0)
ok(eq(keyIntent('ArrowRight'), { axis: 'x', dir: 1 }) && eq(keyIntent('PageUp'), { axis: 'y', dir: -1 }), 'keys: arrows and page keys map to axes')
ok(keyIntent('a') === null, 'keys: other keys ignored')

console.log(f ? `${f} FAILED` : 'all ok'); process.exit(f ? 1 : 0)

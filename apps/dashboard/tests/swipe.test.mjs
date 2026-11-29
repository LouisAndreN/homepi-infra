import { swipeIntent, applySwipe, mainAxisOf } from '../src/swipe.js'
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

// landscape: x = main tab, y = pages of the tab
const L = o => ({ tab: 1, sub: 0, nTabs: 7, nSubs: 3, mainAxis: mainAxisOf(true), ...o })
const X = d => ({ axis: 'x', dir: d }), Y = d => ({ axis: 'y', dir: d })
ok(eq(applySwipe(X(1), L()), { tab: 2, sub: null }), 'landscape: horizontal = next main tab')
ok(eq(applySwipe(X(1), L({ sub: 1 })), { tab: 2, sub: null }), 'landscape: horizontal leaves the tab whatever its page')
ok(eq(applySwipe(Y(1), L()), { tab: 1, sub: 1 }), 'landscape: vertical = next page of the tab')
ok(eq(applySwipe(Y(1), L({ sub: 2 })), { tab: 1, sub: 2 }), 'landscape: last page stays, never the next tab')
ok(eq(applySwipe(Y(1), L({ tab: 3, nSubs: 1 })), { tab: 3, sub: 0 }), 'landscape: vertical on a tab without pages does nothing')
ok(eq(applySwipe(X(-1), L({ tab: 0 })), { tab: 0, sub: 0 }), 'first tab stays')

// portrait: y = main tab, x = pages of the tab
const P = o => ({ tab: 1, sub: 0, nTabs: 7, nSubs: 3, mainAxis: mainAxisOf(false), ...o })
ok(eq(applySwipe(Y(1), P()), { tab: 2, sub: null }), 'portrait: vertical = next main tab')
ok(eq(applySwipe(Y(-1), P({ tab: 6 })), { tab: 5, sub: null }), 'portrait: vertical = previous main tab')
ok(eq(applySwipe(X(1), P()), { tab: 1, sub: 1 }), 'portrait: horizontal = next page of the tab')
ok(eq(applySwipe(X(1), P({ nSubs: 1 })), { tab: 1, sub: 0 }), 'portrait: horizontal on a tab without pages does nothing')
ok(eq(applySwipe(null, P()), { tab: 1, sub: 0 }), 'no intent, no change')

console.log(f ? `${f} FAILED` : 'all ok'); process.exit(f ? 1 : 0)

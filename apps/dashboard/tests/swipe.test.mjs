import { swipeIntent, applySwipe } from '../src/swipe.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const st = (o = {}) => ({ tab: 1, sub: 0, nTabs: 7, nSubs: 4, navVertical: false, ...o })

// intent
ok(swipeIntent({ dx: -100, dy: 10, navVertical: false })?.dir === 1, 'left swipe = next')
ok(swipeIntent({ dx: 100, dy: 10, navVertical: true })?.dir === -1, 'right swipe = previous, any layout')
ok(swipeIntent({ dx: 40, dy: 5, navVertical: false }) === null, 'short swipe ignored')
ok(swipeIntent({ dx: 80, dy: 70, navVertical: false }) === null, 'diagonal ignored')
ok(swipeIntent({ dx: 5, dy: -150, navVertical: false }) === null, 'vertical swipe does nothing above a bottom bar')
ok(eq(swipeIntent({ dx: 5, dy: -150, navVertical: true }), { axis: 'y', dir: 1 }), 'finger up beside a sidebar = next tab')
ok(eq(swipeIntent({ dx: 5, dy: 150, navVertical: true }), { axis: 'y', dir: -1 }), 'finger down = previous tab')
ok(swipeIntent({ dx: 5, dy: -150, navVertical: true, atBottom: false }) === null, 'finger up mid-page scrolls, no tab change')
ok(swipeIntent({ dx: 5, dy: 150, navVertical: true, atTop: false }) === null, 'finger down mid-page scrolls')
ok(swipeIntent({ dx: 80, dy: 150, navVertical: true }) === null, 'vertical needs |dy| > 2|dx|')

// apply, bottom bar: sub-tabs first, then main tabs
const X = d => ({ axis: 'x', dir: d }), Y = d => ({ axis: 'y', dir: d })
ok(eq(applySwipe(X(1), st()), { tab: 1, sub: 1 }), 'bottom bar: next sub-tab')
ok(eq(applySwipe(X(1), st({ sub: 3 })), { tab: 2, sub: null }), 'bottom bar: past the last sub-tab = next tab')
ok(eq(applySwipe(X(-1), st({ sub: 0 })), { tab: 0, sub: null }), 'bottom bar: before the first sub-tab = previous tab')
ok(eq(applySwipe(X(1), st({ tab: 3, nSubs: 1 })), { tab: 4, sub: null }), 'tab without sub-tabs: next tab')
ok(eq(applySwipe(X(1), st({ tab: 6, nSubs: 1 })), { tab: 6, sub: 0 }), 'last tab stays')

// apply, sidebar: horizontal = sub-tabs only, vertical = main tabs
ok(eq(applySwipe(X(1), st({ navVertical: true, sub: 3 })), { tab: 1, sub: 3 }), 'sidebar: horizontal never leaves the tab')
ok(eq(applySwipe(X(1), st({ navVertical: true, tab: 3, nSubs: 1 })), { tab: 3, sub: 0 }), 'sidebar: horizontal on a plain tab does nothing')
ok(eq(applySwipe(Y(1), st({ navVertical: true, sub: 2 })), { tab: 2, sub: null }), 'sidebar: vertical = next tab, whatever the sub-tab')
ok(eq(applySwipe(Y(-1), st({ navVertical: true, tab: 0 })), { tab: 0, sub: 0 }), 'first tab stays')
ok(eq(applySwipe(null, st()), { tab: 1, sub: 0 }), 'no intent, no change')

console.log(f ? `${f} FAILED` : 'all ok'); process.exit(f ? 1 : 0)

import { createContext, useContext, useRef, useState } from 'react'

// Chart cursor, the same on every chart, phone, tablet or desktop, portrait or landscape (v1.10.0):
//   - double tap (or double click) on the chart: puts the cursor there; again: removes it
//   - press and hold ON the cursor (within HOLD_PX), then slide: moves it; v1.21.0: the grip is wider than drawn
//     (HOLD_PX on each side of the line), and a sideways slide that starts there moves it at once, no hold needed
//   - without a cursor the chart takes no gesture: a horizontal swipe changes tab (App.jsx), a vertical
//     one scrolls. With a cursor, the chart is marked data-no-swipe so a slide reads values instead.
//   - with a mouse, hovering shows a passing readout (value, pinned=false); the placed cursor wins
// One cursor state can drive several charts that share an axis (Sensors timeline): bind() each chart
// with its own conversion between the pointer and the value.
export const HOLD_MS = 250, HOLD_PX = 40, TAP_MS = 300, DOUBLE_MS = 350, DOUBLE_PX = 30, MOVE_PX = 8

// v1.94.0: how a tap works on the charts under it.
//   'double' (default): a double tap places or removes the cursor, as above
//   'single' (a chart opened large on a phone): one tap places or moves the cursor, outside the plot removes
//            it; the double tap closes the large view
//   'off'    (the small charts of a phone's portrait page): no cursor; the double tap opens the chart large
export const ChartTapContext = createContext('double')

export function useChartCursor(initial = null) {
  const [cursor, setCursor] = useState(initial)
  const [hover, setHover] = useState(null)
  const s = useRef({ lastTap: 0, lastX: 0, downX: 0, downY: 0, downT: 0, moved: false, timer: null, dragging: false, near: false, el: null, pid: null })
  const cursorRef = useRef(cursor)
  cursorRef.current = cursor
  const mode = useContext(ChartTapContext)

  function startDrag(st) {
    if (st.dragging) return
    st.dragging = true
    try { st.el.setPointerCapture(st.pid) } catch { /* pointer already gone */ }
    try { navigator.vibrate?.(8) } catch { /* not supported */ }
  }

  // toValue(event) -> value on the chart (or null outside the plot); toClientX(value, rect) -> screen x
  function bind(toValue, toClientX) {
    const clear = () => { clearTimeout(s.current.timer); s.current.timer = null }
    return {
      onPointerDown: e => {
        const st = s.current
        Object.assign(st, { downX: e.clientX, downY: e.clientY, downT: Date.now(), moved: false, near: false, el: e.currentTarget, pid: e.pointerId })
        clear()
        const c = cursorRef.current
        if (c == null) return
        const cx = toClientX(c, e.currentTarget.getBoundingClientRect())
        if (Math.abs(e.clientX - cx) > HOLD_PX) return
        st.near = true
        st.timer = setTimeout(() => startDrag(st), HOLD_MS)
      },
      onPointerMove: e => {
        const st = s.current
        if (st.dragging) {
          const v = toValue(e)
          if (v != null) setCursor(v)
          return
        }
        if (e.pointerType === 'mouse') setHover(toValue(e))
        const dx = e.clientX - st.downX, dy = e.clientY - st.downY
        if (Math.hypot(dx, dy) > MOVE_PX) {
          clear()
          // a sideways slide from the grip moves the cursor right away
          if (st.near && Math.abs(dx) > Math.abs(dy)) { startDrag(st); const v = toValue(e); if (v != null) setCursor(v); return }
          st.moved = true
        }
      },
      onPointerUp: e => {
        const st = s.current
        clear()
        if (st.dragging) { st.dragging = false; try { st.el.releasePointerCapture(st.pid) } catch { /* released */ } return }
        if (st.moved || Date.now() - st.downT > TAP_MS) return
        if (mode === 'off') return
        if (mode === 'single') { setCursor(toValue(e)); return }
        const now = Date.now()
        if (now - st.lastTap < DOUBLE_MS && Math.abs(e.clientX - st.lastX) < DOUBLE_PX) {
          st.lastTap = 0
          // read the position now: React clears e.currentTarget once the handler returns
          const v = toValue(e)
          setCursor(cursorRef.current == null ? v : null)
        } else {
          st.lastTap = now; st.lastX = e.clientX
        }
      },
      onPointerCancel: () => { clear(); s.current.dragging = false },
      onPointerLeave: e => { if (e.pointerType === 'mouse') setHover(null) },
      // a long press must not open the context menu or select text once a cursor is there
      onContextMenu: e => { if (cursorRef.current != null) e.preventDefault() },
    }
  }
  // value: what to show (the cursor, else the mouse hover); pinned: a cursor is placed
  return { cursor, setCursor, bind, active: cursor != null, value: cursor ?? hover, pinned: cursor != null }
}

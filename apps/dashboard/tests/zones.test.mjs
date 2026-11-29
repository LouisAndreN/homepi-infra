// Zone detection (v1.34.0): rooms from the walls, whatever the grid's alignment; the outside is not a zone.
// raySegIntersect copied from editor/FloorPlanEditor.jsx (a .jsx file node cannot import)
function raySegIntersect(ox,oy,dx,dy,ax,ay,bx,by){
  const sdx=bx-ax,sdy=by-ay,cross=dx*sdy-dy*sdx
  if(Math.abs(cross)<1e-6){
    const wlen=Math.hypot(sdx,sdy)||1
    const nx=-sdy/wlen, ny=sdx/wlen
    const relOx=ox-ax, relOy=oy-ay
    const perpDist=Math.abs(relOx*nx+relOy*ny)
    if(perpDist>3)return null
    const tAlong=(relOx*sdx+relOy*sdy)/(wlen*wlen)
    if(tAlong<-0.05||tAlong>1.05)return null
    return 0.001
  }
  const t=((ax-ox)*sdy-(ay-oy)*sdx)/cross,u=((ax-ox)*dy-(ay-oy)*dx)/cross
  if(t>=0&&u>=0&&u<=1)return t
  return null
}
import { detectZones } from '../src/editor/zoneDetection.js'
let f = 0; const ok = (c, m) => { if (!c) f++; console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const d2 = (a, b, c, d) => Math.hypot(c - a, d - b)
const W = (x1, y1, x2, y2) => ({ x1, y1, x2, y2, thickness: 10 })
for (const off of [0, 5, 7, 13, 19, 23]) {
  const walls = [W(0, 0, 600, 0), W(600, 0, 600, 400), W(600, 400, 0, 400), W(0, 400, 0, 0), W(300, 0, 300, 400), W(300, 200, 600, 200)]
    .map(w => ({ ...w, x1: w.x1 + off, x2: w.x2 + off, y1: w.y1 + off, y2: w.y2 + off }))
  const z = detectZones({ walls }, raySegIntersect, d2)
  ok(z.length === 3 && z.every(x => x.cells.length > 50), `three rooms, no outside, no sliver (plan shifted by ${off})`)
}
console.log(f ? `${f} FAILED` : 'all ok'); process.exit(f ? 1 : 0)

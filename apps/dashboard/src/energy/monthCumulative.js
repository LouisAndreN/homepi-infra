// Month accumulated day after day (v1.14.0), for the month bar chart. Pure, tested (tests/monthCumulative.test.mjs).
// rows: the days of the month in order, { kwh, lim: {best, median} | undefined, future, today }
// Adds to each row:
//   cum      energy of the month up to and including that day (days past and today; null for a day to come)
//   cumLim   the month's limit up to that day: the sum of the days' limits (best similar day); null as soon
//            as one day so far has no limit (start of the history), a partial sum would understate it
//   cumProj  the projection up to that day: measured days as measured, today at least its similar days'
//            median, a day to come at that median (null when a day to come has no similar days)
export function monthCumulative(rows) {
  let cum = 0, lim = 0, limOk = true, proj = 0, projOk = true
  return rows.map(r => {
    if (r.lim) lim += r.lim.best; else limOk = false
    const med = r.lim?.median
    if (r.future) { if (med == null) projOk = false; else proj += med }
    else {
      cum += r.kwh || 0
      proj += r.today ? Math.max(r.kwh || 0, med ?? 0) : (r.kwh || 0)
    }
    return { ...r, cum: r.future ? null : cum, cumLim: limOk ? lim : null, cumProj: projOk ? proj : null }
  })
}

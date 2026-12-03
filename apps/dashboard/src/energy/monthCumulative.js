// Month accumulated day after day (v1.14.0), for the month bar chart. Pure, tested (tests/monthCumulative.test.mjs).
// rows: the days of the month in order, { kwh, lim: {best, median} | undefined, future, today }
// Adds to each row:
//   cum      energy of the month up to and including that day (days past and today; null for a day to come)
//   cumLim   the month's limit up to that day: the sum of the days' limits (best similar day); null as soon
//            as one day so far has no limit (start of the history), a partial sum would understate it
//   cumProj  the projection up to that day: measured days as measured, today at its prediction (v1.62.0: the day
//            chart's, rows[i].pred, when given; else at least its similar days' median), a day to come at its
//            similar days' median, or (v1.62.0) at rows[i].fallback when it has none (null when neither)
//   dayProj  (v1.62.0) the day's own projected energy: today's prediction, a day to come's median or fallback
export function monthCumulative(rows) {
  let cum = 0, lim = 0, limOk = true, proj = 0, projOk = true
  const isNum = v => v != null && Number.isFinite(v)
  return rows.map(r => {
    if (r.lim) lim += r.lim.best; else limOk = false
    const med = r.lim?.median ?? (isNum(r.fallback) ? r.fallback : null)
    let dayProj = null
    if (r.future) { if (med == null) projOk = false; else { proj += med; dayProj = med } }
    else {
      cum += r.kwh || 0
      if (r.today) { dayProj = Math.max(r.kwh || 0, isNum(r.pred) ? r.pred : (med ?? 0)); proj += dayProj }
      else proj += r.kwh || 0
    }
    return { ...r, cum: r.future ? null : cum, cumLim: limOk ? lim : null, cumProj: projOk ? proj : null, dayProj }
  })
}

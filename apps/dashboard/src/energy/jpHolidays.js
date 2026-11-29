// Days off in Japan (v1.48.0): Saturdays, Sundays, the national holidays (祝日, rules since 2020, with the
// substitute holiday 振替休日 and the citizens' holiday 国民の休日) and the year-end break (Dec 29 - Jan 3, not a
// national holiday but most workplaces close). Pure, unit-tested (tests/jpHolidays.test.mjs). Equinoxes from the
// usual approximation (valid 1980-2099). The 2020-2021 Olympic moves are not included (past the data kept).
const nthMonday = (y, m, n) => { const d = new Date(y, m, 1); const first = 1 + ((8 - d.getDay()) % 7); return first + 7 * (n - 1) }
const vernal = y => Math.floor(20.8431 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4))
const autumnal = y => Math.floor(23.2488 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4))

// the national holidays proper of a date (month 0-11)
function isBaseHoliday(y, m, d) {
  if (m === 0 && (d === 1 || d === nthMonday(y, 0, 2))) return true
  if (m === 1 && (d === 11 || d === 23)) return true
  if (m === 2 && d === vernal(y)) return true
  if (m === 3 && d === 29) return true
  if (m === 4 && (d === 3 || d === 4 || d === 5)) return true
  if (m === 6 && d === nthMonday(y, 6, 3)) return true
  if (m === 7 && d === 11) return true
  if (m === 8 && (d === nthMonday(y, 8, 3) || d === autumnal(y))) return true
  if (m === 9 && d === nthMonday(y, 9, 2)) return true
  if (m === 10 && (d === 3 || d === 23)) return true
  return false
}
const base = dt => isBaseHoliday(dt.getFullYear(), dt.getMonth(), dt.getDate())
const shift = (dt, n) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + n)

export function isJapaneseHoliday(date) {
  const dt = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  if (base(dt)) return true
  // 振替休日: a holiday on a Sunday moves to the next day that is not a holiday
  if (dt.getDay() !== 0) {
    for (let i = 1; i <= 7; i++) { const p = shift(dt, -i); if (!base(p)) break; if (p.getDay() === 0) return true }
  }
  // 国民の休日: a weekday between two holidays
  if (dt.getDay() !== 0 && base(shift(dt, -1)) && base(shift(dt, 1))) return true
  return false
}

export const isYearEndBreak = date => { const m = date.getMonth(), d = date.getDate(); return (m === 11 && d >= 29) || (m === 0 && d <= 3) }

// A day off: weekend, national holiday or year-end break (local date of ms)
export function isOffDay(ms) {
  const dt = new Date(ms)
  return dt.getDay() === 0 || dt.getDay() === 6 || isJapaneseHoliday(dt) || isYearEndBreak(dt)
}

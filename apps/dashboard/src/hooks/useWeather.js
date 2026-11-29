import { useMemo } from 'react'
import { useFlux, FLUX } from './useInflux.js'
import { parseWeather, dayKinds, parseForecast } from '../energy/weather.js'

// Weather of the last `days` days. Up to 25 days: iot-hot only (720 h retention). Longer: iot-archives
// (one year, copied hourly) plus the last 3 days of iot-hot, so the current hour is never an hour late.
// fields: the hourly fields to read (the calendars only need the code: 4x fewer rows over a year).
// enabled=false: no query (the views that need it are not shown yet)
export function useWeather(days, { fields = ['code', 'is_day', 'temp', 'rh', 'wind', 'precip', 'sun', 'dist_km'], interval = 15 * 60000, enabled = true } = {}) {
  const long = days > 25
  const key = fields.join(',')
  const qHot = useMemo(() => enabled ? FLUX.weather(`-${long ? 3 : days}d`, 'now()', fields) : null, [days, long, key, enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  const qArch = useMemo(() => enabled && long ? FLUX.weather(`-${days}d`, 'now()', fields, 'iot-archives') : null, [days, long, key, enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  const hot = useFlux(qHot, interval)
  const arch = useFlux(qArch, 60 * 60000)
  return useMemo(() => {
    const { hours, sun } = parseWeather([...(arch.data || []), ...hot.data])
    return { hours, sun, kinds: dayKinds(hours), error: hot.error || (long && arch.error) || null, loading: hot.loading }
  }, [hot.data, arch.data, hot.error, arch.error, hot.loading, long])
}

// Forecast slots of a day (local midnight dayMs) and the next: the latest JMA forecast for the home's area.
export function useForecast(dayMs) {
  const q = useMemo(() => FLUX.weatherForecast(`time(v: "${new Date(dayMs).toISOString()}")`, `time(v: "${new Date(dayMs + 2 * 86400e3).toISOString()}")`), [dayMs])
  const f = useFlux(q, 15 * 60000)
  return useMemo(() => ({ slots: parseForecast(f.data), error: f.error }), [f.data, f.error])
}

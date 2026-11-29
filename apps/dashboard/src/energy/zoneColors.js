// Colours of the floor plan's zones (v1.34.0), shared by the plan (zone view) and the Sensors charts so a zone
// has one colour everywhere. Default: a fixed categorical order (dark-surface steps of the validated palette),
// the zone's place among its floor's zones; the user can set a zone's own colour, kept in the plan
// (floor.zoneColors, by the zone's index). A zone's index follows the wall geometry: redrawing walls can renumber
// zones, and their custom colours then follow the numbers.
export const ROOM_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263']
// A zone without any sensor (no measure to show) is black by default (v1.36.0); a colour set by hand wins
export const NO_SENSOR_COLOR = '#000000'
export const zoneColor = (floor, i, hasSensor = true) => floor?.zoneColors?.[i] || (hasSensor ? ROOM_COLORS[i % ROOM_COLORS.length] : NO_SENSOR_COLOR)
// Same key in the plan and in the charts: "<floor id>:<zone index>"
export const zoneKey = (floor, i) => `${floor?.id || floor?.name}:${i}`

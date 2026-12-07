// Amounts in presentation mode (v1.84.0): every yen figure of the dashboard reads ¥•••• while this device presents,
// and the charts in yen are drawn from sample amounts (presentation.js), so neither a figure nor a proportion of the
// real money shows. Set by the store on every render (store/index.jsx), read by the yen formatters at render time.
let masked = false
export const MASK = '¥••••'
export function setMoneyMasked(on) { masked = !!on }
export function moneyMasked() { return masked }

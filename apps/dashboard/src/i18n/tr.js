// Translations by English text (v1.79.0): the screens write English and call tr('English text', { vars }); French
// and Japanese come from i18n/fr.js and i18n/ja.js, keyed by that same English text, and a text without a
// translation shows in English. {name} in a text is replaced by vars.name. English is the default language;
// Settings › Language switches the whole dashboard, screen by screen as they are translated (useTr in
// store/index.jsx). The older key-based tables (i18n/index.js, useT) stay for the texts that use them.
import { FR } from './fr.js'
import { JA } from './ja.js'

const DICT = { fr: FR, ja: JA }
// v1.80.0: the current language for tr() anywhere (set by the store when it renders; the app is remounted on a
// language change, so every text is read again)
let current = 'en'
export const setLanguage = lang => { current = lang || 'en' }
export const tr = (text, vars) => translate(current, text, vars)
// the locale for dates and numbers in the current language
// 'Jun 2026' (en), 'juin 2026' (fr), '2026年6月' (ja)
export const monthYear = ms => new Date(ms).toLocaleDateString(locale(), { month: 'short', year: 'numeric' })
export const monthShort = ms => new Date(ms).toLocaleDateString(locale(), { month: 'short' })
export const locale = () => ({ en: 'en-US', fr: 'fr-FR', ja: 'ja-JP' }[current] || 'en-US')
export function translate(lang, text, vars) {
  let out = DICT[lang]?.[text] ?? text
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
  return out
}

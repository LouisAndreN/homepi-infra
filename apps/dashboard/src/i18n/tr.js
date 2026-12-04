// Translations by English text (v1.79.0): the screens write English and call tr('English text', { vars }); French
// and Japanese come from i18n/fr.js and i18n/ja.js, keyed by that same English text, and a text without a
// translation shows in English. {name} in a text is replaced by vars.name. English is the default language;
// Settings › Language switches the whole dashboard, screen by screen as they are translated (useTr in
// store/index.jsx). The older key-based tables (i18n/index.js, useT) stay for the texts that use them.
import { FR } from './fr.js'
import { JA } from './ja.js'

const DICT = { fr: FR, ja: JA }
export function translate(lang, text, vars) {
  let out = DICT[lang]?.[text] ?? text
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
  return out
}

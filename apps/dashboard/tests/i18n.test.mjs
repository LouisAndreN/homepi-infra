// v1.79.0: every text the screens pass to tr() has its French and Japanese, with the same {variables}
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { FR } from '../src/i18n/fr.js'
import { JA } from '../src/i18n/ja.js'
import { translate } from '../src/i18n/tr.js'
let f = 0; const ok = (c, m) => { if (!c) f++; if (!c || m.startsWith('·')) console.log(`${c ? 'ok ' : 'BAD'} ${m}`) }
const files = d => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : /\.(jsx?|mjs)$/.test(n) ? [p] : [] })
const keys = new Set()
for (const p of files('src')) {
  const s = readFileSync(p, 'utf8').replace(/^\s*\/\/.*$/gm, '')
  for (const m of s.matchAll(/\btr\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g)) keys.add((m[1] ?? m[2]).replace(/\\'/g, "'"))
}
// texts passed to tr() through a variable (option lists, counters)
for (const k of ['Small', 'Medium', 'Large', 'Extra large', '24h', '3 days', '1 week', '1 month', '3 months', '1 year', 'Total', 'All', 'Active', 'Seen', 'Suspended']) keys.add(k)
const vars = s => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',')
for (const k of keys) {
  ok(k in FR, `French for "${k}"`); ok(k in JA, `Japanese for "${k}"`)
  if (k in FR) ok(vars(FR[k]) === vars(k), `French keeps the variables of "${k}"`)
  if (k in JA) ok(vars(JA[k]) === vars(k), `Japanese keeps the variables of "${k}"`)
}
ok(true, `· ${keys.size} texts checked`)
ok(translate('ja', 'Wrong PIN ({n} left)', { n: 3 }) === 'PINが違います（残り3回）' && translate('de', 'Turn on') === 'Turn on' && translate('fr', 'An untranslated text') === 'An untranslated text', '· translate: variables, unknown language and missing text fall back to English')
console.log('FAILS:', f); process.exit(f ? 1 : 0)

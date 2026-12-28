// Reading the files PayPay and SMBC let their customers download (v1.103.0). Pure functions, unit-tested
// (tests/statements.test.mjs). A file is recognised by its content, not by its name:
//   PayPay app, transaction history   UTF-8, a header row (取引日, 出金金額（円）, 取引内容, 取引先, 取引番号...)
//   SMBC card (Vpass), final          Shift_JIS, no header: a line "name, card number, card name", then 7 columns, a total
//   SMBC card (Vpass), not final yet  Shift_JIS, no header, 13 columns from the first line
//   SMBC account (SMBC Direct)        Shift_JIS, a header row (年月日, お引出し, お預入れ, お取り扱い内容, 残高...)
// Only date, shop, amount and kind come out: the name and the card number are dropped here, in the browser.
// The ids come from the content, so the same purchase read twice (or in two files that overlap) is the same item.

export function decode(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return new TextDecoder('shift_jis').decode(bytes) }
}

export function csvRows(text) {
  const rows = []; let row = [], cell = '', q = false
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += '"'; i++ } else q = false }
    else if (c === '"' && cell === '') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.map(r => r.map(x => x.trim())).filter(r => r.some(x => x !== ''))
}

const pad2 = n => String(n).padStart(2, '0')
// 2026/12/1, 2026-12-01, 2026年12月1日, with or without a time after -> 'YYYY-MM-DD', else null
export function ymd(s) {
  const m = /^(\d{4})\s*[/.年-]\s*(\d{1,2})\s*[/.月-]\s*(\d{1,2})(?!\d)/.exec((s || '').normalize('NFKC')); if (!m) return null
  const d = new Date(+m[1], +m[2] - 1, +m[3])
  return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? `${m[1]}-${pad2(m[2])}-${pad2(m[3])}` : null
}
// '1,000', '¥1,000', '-500', '−500', '' or '-' -> a whole number or null (never a guess)
export function yenOf(s) {
  const t = (s || '').normalize('NFKC').replace(/[−–―]/g, '-').replace(/[,\s¥円"]/g, '')
  return /^[+-]?\d+(\.0+)?$/.test(t) ? Math.round(+t) : null
}
const clean = s => (s || '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 120)
const flat = s => clean(s).toUpperCase().replace(/[-‐]/g, 'ー').replace(/\s/g, '')

// the same key met again in one file: a second purchase, not the same one
function numbered() { const n = new Map(); return k => { const i = (n.get(k) || 0) + 1; n.set(k, i); return `${k}-${i}` } }

function paypay(rows, h) {
  const col = re => rows[h].findIndex(x => re.test(x.normalize('NFKC')))
  const C = { date: col(/^取引日/), out: col(/^出金金額/), in: col(/^入金金額/), what: col(/^取引内容/), shop: col(/^取引先/), no: col(/^取引番号/) }
  const id = numbered(), items = []; let unread = 0
  for (const r of rows.slice(h + 1)) {
    const date = ymd(r[C.date]), out = yenOf(r[C.out]), inn = yenOf(r[C.in]), what = clean(r[C.what])
    if (!date || (out == null && inn == null)) { unread++; continue }
    const spent = /支払|送った|送金/.test(what) && out > 0, refund = /返金/.test(what) && inn > 0
    const no = (r[C.no] || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 50)
    items.push({ id: id(no ? `paypay-${no}` : `paypay-${date}-${out ?? -inn}`), source: 'paypay', kind: spent || refund ? 'purchase' : inn > 0 ? 'income' : 'transfer',
      date, shop: clean(r[C.shop]) || what, amount: refund ? -inn : out > 0 ? out : inn ?? 0, pending: false })
  }
  return { type: 'paypay', items, unread, balance: null }
}

function card(rows, pending) {
  // the shop may hold a bare comma: the columns after it are counted from the end
  const after = pending ? 11 : 5, amountFromEnd = pending ? 7 : 5, id = numbered(), items = []; let unread = 0
  for (const r of rows) {
    const date = ymd(r[0])
    if (!date) { if (r[0] && pending) unread++; continue }   // the card's line (name, number) and the totals
    const amount = r.length >= after + 2 ? yenOf(r[r.length - amountFromEnd]) : null
    if (amount == null) { unread++; continue }
    if (amount === 0) continue
    items.push({ id: id(`card-${date}-${amount}`), source: 'smbc_card', kind: 'purchase', date, shop: clean(r.slice(1, r.length - after).join(',')), amount, pending })
  }
  return { type: 'smbc_card', items, unread, balance: null }
}

// What a line of the account is, from its text
function bankKind(shop) {
  const s = flat(shop)
  if (/ミツイスミトモカード|三井住友カード|SMBCカード/.test(s)) return 'card'
  if (/PAYPAY|ペイペイ/.test(s)) return 'paypay'
  if (/(振替|振込).*(テイキ|ガイカ)|定期預金|外貨預金|定期積/.test(s)) return 'transfer'
  return 'purchase'
}
function bank(rows, h) {
  const col = re => rows[h].findIndex(x => re.test(x.normalize('NFKC')))
  const C = { date: col(/^年月日/), out: col(/^お?引き?出し/), in: col(/^お?預け?入れ/), what: col(/取り?扱い?内容/), bal: col(/^残高/) }
  const id = numbered(), items = [], lines = []; let unread = 0
  for (const r of rows.slice(h + 1)) {
    const date = ymd(r[C.date]), out = Math.abs(yenOf(r[C.out]) ?? 0), inn = Math.abs(yenOf(r[C.in]) ?? 0), bal = yenOf(r[C.bal])
    if (!date || (!out && !inn)) { unread++; continue }
    const shop = clean(r[C.what])
    if (bal != null) lines.push({ date, bal, net: inn - out })
    items.push({ id: id(`bank-${date}-${inn - out}-${bal ?? 'x'}`), source: 'smbc_bank', kind: inn ? 'income' : bankKind(shop), date, shop, amount: inn || out, pending: false })
  }
  // the last balance: the file runs oldest or newest first (the balances themselves say which on a single day)
  let balance = null
  if (lines.length) {
    const a = lines[0], z = lines.at(-1), b = lines[1]
    const newestFirst = a.date !== z.date ? a.date > z.date : !!b && a.bal === b.bal + a.net && b.bal !== a.bal + b.net
    const l = newestFirst ? a : z
    balance = { date: l.date, amount: l.bal }
  }
  return { type: 'smbc_bank', items, unread, balance }
}

// text -> { type, items, unread (lines not understood), balance } or null when the file is none of these
export function readStatement(text) {
  const rows = csvRows(text)
  for (let h = 0; h < Math.min(rows.length, 15); h++) {
    const r = rows[h].map(x => x.normalize('NFKC')), has = re => r.some(x => re.test(x))
    if (has(/^取引日/) && has(/^出金金額/) && has(/^取引内容/)) return paypay(rows, h)
    if (has(/^年月日/) && has(/取り?扱い?内容/) && has(/^残高/)) return bank(rows, h)
  }
  if (!rows.length) return null
  if (ymd(rows[0][0])) return rows[0].length >= 13 ? card(rows, true) : null
  // final statement: a short line about the card (never read further), then purchases of 7 columns
  if (rows[0].length >= 2 && rows[0].length <= 4 && rows[1] && ymd(rows[1][0]) && rows[1].length >= 7) return card(rows, false)
  return null
}

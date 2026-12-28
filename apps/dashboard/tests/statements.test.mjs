// The PayPay and SMBC files (v1.103.0): layouts as published, every value invented
import assert from 'node:assert/strict'
import { readStatement, decode, csvRows, ymd, yenOf } from '../src/energy/statements.js'
import { counted, byMonth, withBankBalance } from '../src/energy/spending.js'

assert.deepEqual(csvRows('\uFEFFa,"b,""c""\nd"\r\n\r\n1,2'), [['a', 'b,"c"\nd'], ['1', '2']])
assert.equal(ymd('2026/12/1 11:28'), '2026-12-01'); assert.equal(ymd('2026年2月3日'), '2026-02-03'); assert.equal(ymd('2026/02/30'), null); assert.equal(ymd('合計'), null)
assert.equal(yenOf('¥1,234'), 1234); assert.equal(yenOf('−500'), -500); assert.equal(yenOf('-'), null); assert.equal(yenOf(''), null); assert.equal(yenOf('12a'), null); assert.equal(yenOf('１，０００'), 1000)

const PP = '取引日,出金金額（円）,入金金額（円）,海外出金金額,通貨,変換レート（円）,利用国,取引内容,取引先,取引方法,支払い区分,利用者,取引番号\n'
const pp = readStatement(PP + [
  '2026/12/03 11:28:01,"1,000",-,-,-,-,-,支払い,テストカレー,PayPay残高,-,-,111',
  '2026/12/04 09:00:00,-,"5,000",-,-,-,-,チャージ,テスト銀行,-,-,-,112',
  '2026/12/05 09:00:00,-,300,-,-,-,-,返金,テストカレー,PayPay残高,-,-,113',
  '2026/12/06 09:00:00,800,-,-,-,-,-,送った金額,友人,PayPay残高,-,-,114',
  '2026/12/07 09:00:00,"2,000",-,-,-,-,-,出金,テスト銀行,-,-,-,115',
  'garbage,,,,,,,,,,,,'].join('\n'))
assert.equal(pp.type, 'paypay'); assert.equal(pp.unread, 1)
assert.deepEqual(pp.items.map(x => [x.id, x.kind, x.amount]), [['paypay-111-1', 'purchase', 1000], ['paypay-112-1', 'income', 5000], ['paypay-113-1', 'purchase', -300], ['paypay-114-1', 'purchase', 800], ['paypay-115-1', 'transfer', 2000]])

// SMBC card, final: name and card number never come out; a comma in the shop; twice the same purchase the same day
const card = readStatement(['山田 太郎 様,4980-00**-****-****,テストカード', '2026/11/20,ＴＥＳＴ　ＳＨＯＰ,1500,１,１,1500,', '2026/11/21,カフェ,A,480,１,１,480,', '2026/11/21,カフェ,A,480,１,１,480,', '2026/11/25,PAYPAY,1000,１,１,1000,', ',,,,,3460,'].join('\r\n'))
assert.equal(card.type, 'smbc_card'); assert.equal(card.unread, 0)
assert.deepEqual(card.items.map(x => [x.id, x.shop, x.amount, x.pending]), [['card-2026-11-20-1500-1', 'TEST SHOP', 1500, false], ['card-2026-11-21-480-1', 'カフェ,A', 480, false], ['card-2026-11-21-480-2', 'カフェ,A', 480, false], ['card-2026-11-25-1000-1', 'PAYPAY', 1000, false]])
assert.ok(!/山田|4980/.test(JSON.stringify(card)))
// not final: 13 columns; the same purchase has the same id, whatever the shop is called then
const pend = readStatement('2026/11/20,TEST SHOP TOKYO,ご本人,1回払い,,26/12,1500,1500,,,,,\n2026/12/20,本屋,ご本人,1回払い,,27/01,2200,2200,,,,,')
assert.deepEqual(pend.items.map(x => [x.id, x.amount, x.pending]), [['card-2026-11-20-1500-1', 1500, true], ['card-2026-12-20-2200-1', 2200, true]])

// SMBC account, newest first and oldest first, and several lines on one day: the last balance is the same
const H = '年月日,お引出し,お預入れ,お取り扱い内容,残高,メモ,ラベル', L = ['2026/12/10,5000,,ﾐﾂｲｽﾐﾄﾓｶ-ﾄﾞ(ｶ,95000,,', '2026/12/11,1000,,PAYPAY,94000,,', '2026/12/25,,300000,給料振込,394000,,', '2026/12/25,82000,,ﾔﾁﾝ,312000,,', '2026/12/25,10000,,カード ｾﾌﾞﾝBK,302000,,']
const up = readStatement([H, ...L].join('\n')), down = readStatement([H, ...[...L].reverse()].join('\n')), one = readStatement([H, ...L.slice(2).reverse()].join('\n')), oneUp = readStatement([H, ...L.slice(2)].join('\n'))
for (const r of [up, down, one, oneUp]) assert.deepEqual(r.balance, { date: '2026-12-25', amount: 302000 })
assert.deepEqual(up.items.map(x => x.kind), ['card', 'paypay', 'income', 'purchase', 'purchase'])
assert.deepEqual(up.items.map(x => x.id).sort(), down.items.map(x => x.id).sort(), 'the order of the file does not change the ids')

// Shift_JIS and UTF-8 bytes
assert.equal(decode(Uint8Array.from([0x94, 0x4e, 0x8c, 0x8e, 0x93, 0xfa])), '年月日'); assert.equal(decode(new TextEncoder().encode('年月日')), '年月日')
// anything else is refused, not guessed
for (const t of ['', 'a,b\n1,2', '"利用日","利用店名・商品名","利用者","支払方法","利用金額","手数料","総額","x"\n"2026/12/01","x","本人","1回払い","400","0","400","400"', '2026/12/01,x,100']) assert.equal(readStatement(t), null, t)

// one purchase in two files counts once; without the file that has the detail, the line that remains counts
const all = [...pp.items, ...card.items, ...up.items], ids = l => counted(l).map(x => x.id)
assert.ok(!ids(up.items.concat(card.items)).some(x => x.startsWith('bank-2026-12-10')), 'card debit: its purchases are there')
assert.ok(ids(up.items).some(x => x.startsWith('bank-2026-12-10')) && ids(up.items).some(x => x.startsWith('bank-2026-12-11')), 'no detail: the debits count')
assert.ok(!ids(all).some(x => x.startsWith('bank-2026-12-11')), 'PayPay charge: its payments are there')
const paid = { ...pp.items[0], date: '2026-11-24' }
assert.ok(!ids([paid, ...card.items]).includes('card-2026-11-25-1000-1') && ids(card.items).includes('card-2026-11-25-1000-1'), 'PayPay paid by the card')
assert.ok(ids([paid, ...card.items, { ...card.items[3], id: 'card-2026-11-25-1000-2' }]).includes('card-2026-11-25-1000-2'), 'matched one to one')
const mo = byMonth(all); assert.deepEqual(mo.map(m => m.month), ['2026-12', '2026-11'])
assert.equal(mo[0].total, 1000 - 300 + 800 + 82000 + 10000); assert.equal(mo[1].total, 1500 + 480 + 480 + 1000); assert.equal(mo[1].shops[0].shop, 'TEST SHOP')
assert.equal(mo[1].shops.find(s => s.shop === 'カフェ,A').n, 2)

const inc = { salary: { enabled: true }, account: { balance: 5, asOf: '2026-12-20' } }
assert.equal(withBankBalance(inc, up.balance).account.balance, 302000); assert.equal(withBankBalance(inc, up.balance).account.asOf, '2026-12-25'); assert.ok(withBankBalance(inc, up.balance).salary.enabled)
assert.equal(withBankBalance(inc, { date: '2026-12-01', amount: 9 }), inc, 'a newer typed balance wins'); assert.equal(withBankBalance(inc, null), inc)
console.log('statements: ok')

// The watched folder (v1.104.0): what may be deleted, and above all what must not
import assert from 'node:assert/strict'
import { scanFolder } from '../src/energy/watchFolder.js'

const file = (name, o = {}) => ({ name, size: 10, lastModified: 1, ...o })
function folder(tree) {   // { 'a.csv': file, sub: { ... } } ; entries can change between passes
  return { kind: 'directory', tree, async *values() { for (const [n, v] of Object.entries(tree)) yield 'lastModified' in v ? { kind: 'file', name: n, getFile: async () => { if (v.locked) throw new Error('locked'); return { ...tree[n] } } } : Object.assign(folder(v), { name: n }) },
    async removeEntry(n) { if (tree[n]?.stuck) throw new Error('denied'); assert.ok(n in tree); delete tree[n] } }
}
// the outcome of each file by name
const lineOf = { type: 'paypay', read: 1, added: 1, unread: 0 }
const setup = (tree, by = {}, have = null) => {
  const dir = folder(tree), memory = { met: new Set(), done: new Set() }, seen = []
  const importFiles = async (fs, nameOf) => fs.map(f => { const name = nameOf(f); seen.push(name); return { name, file: f, items: [{ id: name, pending: false }], ...lineOf, ...by[name] } })
  const stored = async () => { if (have === 'down') throw new Error('HTTP 502'); return new Set(have || seen) }
  return { tree, seen, memory, pass: (remove = true) => scanFolder(dir, { remove, memory, importFiles, stored }) }
}

let s = setup({ 'pp.csv': file('pp.csv'), 'photo.jpg': file('photo.jpg'), sub: { 'card.CSV': file('card.CSV') } })
assert.deepEqual(await s.pass(), [], 'first pass: only noted'); assert.deepEqual(s.seen, [])
let l = await s.pass(); assert.deepEqual(l.map(x => [x.name, x.deleted]), [['pp.csv', true], ['sub/card.CSV', true]])
assert.deepEqual(s.tree, { 'photo.jpg': file('photo.jpg'), sub: {} }); assert.ok(!('file' in l[0]) && !('items' in l[0]))
assert.deepEqual(await s.pass(), [])

// kept: not recognised, lines not understood, an empty statement
s = setup({ 'other.csv': file('o'), 'odd.csv': file('d'), 'none.csv': file('n') }, { 'other.csv': { type: null }, 'odd.csv': { unread: 2 }, 'none.csv': { read: 0, items: [] } })
await s.pass(); l = await s.pass(); assert.ok(l.every(x => !x.deleted)); assert.equal(Object.keys(s.tree).length, 3)
assert.deepEqual(await s.pass(), [], 'not read again and again'); s.tree['odd.csv'].lastModified = 9; await s.pass(); assert.equal((await s.pass()).length, 1, 'read again once it changed')

// kept, and tried again: the Pi refuses, does not answer, or does not have everything
for (const [by, have] of [[{ 'a.csv': { error: 'HTTP 502' } }, null], [{}, 'down'], [{}, ['something else']]]) {
  s = setup({ 'a.csv': file('a') }, by, have); await s.pass(); l = await s.pass(); assert.ok(!l[0].deleted && 'a.csv' in s.tree); assert.equal((await s.pass()).length, 1)
}
// a purchase dropped for its final version does not keep the file
s = setup({ 'a.csv': file('a') }, { 'a.csv': { items: [{ id: 'x', pending: true }] } }, ['y']); await s.pass(); assert.ok((await s.pass())[0].deleted)

// still growing, locked, empty: not read
s = setup({ 'a.csv': file('a'), 'l.csv': file('l', { locked: true }), 'e.csv': file('e', { size: 0 }) }); await s.pass(); s.tree['a.csv'].size = 20; assert.deepEqual(await s.pass(), []); assert.deepEqual((await s.pass()).map(x => x.name), ['a.csv'])
// changed while it was imported: kept, then read again
{ const tree = { 'a.csv': file('a') }, dir = folder(tree), memory = { met: new Set(), done: new Set() }, o = { remove: true, memory, stored: async () => new Set(['a']), importFiles: async fs => { tree['a.csv'].size = 99; return fs.map(f => ({ name: 'a.csv', file: f, items: [{ id: 'a' }], ...lineOf })) } }
  await scanFolder(dir, o); assert.ok(!(await scanFolder(dir, o))[0].deleted && 'a.csv' in tree) }
// the browser refuses to delete: said, once
s = setup({ 'a.csv': file('a', { stuck: true }) }); await s.pass(); assert.equal((await s.pass())[0].kept, 'denied'); assert.deepEqual(await s.pass(), [])
// deletion off: imported once, nothing deleted
s = setup({ 'a.csv': file('a') }); await s.pass(false); assert.equal((await s.pass(false)).length, 1); assert.ok('a.csv' in s.tree); assert.deepEqual(await s.pass(false), [])
console.log('watch-folder: ok')

// The expenses folder (v1.104.0): what is new in it is imported, then the file is deleted. No browser API but the
// folder handle given, unit-tested with a fake one (tests/watch-folder.test.mjs).
// Deleting skips the recycle bin, so a file goes only when all of this holds: it is a PayPay or SMBC file, every line
// of it was understood, the Pi, asked again, has every item, and the file did not change meanwhile. Any other file
// stays where it is.
const MAX_DEPTH = 3

async function* walk(dir, path = '', depth = 0) {
  for await (const h of dir.values()) {
    if (h.kind === 'file') { if (/\.csv$/i.test(h.name)) yield { h, dir, name: path + h.name } }
    else if (depth < MAX_DEPTH) yield* walk(h, `${path}${h.name}/`, depth + 1)
  }
}
const keyOf = (name, f) => `${name}|${f.size}|${f.lastModified}`

// memory: { met: Set, done: Set }, kept by the caller between two passes. A file is read at the second pass that finds
// it unchanged (never half written), and not again once done.
// importFiles(files) -> lines with .file and .ids (hooks/useExpenses.js); stored() -> Set of the ids the Pi has
export async function scanFolder(dir, { remove, memory, importFiles, stored }) {
  const ready = new Map(), met = new Set()
  for await (const x of walk(dir)) {
    let f; try { f = await x.h.getFile() } catch { continue }   // still being written: the next pass
    const key = keyOf(x.name, f); if (memory.done.has(key)) continue
    met.add(key)
    if (f.size > 0 && memory.met.has(key)) ready.set(f, { ...x, key })
  }
  memory.met = met
  if (!ready.size) return []
  const lines = await importFiles([...ready.keys()], f => ready.get(f).name)
  let have = null
  if (remove && lines.some(l => l.type && !l.error)) try { have = await stored() } catch { have = null }
  for (const l of lines) {
    const x = ready.get(l.file); if (!x) continue
    // a purchase not final yet may have been dropped for its final version (apps/api/expenses.py): the Pi answered, enough
    const whole = l.type && !l.error && !l.unread && l.read > 0
    const safe = whole && have && l.items.every(i => i.pending || have.has(i.id))
    if (remove && safe) {
      try { if (keyOf(x.name, await x.h.getFile()) !== x.key) continue; await x.dir.removeEntry(x.h.name); l.deleted = true; continue }
      catch (e) { l.kept = e.message }
    }
    if (l.error || (remove && whole && !safe)) continue   // the Pi did not answer, or not with everything: again at the next pass
    memory.done.add(x.key)
  }
  return lines.map(({ file, items, ...l }) => l)
}

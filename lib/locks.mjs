// icesuite locks — compares the Cargo.lock files of repositories whose crates end up in one program. A bundle
// links one version of each crate, the one its own lock file names, so the libraries in it should test that one.
import fs from 'node:fs';
import path from 'node:path';

/** crate name -> Set of versions, from a Cargo.lock's text. The repository's own crates (no source) are left out. */
export function readLock(text) {
  const out = new Map();
  for (const block of text.split(/^\[\[package\]\]$/m).slice(1)) {
    const field = (k) => (block.match(new RegExp(`^${k} = "([^"]*)"$`, 'm')) || [])[1];
    const name = field('name'), version = field('version');
    if (!name || !version || !field('source')) continue;
    if (!out.has(name)) out.set(name, new Set());
    out.get(name).add(version);
  }
  return out;
}
const byVersion = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const show = (set) => (set ? [...set].sort(byVersion).join(', ') : '—');

/**
 * Crates that differ. With a base: those of which a repository locks a version the base doesn't (the base may
 * hold more versions, for crates of its own). Without: those that two or more repositories lock differently.
 */
export function compareLocks(locks, base = null) {
  const names = [...new Set(locks.flatMap((l) => [...l.crates.keys()]))].sort();
  return names.filter((n) => {
    const have = locks.filter((l) => l.crates.has(n));
    if (!base) return new Set(have.map((l) => show(l.crates.get(n)))).size > 1;
    const b = base.crates.get(n);
    return b && have.some((l) => l !== base && [...l.crates.get(n)].some((v) => !b.has(v)));
  });
}

export const USAGE = 'usage: icesuite locks [--base <repo or Cargo.lock>] <repo or Cargo.lock>…';
/** Exit 0: nothing differs. 1: something does. 2: usage, or a file that can't be read. */
export function cmdLocks(args) {
  const paths = []; let basePath = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--base' && args[i + 1]) basePath = args[++i];
    else if (args[i].startsWith('-')) { console.error(`locks: unknown option ${args[i]}\n${USAGE}`); return 2; }
    else paths.push(args[i]);
  }
  if (paths.length + (basePath ? 1 : 0) < 2) { console.error(USAGE); return 2; }
  const locks = [];
  for (const p of basePath ? [basePath, ...paths] : paths) {
    const file = fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() ? path.join(p, 'Cargo.lock') : p;
    let text; try { text = fs.readFileSync(file, 'utf8'); } catch (e) { console.error(`locks: ${file}: ${e.code === 'ENOENT' ? 'no such file' : e.message}`); return 2; }
    const crates = readLock(text);
    if (!crates.size) { console.error(`locks: ${file}: no crates in it; is it a Cargo.lock?`); return 2; }
    locks.push({ name: path.basename(path.dirname(path.resolve(file))), crates });
  }
  const base = basePath ? locks[0] : null;
  const rows = compareLocks(locks, base);
  const shared = [...new Set(locks.flatMap((l) => [...l.crates.keys()]))].filter((n) => locks.filter((l) => l.crates.has(n)).length > 1).length;
  if (rows.length) {
    const table = [['crate', ...locks.map((l) => l.name + (l === base ? ' (base)' : ''))], ...rows.map((n) => [n, ...locks.map((l) => {
      const v = l.crates.get(n); const off = base && l !== base && v && [...v].some((x) => !base.crates.get(n).has(x));
      return show(v) + (off ? ' *' : '');
    })])];
    const w = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
    for (const r of table) console.log(('  ' + r.map((c, i) => c.padEnd(w[i])).join('  ')).trimEnd());
  }
  console.log(`locks: ${rows.length ? `${rows.length} of ${shared} shared crates differ${base ? ` from ${base.name} (*)` : ''}` : `${shared} shared crates, none differs${base ? ` from ${base.name}` : ''}`}`);
  return rows.length ? 1 : 0;
}

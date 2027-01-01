// icesuite update --standards: bring a repository's copies of the standards, and of the scripts they embed, to the
// versions this devkit carries (docs/standards/). It replaces only what it recognizes (lib/known-copies.json): a
// published text of an older version, a script that is a known copy. What was edited here, or is newer, is kept and named.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compareVersions } from './manifest.mjs';
import { SHIMS, TOOL_FILE, isShim, knownCopies, knownStandards, sha256 } from './shims.mjs';
import { TOOL_MASTERS, embeddedScript } from './tool-masters.mjs';

const DEVKIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWN = path.join(DEVKIT, 'docs/standards');
const version = (text) => (text.split('\n', 1)[0].match(/\((v\d+(?:\.\d+)*)\)/) || [])[1] || null;

/** The standards this devkit carries: { 'PII-REDACTION-STANDARD': { version, text }, … }. */
export function ownStandards(dir = OWN) {
  return Object.fromEntries(fs.readdirSync(dir).filter((f) => /^[A-Z0-9-]+-STANDARD\.md$/.test(f)).sort()
    .map((f) => { const text = fs.readFileSync(path.join(dir, f), 'utf8'); return [f.slice(0, -3), { version: version(text), text }]; }));
}

/** The names `want` ('pii-redaction,vm-lab') stands for; an unknown one throws. All of them without `want`. */
export function pickStandards(want, own = ownStandards()) {
  if (!want) return Object.keys(own);
  return want.split(',').map((w) => {
    const name = w.trim().toUpperCase().replace(/\.MD$/, '').replace(/-STANDARD$/, '') + '-STANDARD';
    if (!own[name]) throw new Error(`this devkit carries no ${name} (it has ${Object.keys(own).join(', ')})`);
    return name;
  });
}

/** What would happen in `root`: [{ path, action: 'write'|'same'|'keep', why, name?, from?, to?, text? }]. */
export function planStandards(root, names, { own = ownStandards(), intended = [], known = knownStandards() } = {}) {
  const out = [];
  for (const name of names) {
    const mine = own[name]; let held = false, kept = false;
    for (const rel of [`docs/standards/${name}.md`, `${name}.md`]) {
      const p = path.join(root, rel); if (!fs.existsSync(p)) continue;
      held = true;
      const text = fs.readFileSync(p, 'utf8'), from = version(text);
      const row = (action, why) => out.push({ path: rel, action, why, name, from, to: mine.version, text: mine.text });
      const c = from ? compareVersions(from, mine.version) : null;
      if (text === mine.text) row('same', from);
      else if (intended.some((i) => i.check === 'standard-copy' && i.path === rel)) row('keep', 'its difference is intended (.icesuite.json, audit.intended)');
      else if (c === null) row('keep', 'its first line names no version');
      else if (c > 0) row('keep', `${from} is newer than this devkit's ${mine.version}`);
      else if (c === 0) row('keep', `says ${from} too but differs: edited here?`);
      else if (!(known[name] || []).includes(sha256(text))) row('keep', `${from} is older, but not a text this devkit knows: edited here? Bring it to ${mine.version} by hand`);
      else row('write', `${from} → ${mine.version}`);
      kept ||= c !== 0 && out.at(-1).action === 'keep';
    }
    if (!held) continue; // no script for a standard the project doesn't follow
    for (const [rel, command] of Object.entries(SHIMS)) {
      const tool = TOOL_FILE[command]; const p = path.join(root, rel);
      if (TOOL_MASTERS[tool]?.standard !== name || !fs.existsSync(p)) continue;
      const now = fs.readFileSync(p, 'utf8'), script = embeddedScript(mine.text);
      if (isShim(now)) out.push({ path: rel, action: 'same', why: 'a shim: it runs the devkit this repository pins' });
      else if (kept) out.push({ path: rel, action: 'keep', why: `stays with ${name}, which is kept` });
      else if (script === null || now === script) out.push({ path: rel, action: 'same', why: mine.version });
      else if ((knownCopies()[tool] || []).includes(sha256(now))) out.push({ path: rel, action: 'write', why: `an older copy → the script of ${mine.version}`, text: script });
      else out.push({ path: rel, action: 'keep', why: 'differs from every known copy: edited here?' });
    }
  }
  return out;
}

/** Lines of CLAUDE.md that still name the version just replaced. devkit never edits that file. */
export function staleMentions(root, rows) {
  const p = path.join(root, 'CLAUDE.md'); if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split('\n').flatMap((l, i) => rows
    .filter((r) => r.name && r.action === 'write' && l.includes(r.name) && new RegExp(`\\b${r.from.replace(/\./g, '\\.')}(?![\\d.]*\\d)`).test(l))
    .map((r) => `CLAUDE.md:${i + 1} still says ${r.name} ${r.from}; now it is ${r.to}`));
}

/** Writes the rows marked `write`, then reports what is left to do by hand. */
export function applyStandards(root, rows) {
  const stale = staleMentions(root, rows);
  for (const r of rows) if (r.action === 'write') fs.writeFileSync(path.join(root, r.path), r.text); // keeps the file's mode
  for (const s of stale) console.log(`update: ${s} (change it by hand)`);
  if (rows.some((r) => r.action === 'write' && r.name === 'PII-REDACTION-STANDARD')) {
    console.log('update: what the new scanner says about this repository (then run `icesuite pii history` too: it reads old commits):');
    spawnSync(process.execPath, [path.join(DEVKIT, 'tools/pii-scan.mjs'), 'scan'], { cwd: root, stdio: 'inherit' });
  }
}

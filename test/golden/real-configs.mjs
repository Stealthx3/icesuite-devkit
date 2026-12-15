#!/usr/bin/env node
// Gate check (P1): run each project's own progress.mjs and devkit's on that project's real plan and config,
// read from git (default ref origin/main), with a frozen clock, and report whether the pages match.
//   node test/golden/real-configs.mjs [--ref <ref>] [--out <dir>] <repo-dir>...
// The standard's version in the page's one comment is ignored.
// Writes old.html / new.html (and badges) per repository into --out for a side-by-side look.
// A repository already on devkit has a shim at scripts/progress.mjs; its old copy is then the last one in its
// history before the shim, so the comparison stays old copy against devkit as the plan keeps changing.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { render, unlabel, NEW, OLD_ICEFIN } from './progress-harness.mjs';
import { MARKER } from '../../lib/shims.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const ref = opt('--ref', 'origin/main');
const out = path.resolve(opt('--out', fs.mkdtempSync(path.join(os.tmpdir(), 'progress-real-'))));
fs.mkdirSync(out, { recursive: true });
if (!args.length) { console.error('usage: real-configs.mjs [--ref REF] [--out DIR] <repo-dir>...'); process.exit(2); }

const git = (repo, ...a) => { const r = spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 }); return r.status === 0 ? r.stdout : null; };
const show = (repo, file, at = ref) => git(repo, 'show', `${at}:${file}`);
/** The newest copy of `file` at or before `ref` that isn't a devkit shim: { text, at } (at is null for `ref` itself). */
function lastOwnCopy(repo, file) {
  const text = show(repo, file); if (text === null || !text.includes(MARKER)) return { text, at: null };
  for (const c of (git(repo, 'log', '--format=%H', ref, '--', file) || '').split('\n').filter(Boolean)) {
    const t = show(repo, file, c); if (t !== null && !t.includes(MARKER)) return { text: t, at: c.slice(0, 7) };
  }
  return { text: null, at: null };
}
const lineDiff = (a, b) => { const A = (a || '').split('\n'), B = (b || '').split('\n'); let n = 0; for (let i = 0; i < Math.max(A.length, B.length); i++) if (A[i] !== B[i]) n++; return n; };
let bad = 0;
for (const repo of args) {
  const name = path.basename(path.resolve(repo));
  const cfgText = show(repo, 'progress.config.json'); const { text: oldScript, at } = lastOwnCopy(repo, 'scripts/progress.mjs');
  if (!cfgText || !oldScript) { console.log(`${name}: no progress.config.json or scripts/progress.mjs at ${ref}`); bad++; continue; }
  const cfg = JSON.parse(cfgText); const plan = show(repo, cfg.plan || 'docs/PLAN.md');
  const oldFile = path.join(out, `${name}.old-progress.mjs`); fs.writeFileSync(oldFile, oldScript);
  const o = render(oldFile, cfg, plan), n = render(NEW, cfg, plan);
  const dir = path.join(out, name); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'old.html'), o.html || ''); fs.writeFileSync(path.join(dir, 'new.html'), n.html || '');
  if (o.badge) fs.writeFileSync(path.join(dir, 'old-badge.svg'), o.badge);
  if (n.badge) fs.writeFileSync(path.join(dir, 'new-badge.svg'), n.badge);
  const same = unlabel(o.html) === unlabel(n.html) && o.badge === n.badge;
  console.log(`${name} @ ${ref}${at ? ` (on devkit; old copy from ${at})` : ''}: ${same ? 'IDENTICAL' : `DIFFERENT (${lineDiff(o.html, n.html)} page line(s)${o.badge !== n.badge ? ', badge' : ''})`}`);
  console.log(`  old: ${o.stdout.trim().replace(/ → .*/, '')}`);
  console.log(`  new: ${n.stdout.trim().replace(/ → .*/, '')}`);
  if (!same) {
    const i = render(OLD_ICEFIN, cfg, plan);
    console.log(`  new vs IceFin Player's generator on this config: ${unlabel(i.html) === unlabel(n.html) && i.badge === n.badge ? 'identical (the difference is the IceFin style, approved at the gate)' : 'DIFFERENT'}`);
    if (o.stdout !== n.stdout) { console.log('  console summary differs: numbers changed'); bad++; }
  }
}
console.log(`pages: ${out}`);
process.exit(bad ? 1 : 0);

#!/usr/bin/env node
// audit.mjs — ai-assets consistency audit v1.1. Node >=18, no dependencies.
// Usage: node tools/asset-audit/audit.mjs [ASSETS_DIR] [--json] [--accept]
//   ASSETS_DIR defaults to the folder two levels above this script (the ai-assets root).
//   --accept  record current hashes/versions as the new baseline (only after the user approves the state).
// Exit 0 = no errors (warnings allowed), 1 = errors found, 2 = usage problem.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const DIR = path.resolve(argv.find((a) => !a.startsWith('--')) || path.join(HERE, '../..'));
const JSON_OUT = argv.includes('--json');
const STATE = path.join(DIR, 'tools/asset-audit/state.json');
if (!fs.existsSync(DIR)) { console.error(`audit: no such folder ${DIR}`); process.exit(2); }

const issues = [];
const add = (level, file, check, msg) => issues.push({ level, file, check, msg });
const files = fs.readdirSync(DIR).filter((f) => /^[A-Z0-9-]+\.md$/.test(f) && f !== 'README.md').sort();
const NAMES = Object.fromEntries(files.map((f) => [f.replace(/\.md$/, ''), f]));
// Human names used in prose ("Token Usage Standard") → file. Built from each file's H1.
const ALIASES = {};

function parse(file) {
  const text = fs.readFileSync(path.join(DIR, file), 'utf8');
  const lines = text.split('\n');
  const doc = { file, text, lines, title: lines[0] || '', version: null, sections: new Map(), blocks: [], prose: [] };
  const m = doc.title.match(/^#\s+(.+?)\s*\(v(\d+(?:\.\d+)*)\)\s*$/);
  if (!m) add('error', file, 'title', 'first line must be "# <Name> Standard (vN)"'); else { doc.name = m[1]; doc.version = m[2]; }
  let fence = null, cur = null, section = null;
  lines.forEach((l, i) => {
    const f = l.match(/^(\s*)(```+|~~~+)\s*([\w-]*)/);
    if (f) {
      if (!fence) { fence = f[2]; cur = { lang: f[3], start: i + 2, section, code: [] }; return; }
      if (l.trim().startsWith(fence)) { doc.blocks.push({ ...cur, code: cur.code.join('\n') }); fence = null; cur = null; return; }
    }
    if (fence) { cur.code.push(l); return; }
    const h = l.match(/^##\s+(\d+)\.\s+(.*)$/);
    if (h) { section = +h[1]; if (doc.sections.has(section)) add('error', file, 'sections', `duplicate section §${section} (line ${i + 1})`); doc.sections.set(section, { title: h[2], line: i + 1 }); }
    doc.prose.push({ n: i + 1, l, section });
  });
  if (fence) add('error', file, 'fences', `unclosed code fence opened near line ${cur.start - 1}`);
  const nums = [...doc.sections.keys()];
  nums.forEach((n, i) => { if (n !== i + 1) add('error', file, 'sections', `sections not numbered 1..N in order (found §${n} at position ${i + 1})`); });
  return doc;
}
const docs = files.map(parse);
for (const d of docs) if (d.name) {
  const base = d.name.replace(/\s*Standard$/i, '').trim();
  ALIASES[base.toLowerCase()] = d.file;
  // Short forms: "Token & Usage Optimization" → also "Token Usage"
  ALIASES[base.replace(/&/g, '').replace(/\s+Optimization$/i, '').replace(/\s+/g, ' ').trim().toLowerCase()] = d.file;
}
const byFile = Object.fromEntries(docs.map((d) => [d.file, d]));

// 1. Version stamps inside each file must match its title version.
for (const d of docs) {
  if (!d.version) continue;
  const id = d.file.replace(/\.md$/, '');
  const stampRe = new RegExp(`(?:${id}|${(d.name || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\s+v(\\d+(?:\\.\\d+)*)`, 'gi');
  for (const p of d.text.matchAll(stampRe)) if (p[1] !== d.version) {
    const line = d.text.slice(0, p.index).split('\n').length;
    add('error', d.file, 'version-stamp', `line ${line}: "${p[0]}" doesn't match title version v${d.version}`);
  }
  for (const b of d.blocks) for (const v of b.code.matchAll(/const VERSION = ['"]v?(\d+(?:\.\d+)*)['"]/g)) if (v[1] !== d.version)
    add('error', d.file, 'version-stamp', `script VERSION v${v[1]} (block at line ${b.start}) doesn't match title v${d.version}`);
}

// 2. Section references: local "§N" and cross-file "<Name> Standard §N" / "<FILE> §N".
const crossRe = /([A-Z][A-Za-z&]+(?:(?:\s+|-)[A-Z][A-Za-z&]+)*)\s+Standard\s+§(\d+)|\b([A-Z][A-Z0-9-]*-STANDARD)\s+§(\d+)/g;
for (const d of docs) {
  const scan = [...d.prose.map((p) => ({ n: p.n, l: p.l })), ...d.blocks.flatMap((b) => b.code.split('\n').map((l, i) => ({ n: b.start + i, l })))];
  for (const { n, l } of scan) {
    const crossSpans = [];
    for (const c of l.matchAll(crossRe)) {
      crossSpans.push([c.index, c.index + c[0].length]);
      const target = c[3] ? NAMES[c[3]] : ALIASES[c[1].toLowerCase()] || ALIASES[c[1].replace(/^(the|per|a)\s+/i, '').toLowerCase()];
      const num = +(c[2] || c[4]);
      if (!target) { add('error', d.file, 'cross-ref', `line ${n}: "${c[0]}" names a standard that isn't in the folder`); continue; }
      const t = byFile[target];
      if (!t.sections.has(num)) add('error', d.file, 'cross-ref', `line ${n}: "${c[0]}" → ${target} has no §${num}`);
    }
    for (const s of l.matchAll(/§(\d+)(?:\.(\d+))?/g)) {
      if (crossSpans.some(([a, b]) => s.index >= a && s.index < b)) continue;
      if (/§\s*$/.test(l.slice(0, s.index))) continue;
      if (!d.sections.has(+s[1])) add('error', d.file, 'local-ref', `line ${n}: §${s[1]} doesn't exist in this file`);
    }
  }
  // Mentions of other standards by file id that aren't in the folder
  for (const m of d.text.matchAll(/\b([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-STANDARD)\b/g)) {
    if (!NAMES[m[1]] && !/^(MY|NEW|SOME|YOUR|NAME)-/.test(m[1])) add('warn', d.file, 'missing-standard', `mentions ${m[1]}, which isn't in the folder`);
  }
}

// 3. Embedded scripts: syntax-check every block under a "verbatim"/"Reference implementation" heading.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-audit-'));
for (const d of docs) {
  for (const b of d.blocks) {
    const sec = d.sections.get(b.section);
    if (!sec || !/verbatim|reference implementation/i.test(sec.title)) continue;
    if (/^(js|mjs|javascript)$/.test(b.lang)) {
      const f = path.join(tmp, `${d.file}-${b.start}.mjs`); fs.writeFileSync(f, b.code);
      const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
      if (r.status !== 0) add('error', d.file, 'script-syntax', `JS block at line ${b.start}: ${(r.stderr.split('\n').find((x) => /Error/.test(x)) || r.stderr).trim()}`);
    } else if (/^(bash|sh)$/.test(b.lang)) {
      const f = path.join(tmp, `${d.file}-${b.start}.sh`); fs.writeFileSync(f, b.code);
      const r = spawnSync('bash', ['-n', f], { encoding: 'utf8' });
      if (r.status !== 0) add('error', d.file, 'script-syntax', `bash block at line ${b.start}: ${r.stderr.trim().split('\n')[0]}`);
    } else continue;
    d.script = (d.script || '') + '\n' + b.code;
  }
}
fs.rmSync(tmp, { recursive: true, force: true });

// 4. Prose vs script drift: ENV-style names and "scripts/x sub" subcommands the prose relies on must exist in the script.
for (const d of docs) {
  if (!d.script) continue;
  const prose = d.prose.filter((p) => !d.sections.get(p.section)?.title.match(/verbatim|reference implementation/i)).map((p) => p.l).join('\n');
  const proseAndOtherBlocks = prose + '\n' + d.blocks.filter((b) => !d.sections.get(b.section)?.title.match(/verbatim|reference implementation/i)).map((b) => b.code).join('\n');
  const envs = new Set([...proseAndOtherBlocks.matchAll(/\b([A-Z][A-Z0-9]+_[A-Z0-9_]+)\b/g)].map((m) => m[1]));
  const envPrefixes = new Set([...d.script.matchAll(/\b([A-Z][A-Z0-9]+)_[A-Z0-9_]+\b/g)].map((m) => m[1]));
  for (const e of envs) if (envPrefixes.has(e.split('_')[0]) && !new RegExp(`\\b${e}\\b`).test(d.script))
    add('error', d.file, 'prose-script-drift', `prose uses ${e}, but the embedded script never reads it`);
  for (const m of proseAndOtherBlocks.matchAll(/`(?:LAB_ENV=\S+\s+)?(?:node\s+)?(?:scripts\/)?([\w-]+\.(?:sh|mjs))\s+([a-z][a-z-]{2,})\b/g)) {
    const sub = m[2]; if (['and', 'the', 'to', 'for', 'with', 'from', 'on'].includes(sub)) continue;
    if (!new RegExp(`(['"|(]|\\bcmd_)${sub}(['"|)]|\\b)`).test(d.script)) add('error', d.file, 'prose-script-drift', `prose calls "${m[1]} ${sub}", which the embedded script doesn't implement`);
  }
}

// 5. Change tracking: content changed since the accepted baseline without a version bump (or version went backwards).
const cmpVer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : null;
const now = Object.fromEntries(docs.map((d) => [d.file, { version: d.version, sha256: crypto.createHash('sha256').update(d.text).digest('hex'), bytes: d.text.length }]));
if (state) {
  for (const [f, cur] of Object.entries(now)) {
    const old = state.files[f];
    if (!old) { add('info', f, 'baseline', `new since baseline ${state.accepted} (v${cur.version})`); continue; }
    if (old.sha256 === cur.sha256) continue;
    if (!cur.version || !old.version) continue;
    const c = cmpVer(cur.version, old.version);
    if (c === 0) add('error', f, 'unversioned-change', `content changed since baseline ${state.accepted} but version is still v${cur.version}`);
    else if (c < 0) add('error', f, 'version-regression', `version went backwards: v${old.version} → v${cur.version}`);
    else if (cur.bytes < old.bytes * 0.85) add('warn', f, 'shrink', `v${old.version} → v${cur.version} but the file shrank ${Math.round((1 - cur.bytes / old.bytes) * 100)}%; check nothing was lost`);
    else add('info', f, 'baseline', `updated v${old.version} → v${cur.version} since baseline`);
  }
  for (const f of Object.keys(state.files)) if (!now[f]) add('warn', f, 'baseline', 'file in baseline is missing from the folder');
} else add('info', '(folder)', 'baseline', 'no baseline yet; run with --accept once the folder is in a known-good state');

// 6. Folder hygiene: tools need a README; unexpected files at the root.
for (const f of fs.readdirSync(DIR)) {
  const p = path.join(DIR, f);
  if (fs.statSync(p).isFile() && !/^[A-Z0-9-]+\.md$/.test(f) && f !== 'README.md') add('warn', f, 'hygiene', 'unexpected file at the folder root');
}
const toolsDir = path.join(DIR, 'tools');
if (fs.existsSync(toolsDir)) for (const t of fs.readdirSync(toolsDir)) if (fs.statSync(path.join(toolsDir, t)).isDirectory() && !fs.existsSync(path.join(toolsDir, t, 'README.md'))) add('warn', `tools/${t}`, 'hygiene', 'shared tool has no README.md (Token Usage Standard §5)');

if (argv.includes('--accept')) {
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify({ accepted: new Date().toISOString().slice(0, 10), files: now }, null, 2) + '\n');
}

const errors = issues.filter((i) => i.level === 'error'), warns = issues.filter((i) => i.level === 'warn');
if (JSON_OUT) console.log(JSON.stringify({ dir: DIR, files: Object.fromEntries(docs.map((d) => [d.file, d.version])), issues }, null, 2));
else {
  console.log(`audit: ${docs.length} standards · ${errors.length} errors · ${warns.length} warnings · ${docs.map((d) => `${d.file.replace('-STANDARD.md', '')} v${d.version}`).join(', ')}`);
  for (const i of [...errors, ...warns, ...issues.filter((x) => x.level === 'info')]) console.log(`  ${i.level.padEnd(5)} ${i.file} [${i.check}] ${i.msg}`);
  if (argv.includes('--accept')) console.log(`audit: baseline saved to ${path.relative(DIR, STATE)}`);
}
process.exit(errors.length ? 1 : 0);

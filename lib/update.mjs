// icesuite update: move the repository's pin to this devkit version, showing the changelog first.
//   icesuite update [--to VERSION] [--yes] [--allow-downgrade]
// To move to a newer devkit, run that version's update, e.g.
//   npx -y --package=<release tgz of vX.Y.Z> icesuite update
import fs from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { VERSION } from './version.mjs';
import { compareVersions } from './manifest.mjs';

const CHANGELOG = new URL('../docs/CHANGELOG.md', import.meta.url);

/** Changelog sections as [{ version, date, body }], newest first, from "## [x.y.z] - date" headings. */
export function changelog(text = fs.readFileSync(CHANGELOG, 'utf8')) {
  const out = []; let cur = null;
  for (const line of text.split('\n')) {
    const h = line.match(/^## \[([^\]]+)\](?:\s*-\s*(\S+))?/);
    if (h) { cur = { version: h[1], date: h[2] || null, body: [] }; out.push(cur); continue; }
    if (cur) cur.body.push(line);
  }
  return out.map((s) => ({ ...s, body: s.body.join('\n').trim() }));
}

/** Sections after `from` up to and including `to`. */
export const between = (sections, from, to) =>
  sections.filter((s) => s.version !== 'Unreleased' && compareVersions(s.version, from) > 0 && compareVersions(s.version, to) <= 0);

export async function cmdUpdate(args, ctx) {
  const m = ctx.manifest;
  if (!m.exists) { console.error('update: no .icesuite.json here (run icesuite init)'); return 1; }
  if (m.errors.length) { console.error(`update: fix .icesuite.json first:\n  ${m.errors.join('\n  ')}`); return 1; }
  const from = m.data.devkit;
  const i = args.indexOf('--to'); const to = i >= 0 ? args[i + 1] : VERSION;
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(to || '')) { console.error('update: --to needs an exact version like 1.2.0'); return 2; }
  if (compareVersions(to, VERSION) > 0) { console.error(`update: this is devkit ${VERSION}; to move to ${to}, run ${to}'s own \`icesuite update\``); return 1; }
  const c = compareVersions(to, from);
  if (c === 0) { console.log(`update: already on ${from}`); return 0; }
  if (c < 0 && !args.includes('--allow-downgrade')) { console.error(`update: ${to} is older than the pin ${from} (use --allow-downgrade)`); return 1; }

  const secs = c > 0 ? between(changelog(), from, to) : [];
  console.log(`update: ${from} → ${to}${secs.length ? '' : c > 0 ? ' (no changelog entries found between them)' : ' (downgrade)'}\n`);
  for (const s of secs.reverse()) console.log(`## ${s.version}${s.date ? ` (${s.date})` : ''}\n${s.body}\n`);
  if (c > 0 && to.split('.')[0] !== from.split('.')[0]) console.log('update: MAJOR version change: read Removed and Changed above; a command or flag may be gone.\n');

  let yes = args.includes('--yes');
  if (!yes) {
    if (!process.stdin.isTTY) { console.error('update: not changed. Re-run with --yes to apply.'); return 1; }
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    yes = /^y(es)?$/i.test((await rl.question(`Move ${m.data.project.name} to ${to}? [y/N] `)).trim()); rl.close();
    if (!yes) { console.log('update: not changed'); return 1; }
  }
  const raw = fs.readFileSync(m.file, 'utf8');
  const data = JSON.parse(raw); data.devkit = to;
  if (typeof data.$schema === 'string') data.$schema = data.$schema.replace(/\/v\d+\.\d+\.\d+[^/]*\/schemas\//, `/v${to}/schemas/`);
  fs.writeFileSync(m.file, JSON.stringify(data, null, 2) + '\n');
  console.log(`update: .icesuite.json now pins ${to}. Commit it; CI installs that version.`);
  return 0;
}

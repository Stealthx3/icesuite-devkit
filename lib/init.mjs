// icesuite init: add .icesuite.json to a repository and, with --shims, swap its copied scripts for shims.
//   icesuite init [--name N] [--title T] [--kind K] [--shims] [--force] [--dry-run]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { VERSION } from './version.mjs';
import { MANIFEST, checkManifest } from './manifest.mjs';
import { SHIMS, TOOL_FILE, shimText, sha256, knownCopies, isShim } from './shims.mjs';
import { fileURLToPath } from 'node:url';

const TOOLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools');
const opt = (args, k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };

/** Read a repository and propose its manifest. */
export function detect(root) {
  const exists = (p) => fs.existsSync(path.join(root, p));
  const name = path.basename(root).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  const m = { $schema: `https://raw.githubusercontent.com/Stealthx3/icesuite-devkit/v${VERSION}/schemas/icesuite.schema.json`, schemaVersion: 1, devkit: VERSION, project: { name } };
  const url = (spawnSync('git', ['-C', root, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).stdout || '').trim();
  const gh = url.match(/github\.com[:/]([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/);
  if (gh) { m.project.repo = `${gh[1]}/${gh[2]}`; m.project.name = gh[2].toLowerCase().replace(/[^a-z0-9-]+/g, '-'); } // not the folder: worktrees have other names
  const standards = {};
  for (const dir of ['docs/standards', '.']) {
    if (!exists(dir)) continue;
    for (const f of fs.readdirSync(path.join(root, dir)).filter((x) => /^[A-Z0-9-]+-STANDARD\.md$/.test(x)).sort()) {
      const head = fs.readFileSync(path.join(root, dir, f), 'utf8').split('\n', 1)[0];
      const v = head.match(/\((v\d+(?:\.\d+)*)\)/);
      if (v && !standards[f.slice(0, -3)]) standards[f.slice(0, -3)] = v[1];
    }
  }
  if (Object.keys(standards).length) m.standards = standards;
  if (exists('lab.env')) {
    m.lab = { env: 'lab.env', roles: ['main'] };
    const extra = fs.readdirSync(root).filter((f) => /^lab\..+\.env$/.test(f)).sort();
    if (extra.length) m.lab.extraEnvs = extra;
  }
  if (exists('progress.config.json')) m.progress = { config: 'progress.config.json' };
  if (exists('.pii-redaction.json')) m.pii = { config: '.pii-redaction.json' };
  return m;
}

/** What --shims would do with each copied script: [{ file, command, action: shim|skip|keep|missing, why }].
 *  A shim written by an older devkit is replaced with this version's. */
export function planShims(root, { force = false } = {}) {
  const known = knownCopies();
  return Object.entries(SHIMS).map(([file, command]) => {
    const p = path.join(root, file);
    if (!fs.existsSync(p)) return { file, command, action: 'missing' };
    const buf = fs.readFileSync(p);
    if (isShim(buf.toString('utf8'))) return buf.toString('utf8') === shimText(file, command)
      ? { file, command, action: 'skip', why: 'already the current shim' }
      : { file, command, action: 'shim', why: 'a shim from an older devkit' };
    const h = sha256(buf);
    const own = sha256(fs.readFileSync(path.join(TOOLS, TOOL_FILE[command])));
    if (h === own || (known[TOOL_FILE[command]] || []).includes(h)) return { file, command, action: 'shim', why: h === own ? 'same as devkit' : 'a known copy' };
    return force ? { file, command, action: 'shim', why: 'local edits, replaced (--force)' } : { file, command, action: 'keep', why: 'differs from every known copy: move its changes into devkit first, or use --force' };
  });
}

export function cmdInit(args, ctx) {
  const root = ctx.root; const dry = args.includes('--dry-run'); const force = args.includes('--force');
  const file = path.join(root, MANIFEST); let status = 0;
  if (fs.existsSync(file) && !force) console.log(`init: ${MANIFEST} exists (kept; --force rewrites it)`);
  else {
    const m = detect(root);
    if (opt(args, '--name')) m.project.name = opt(args, '--name');
    if (opt(args, '--title')) m.project.title = opt(args, '--title');
    if (opt(args, '--kind')) m.project.kind = opt(args, '--kind');
    const { errors } = checkManifest(m);
    if (errors.length) { console.error(`init: the manifest would be invalid:\n  ${errors.join('\n  ')}`); return 1; }
    if (!dry) fs.writeFileSync(file, JSON.stringify(m, null, 2) + '\n');
    console.log(`init: ${dry ? 'would write' : 'wrote'} ${MANIFEST} (devkit ${VERSION}, ${m.project.name}${m.standards ? `, ${Object.keys(m.standards).length} standards` : ''}${m.lab ? ', lab' : ''}${m.progress ? ', progress' : ''})`);
  }
  if (args.includes('--shims')) {
    for (const s of planShims(root, { force })) {
      if (s.action === 'missing') continue;
      if (s.action === 'shim') {
        if (!dry) { const p = path.join(root, s.file); fs.writeFileSync(p, shimText(s.file, s.command)); fs.chmodSync(p, 0o755); }
        console.log(`init: ${dry ? 'would replace' : 'replaced'} ${s.file} with a shim for icesuite ${s.command} (${s.why})`);
      } else {
        console.log(`init: ${s.action === 'keep' ? 'kept' : 'skipped'} ${s.file}: ${s.why}`);
        if (s.action === 'keep') status = 1;
      }
    }
  }
  return status;
}

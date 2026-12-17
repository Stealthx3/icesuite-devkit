// icesuite audit: every repository against the standards, in one Markdown report and one JSON file.
//   icesuite audit [--workspace DIR]... [--ai-assets DIR] [--out DIR] [--only a,b] [--latest X.Y.Z]
//                  [--no-checks] [--expect a,b,…]
// It reads, never writes, inside repositories and ai-assets. Exit 1 when any finding is a failure.
//
// Checks (ids usable in a manifest's audit.skip / audit.intended):
//   pin             .icesuite.json present, valid, and on the latest devkit
//   standard-copy   each docs/standards/*-STANDARD.md against the ai-assets master, byte for byte
//   script-copy     scripts/<tool> copies: shim (ok), devkit's own or a known retired copy (move it), or unknown (drift)
//   lab-pool        lab.env must not put guests in libvirt's default pool (VM Lab Standard §4)
//   repo-check      the Repo Structure Standard's own check, where adopted
//   pii             the PII Redaction Standard's own scan, where adopted
//   drift           across repositories: copies of one tool that differ while claiming the same version
//   devkit-tool     devkit's own tools/ against the scripts in the ai-assets masters (lib/tool-masters.json)
//   plugin:<name>   a plug-in's own check (package.json icesuite.audit), run once for the machine
//   ai-assets       the ai-assets folder's own consistency audit (formerly tools/asset-audit)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { VERSION } from './version.mjs';
import { loadManifest, compareVersions } from './manifest.mjs';
import { expandHome, labEnv } from './machine.mjs';
import { findPlugins } from './plugins.mjs';
import { SHIMS, TOOL_FILE, sha256, knownCopies, isShim } from './shims.mjs';
import { auditTools } from './tool-masters.mjs';
import { fileURLToPath } from 'node:url';

const TOOLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools');
const tilde = (p) => String(p).replace(os.homedir(), '~');
const optAll = (args, k) => args.flatMap((a, i) => (a === k ? [args[i + 1]] : [])).filter(Boolean);
const opt = (args, k) => optAll(args, k)[0];
const LEVELS = ['fail', 'warn', 'note', 'ok'];

/** Repositories under the workspaces: children with a .git folder (linked worktrees, whose .git is a file, are skipped). */
export function listRepos(workspaces) {
  const out = [];
  for (const w of workspaces) {
    if (!fs.existsSync(w)) continue;
    for (const d of fs.readdirSync(w).sort()) {
      const p = path.join(w, d);
      try { if (fs.statSync(path.join(p, '.git')).isDirectory()) out.push({ name: d, dir: p, workspace: w }); } catch {}
    }
  }
  return out;
}

const titleVersion = (text) => { const m = text.split('\n', 1)[0].match(/\((v\d+(?:\.\d+)*)\)/); return m ? m[1] : null; };
const scriptVersion = (text) => { const m = text.split('\n').slice(0, 4).join('\n').match(/Standard v(\d+(?:\.\d+)*)|STANDARD v(\d+(?:\.\d+)*)/); return m ? 'v' + (m[1] || m[2]) : null; };

/** Run a devkit tool read-only in a repository; returns { status, last } (its summary line). */
function runTool(file, args, cwd) {
  const r = spawnSync(process.execPath, [path.join(TOOLS, file), ...args], { cwd, encoding: 'utf8', timeout: 180000, maxBuffer: 64 << 20, env: { ...process.env, CLAUDE_PROJECT_DIR: cwd } });
  const lines = `${r.stdout || ''}`.trim().split('\n').filter(Boolean);
  return { status: r.status, last: (lines.at(-1) || (r.error ? r.error.message : (r.stderr || '').trim().split('\n').at(-1)) || '').trim() };
}

/** Audit one repository. Returns { name, pin, standards, findings: [{ check, level, path, msg }] }. */
export function auditRepo(repo, { masters, latest, checks = true }) {
  const F = []; const add = (check, level, p, msg) => F.push({ check, level, path: p, msg });
  const exists = (p) => fs.existsSync(path.join(repo.dir, p));
  const m = loadManifest(repo.dir);
  const skip = new Set((m.data && m.data.audit && m.data.audit.skip) || []);
  const intended = (m.data && m.data.audit && m.data.audit.intended) || [];

  // pin
  let pin = null;
  if (!m.exists) add('pin', 'note', '.icesuite.json', 'not on devkit yet (no .icesuite.json)');
  else if (m.errors.length) add('pin', 'fail', '.icesuite.json', `invalid: ${m.errors.slice(0, 3).join('; ')}${m.errors.length > 3 ? ' …' : ''}`);
  else {
    pin = m.data.devkit; const c = compareVersions(pin, latest);
    add('pin', c < 0 ? 'warn' : 'ok', '.icesuite.json', c < 0 ? `pins devkit ${pin}; latest is ${latest}` : `pins devkit ${pin}`);
  }

  // standard-copy
  const standards = {};
  for (const dir of ['docs/standards', '.']) {
    if (!exists(dir)) continue;
    for (const f of fs.readdirSync(path.join(repo.dir, dir)).filter((x) => /^[A-Z0-9-]+-STANDARD\.md$/.test(x)).sort()) {
      const rel = path.posix.join(dir, f).replace(/^\.\//, '');
      const text = fs.readFileSync(path.join(repo.dir, rel), 'utf8'); const v = titleVersion(text);
      standards[f.slice(0, -3)] = v;
      if (dir === '.') add('standard-copy', 'warn', rel, 'standard at the root; it belongs in docs/standards/');
      if (!masters) continue;
      const mp = path.join(masters, f);
      if (!fs.existsSync(mp)) { add('standard-copy', 'warn', rel, `no master ${f} in ai-assets`); continue; }
      const mt = fs.readFileSync(mp, 'utf8'); const mv = titleVersion(mt);
      if (mt === text) { add('standard-copy', 'ok', rel, `matches the master (${v})`); continue; }
      const c = v && mv ? compareVersions(v.slice(1), mv.slice(1)) : 0;
      if (c < 0) add('standard-copy', 'warn', rel, `copy is ${v}, master is ${mv}: update the copy`);
      else if (c > 0) add('standard-copy', 'fail', rel, `copy claims ${v}, newer than the master ${mv}`);
      else add('standard-copy', 'fail', rel, `differs from the master while both say ${v}`);
    }
  }

  // script-copy
  const known = knownCopies(); const copies = {};
  for (const [file, command] of Object.entries(SHIMS)) {
    if (!exists(file)) continue;
    const buf = fs.readFileSync(path.join(repo.dir, file)); const text = buf.toString('utf8');
    if (isShim(text)) { add('script-copy', 'ok', file, `shim for icesuite ${command}`); continue; }
    const h = sha256(buf); const tool = TOOL_FILE[command];
    copies[tool] = { hash: h, version: scriptVersion(text) };
    const own = sha256(fs.readFileSync(path.join(TOOLS, tool)));
    if (h === own) add('script-copy', 'warn', file, `copy identical to devkit's: replace with a shim (icesuite init --shims)`);
    else if ((known[tool] || []).includes(h)) add('script-copy', 'warn', file, `a known retired copy (${h.slice(0, 12)}): move to icesuite ${command}`);
    else add('script-copy', 'fail', file, `differs from every known copy (${h.slice(0, 12)}): local edits to fold into devkit or drop`);
  }

  // lab-pool
  if (exists('lab.env')) {
    const pool = (fs.readFileSync(path.join(repo.dir, 'lab.env'), 'utf8').match(/^\s*LAB_POOL=["']?([^"'\s#]*)/m) || [])[1];
    if (pool === 'default') add('lab-pool', 'fail', 'lab.env', 'LAB_POOL=default: lab disks belong in the lab pool, not libvirt\'s default (VM Lab Standard §4)');
    else add('lab-pool', 'ok', 'lab.env', pool ? `LAB_POOL=${pool}` : 'no LAB_POOL (lab.sh or machine.json default)');
  }

  // each standard's own check
  if (checks) {
    if (standards['REPO-STRUCTURE-STANDARD'] && !skip.has('repo-check')) {
      const r = runTool('repo-check.mjs', ['check'], repo.dir);
      add('repo-check', r.status === 0 ? 'ok' : 'fail', '.', r.last);
    }
    if (standards['PII-REDACTION-STANDARD'] && !skip.has('pii')) {
      const r = runTool('pii-scan.mjs', ['scan'], repo.dir);
      add('pii', r.status === 0 ? 'ok' : 'fail', '.', r.last);
    }
  }

  // skips and intended differences
  const out = F.filter((f) => !skip.has(f.check)).map((f) => {
    const i = intended.find((x) => x.check === f.check && x.path === f.path);
    return i && f.level !== 'ok' ? { ...f, level: 'note', msg: `${f.msg} (intended: ${i.why})` } : f;
  });
  return { name: repo.name, dir: repo.dir, pin, standards, copies, findings: out };
}

/** Cross-repository drift: one tool's copies that differ while claiming the same standard version. */
export function crossDrift(results) {
  const byTool = {};
  for (const r of results) for (const [tool, c] of Object.entries(r.copies)) (byTool[tool] ??= []).push({ repo: r.name, ...c });
  const out = [];
  for (const [tool, list] of Object.entries(byTool)) {
    const byVersion = {};
    for (const c of list) (byVersion[c.version || '?'] ??= []).push(c);
    for (const [v, cs] of Object.entries(byVersion)) {
      const hashes = [...new Set(cs.map((c) => c.hash))];
      if (hashes.length > 1) out.push({ check: 'drift', level: 'fail', tool, version: v, msg: `${tool}: ${hashes.length} different copies all claiming ${v}: ${hashes.map((h) => `${cs.filter((c) => c.hash === h).map((c) => c.repo).join(', ')} (${h.slice(0, 12)})`).join(' vs ')}` });
    }
  }
  return out;
}

/**
 * The checks plug-ins declare (package.json icesuite.audit), run once each: plug-ins listed by any audited
 * repository and installed. Each prints {"findings": [{level, id, where, text}]}; anything else is one warning.
 */
export function pluginChecks(repos, { env = {}, devkitDir } = {}) {
  const seen = new Map();
  for (const r of repos) for (const p of findPlugins(loadManifest(r.dir), { ...process.env, ...env })) if (p.audit && !seen.has(p.dir)) seen.set(p.dir, p);
  const LEVEL = { fail: 'fail', error: 'fail', warn: 'warn', warning: 'warn', note: 'note', info: 'note', ok: 'ok' };
  return [...seen.values()].map((p) => {
    const [file, ...args] = p.audit;
    const r = spawnSync(process.execPath, [path.resolve(p.dir, file), ...args], {
      encoding: 'utf8', timeout: 120000, maxBuffer: 32 << 20,
      env: { ...process.env, ...env, ICESUITE_DEVKIT: devkitDir, ICESUITE_DEVKIT_VERSION: VERSION },
    });
    const check = `plugin:${p.name}`;
    let findings;
    try {
      findings = JSON.parse(r.stdout).findings.map((f) => ({
        check, level: LEVEL[String(f.level).toLowerCase()] || 'warn', path: String(f.where ?? ''), msg: `${f.id ? `[${f.id}] ` : ''}${f.text ?? ''}`,
      }));
    } catch {
      findings = [{ check, level: 'warn', path: `${p.name} ${p.audit.join(' ')}`, msg: `no readable findings (exit ${r.status ?? r.signal}): ${(r.stderr || r.error?.message || '').trim().split('\n').at(-1) || 'no output'}` }];
    }
    return { plugin: p.name, version: p.version, findings };
  });
}

function assetAudit(masters) {
  if (!masters) return null;
  const r = spawnSync(process.execPath, [path.join(TOOLS, 'asset-audit.mjs'), masters, '--json'], { encoding: 'utf8', timeout: 120000, maxBuffer: 32 << 20 });
  try { const j = JSON.parse(r.stdout); return { status: r.status, files: j.files, issues: j.issues }; }
  catch { return { status: r.status ?? 2, files: {}, issues: [{ level: 'error', file: '(audit)', check: 'run', msg: (r.stderr || r.error?.message || 'no output').trim().split('\n').at(-1) }] }; }
}

export function toMarkdown(rep) {
  const L = [];
  const count = (fs_, lvl) => fs_.filter((f) => f.level === lvl).length;
  L.push(`# IceSuite audit · ${rep.generated.slice(0, 10)}`, '');
  L.push(`devkit ${rep.devkit} (latest ${rep.latest}) · ${rep.repos.length} repositories · workspaces ${rep.workspaces.map(tilde).join(', ')} · ai-assets ${rep.aiAssets ? tilde(rep.aiAssets) : 'not set'}`, '');
  L.push(`**${rep.summary.fail} fail · ${rep.summary.warn} warn · ${rep.summary.note} note**`, '');
  if (rep.missing.length) L.push(`Not found in the workspaces: ${rep.missing.join(', ')}`, '');
  L.push('| Repository | Pin | Standards | Fail | Warn | Note |', '| --- | --- | --- | --- | --- | --- |');
  for (const r of rep.repos) L.push(`| ${r.name} | ${r.pin || '—'} | ${Object.entries(r.standards).map(([k, v]) => `${k.replace('-STANDARD', '')} ${v || '?'}`).join(', ') || '—'} | ${count(r.findings, 'fail')} | ${count(r.findings, 'warn')} | ${count(r.findings, 'note')} |`);
  L.push('');
  if (rep.drift.length) { L.push('## Drift across repositories', ''); for (const d of rep.drift) L.push(`- **fail** ${d.msg}`); L.push(''); }
  if (rep.devkitTools) {
    const t = rep.devkitTools;
    L.push("## devkit's tools", '', `${count(t, 'ok')} of ${t.length} in line with their ai-assets masters`, '');
    for (const lvl of ['fail', 'warn', 'note']) for (const f of t.filter((x) => x.level === lvl)) L.push(`- **${lvl}** \`${f.check}\` ${f.path}: ${f.msg}`);
    if (count(t, 'ok') < t.length) L.push('');
  }
  for (const r of rep.repos) {
    const shown = r.findings.filter((f) => f.level !== 'ok');
    if (!shown.length) continue;
    L.push(`## ${r.name}`, '');
    for (const lvl of ['fail', 'warn', 'note']) for (const f of shown.filter((x) => x.level === lvl)) L.push(`- **${lvl}** \`${f.check}\` ${f.path}: ${f.msg}`);
    L.push('');
  }
  if (rep.pluginChecks && rep.pluginChecks.length) {
    L.push('## Plug-in checks', '');
    for (const pc of rep.pluginChecks) {
      const shown = pc.findings.filter((f) => f.level !== 'ok');
      L.push(`${pc.plugin} ${pc.version}: ${count(pc.findings, 'fail')} fail · ${count(pc.findings, 'warn')} warn · ${count(pc.findings, 'note')} note`, '');
      for (const lvl of ['fail', 'warn', 'note']) for (const f of shown.filter((x) => x.level === lvl)) L.push(`- **${lvl}** \`${f.check}\` ${f.path}: ${f.msg}`);
      if (shown.length) L.push('');
    }
  }
  if (rep.assetAudit) {
    const a = rep.assetAudit; const iss = a.issues.filter((i) => i.level !== 'info');
    L.push('## ai-assets', '', `${Object.keys(a.files || {}).length} standards · ${a.issues.filter((i) => i.level === 'error').length} errors · ${a.issues.filter((i) => i.level === 'warn').length} warnings`, '');
    for (const i of iss) L.push(`- **${i.level === 'error' ? 'fail' : 'warn'}** \`${i.check}\` ${i.file}: ${i.msg}`);
    L.push('');
  }
  return L.join('\n');
}

export async function cmdAudit(args, ctx) {
  const md = ctx.machine.data || {};
  const workspaces = (optAll(args, '--workspace').length ? optAll(args, '--workspace') : md.workspaces || []).map((w) => path.resolve(expandHome(w)));
  if (!workspaces.length) { console.error('audit: no workspaces (set "workspaces" in machine.json, or pass --workspace DIR)'); return 2; }
  const aiAssets = opt(args, '--ai-assets') || md.aiAssets; const masters = aiAssets ? path.resolve(expandHome(aiAssets)) : null;
  if (masters && !fs.existsSync(masters)) { console.error(`audit: ai-assets folder ${tilde(masters)} not found`); return 2; }
  const latest = opt(args, '--latest') || VERSION;
  const only = opt(args, '--only') ? new Set(opt(args, '--only').split(',')) : null;
  const expect = opt(args, '--expect') ? opt(args, '--expect').split(',') : [];
  const outDir = path.resolve(expandHome(opt(args, '--out') || path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local/state'), 'icesuite', 'audit')));

  const repos = listRepos(workspaces).filter((r) => !only || only.has(r.name));
  const results = repos.map((r) => { process.stderr.write(`audit: ${r.name}\n`); return auditRepo(r, { masters, latest, checks: !args.includes('--no-checks') }); });
  const drift = crossDrift(results);
  const asset = assetAudit(masters);
  const devkitTools = masters ? auditTools(masters) : null;
  const plugins = args.includes('--no-plugin-checks') ? [] : pluginChecks(repos, { env: labEnv(ctx.machine), devkitDir: path.resolve(TOOLS, '..') });
  const all = [...results.flatMap((r) => r.findings), ...drift, ...(devkitTools || []), ...plugins.flatMap((p) => p.findings), ...(asset ? asset.issues.map((i) => ({ level: i.level === 'error' ? 'fail' : i.level === 'warn' ? 'warn' : 'note' })) : [])];
  const summary = Object.fromEntries(LEVELS.map((l) => [l, all.filter((f) => f.level === l).length]));
  const rep = {
    generated: new Date().toISOString(), devkit: VERSION, latest, workspaces, aiAssets: masters,
    missing: expect.filter((e) => !repos.some((r) => r.name === e)),
    summary, drift, devkitTools, pluginChecks: plugins, assetAudit: asset,
    repos: results.map(({ dir, copies, ...r }) => ({ ...r, path: tilde(dir) })),
  };
  if (rep.missing.length) summary.warn += rep.missing.length;
  fs.mkdirSync(outDir, { recursive: true });
  const stem = path.join(outDir, `audit-${rep.generated.slice(0, 10)}`);
  fs.writeFileSync(`${stem}.md`, toMarkdown(rep) + '\n');
  fs.writeFileSync(`${stem}.json`, JSON.stringify(rep, null, 2) + '\n');
  console.log(`audit: ${results.length} repositories · ${summary.fail} fail · ${summary.warn} warn · ${summary.note} note`);
  for (const r of results) {
    const f = r.findings.filter((x) => x.level === 'fail').length, w = r.findings.filter((x) => x.level === 'warn').length;
    console.log(`  ${f ? '✗' : w ? '!' : '✓'} ${r.name.padEnd(24)} ${r.pin ? `pin ${r.pin}` : 'no pin'} · ${f} fail · ${w} warn`);
  }
  for (const d of drift) console.log(`  ✗ drift: ${d.msg}`);
  if (devkitTools) {
    const bad = devkitTools.filter((f) => f.level !== 'ok');
    console.log(`  ${bad.some((f) => f.level === 'fail') ? '✗' : bad.length ? '!' : '✓'} devkit tools: ${devkitTools.length - bad.length} of ${devkitTools.length} in line with their masters`);
    for (const f of bad.filter((x) => x.level !== 'note')) console.log(`    ${f.level}: ${f.path}: ${f.msg}`);
  }
  for (const pc of plugins) {
    const f = pc.findings.filter((x) => x.level === 'fail').length, w = pc.findings.filter((x) => x.level === 'warn').length;
    console.log(`  ${f ? '✗' : w ? '!' : '✓'} plug-in ${pc.plugin}: ${f} fail · ${w} warn`);
    for (const x of pc.findings.filter((y) => y.level === 'fail' || y.level === 'warn')) console.log(`    ${x.level}: ${x.path}: ${x.msg}`);
  }
  if (asset) console.log(`  ${asset.status ? '✗' : '✓'} ai-assets: ${asset.issues.filter((i) => i.level === 'error').length} errors · ${asset.issues.filter((i) => i.level === 'warn').length} warnings`);
  if (rep.missing.length) console.log(`  ! not found: ${rep.missing.join(', ')}`);
  console.log(`report: ${tilde(stem)}.md · ${tilde(stem)}.json`);
  return summary.fail ? 1 : 0;
}

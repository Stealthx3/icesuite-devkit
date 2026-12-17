// icesuite audit on a scratch workspace: a clean repository passes, and each planted mismatch is caught.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const BIN = path.resolve(here, '../bin/icesuite.mjs');
const TOOLS = path.resolve(here, '../tools');
const VERSION = JSON.parse(fs.readFileSync(path.join(here, '../package.json'), 'utf8')).version;
const STD = '# Demo Standard (v1.2)\n\n## 1. What it is\n\nA standard.\n';

function workspace() {
  const w = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'icesuite-audit-')));
  const assets = path.join(w, '_assets'); fs.mkdirSync(assets); fs.writeFileSync(path.join(assets, 'DEMO-STANDARD.md'), STD);
  const ws = path.join(w, 'git'); fs.mkdirSync(ws);
  const mk = (name, { std = STD, manifest = true, scripts = {}, labEnv = null, extra = {} } = {}) => {
    const d = path.join(ws, name); fs.mkdirSync(path.join(d, '.git'), { recursive: true }); fs.mkdirSync(path.join(d, 'docs/standards'), { recursive: true });
    fs.writeFileSync(path.join(d, 'docs/standards/DEMO-STANDARD.md'), std);
    if (manifest) fs.writeFileSync(path.join(d, '.icesuite.json'), JSON.stringify({ schemaVersion: 1, devkit: VERSION, project: { name }, ...extra }));
    for (const [f, text] of Object.entries(scripts)) { fs.mkdirSync(path.join(d, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(d, f), text); }
    if (labEnv) fs.writeFileSync(path.join(d, 'lab.env'), labEnv);
    return d;
  };
  return { w, ws, assets, mk };
}
const audit = (W, extra = [], env = {}) => {
  const out = path.join(W.w, 'report');
  const r = spawnSync(process.execPath, [BIN, 'audit', '--workspace', W.ws, '--ai-assets', W.assets, '--out', out, '--no-checks', ...extra], { encoding: 'utf8', env: { ...process.env, ICESUITE_MACHINE: path.join(W.w, 'none.json'), ...env } });
  const json = fs.readdirSync(out).find((f) => f.endsWith('.json'));
  return { ...r, rep: JSON.parse(fs.readFileSync(path.join(out, json), 'utf8')), md: fs.readFileSync(path.join(out, json.replace('.json', '.md')), 'utf8') };
};
const findings = (rep, name) => rep.repos.find((r) => r.name === name).findings;

test('a clean repository passes; the report files are written', () => {
  const W = workspace(); W.mk('clean');
  const r = audit(W);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.rep.summary.fail, 0);
  assert.match(r.md, /^# IceSuite audit/);
  assert.ok(findings(r.rep, 'clean').some((f) => f.check === 'standard-copy' && f.level === 'ok'));
});

test('planted: a standard copy edited without a version bump fails', () => {
  const W = workspace(); W.mk('clean'); W.mk('planted', { std: STD + '\nOne extra line.\n' });
  const r = audit(W);
  assert.equal(r.status, 1);
  assert.ok(findings(r.rep, 'planted').some((f) => f.check === 'standard-copy' && f.level === 'fail' && /both say v1\.2/.test(f.msg)));
  assert.equal(findings(r.rep, 'clean').filter((f) => f.level === 'fail').length, 0, 'nothing false on the clean one');
});

test('an older copy warns; a newer one fails', () => {
  const W = workspace(); W.mk('older', { std: STD.replace('v1.2', 'v1.1') + 'x' }); W.mk('newer', { std: STD.replace('v1.2', 'v1.3') });
  const r = audit(W);
  assert.ok(findings(r.rep, 'older').some((f) => f.level === 'warn' && /copy is v1\.1, master is v1\.2/.test(f.msg)));
  assert.ok(findings(r.rep, 'newer').some((f) => f.level === 'fail' && /newer than the master/.test(f.msg)));
});

test('script copies: devkit copy and retired copies warn, an unknown edit fails, drift across repositories fails', () => {
  const W = workspace();
  const icefinProgress = fs.readFileSync(path.join(here, 'golden/old/progress.icefin.mjs'), 'utf8');
  const masterProgress = fs.readFileSync(path.join(here, 'golden/old/progress.audiocaps.mjs'), 'utf8');
  W.mk('a', { scripts: { 'scripts/progress.mjs': icefinProgress, 'scripts/pii-scan.mjs': fs.readFileSync(path.join(TOOLS, 'pii-scan.mjs'), 'utf8') } });
  W.mk('b', { scripts: { 'scripts/progress.mjs': masterProgress, 'scripts/repo-check.mjs': '// REPO-STRUCTURE-STANDARD v1, edited\n' } });
  W.mk('c', { scripts: { 'scripts/lab.sh': '#!/usr/bin/env bash\n# icesuite-devkit shim: moved\n' } });
  const r = audit(W);
  assert.ok(findings(r.rep, 'a').some((f) => f.path === 'scripts/pii-scan.mjs' && f.level === 'warn' && /identical to devkit/.test(f.msg)));
  assert.ok(findings(r.rep, 'a').some((f) => f.path === 'scripts/progress.mjs' && f.level === 'warn' && /a known retired copy/.test(f.msg)));
  assert.ok(findings(r.rep, 'b').some((f) => f.path === 'scripts/repo-check.mjs' && f.level === 'fail'));
  assert.ok(findings(r.rep, 'c').some((f) => f.path === 'scripts/lab.sh' && f.level === 'ok'));
  assert.ok(r.rep.drift.some((d) => d.tool === 'progress.mjs' && /2 different copies all claiming v1/.test(d.msg)));
});

test('pins: missing is a note, behind is a warn, invalid fails; lab pool "default" fails', () => {
  const W = workspace();
  W.mk('nopin', { manifest: false }); W.mk('old', { extra: { devkit: '0.0.1' } }); W.mk('bad', { extra: { devkit: 'latest' } });
  W.mk('pool', { labEnv: 'LAB_PROJECT=x\nLAB_POOL=default\n' });
  const r = audit(W);
  assert.ok(findings(r.rep, 'nopin').some((f) => f.check === 'pin' && f.level === 'note'));
  assert.ok(findings(r.rep, 'old').some((f) => f.check === 'pin' && f.level === 'warn'));
  assert.ok(findings(r.rep, 'bad').some((f) => f.check === 'pin' && f.level === 'fail'));
  assert.ok(findings(r.rep, 'pool').some((f) => f.check === 'lab-pool' && f.level === 'fail'));
});

test('intended differences become notes; skipped checks disappear; worktrees are not repositories', () => {
  const W = workspace();
  W.mk('x', { std: STD + 'local\n', extra: { audit: { intended: [{ check: 'standard-copy', path: 'docs/standards/DEMO-STANDARD.md', why: 'adds a pool section' }], skip: ['pin'] } } });
  const wt = path.join(W.ws, 'x-worktree'); fs.mkdirSync(wt); fs.writeFileSync(path.join(wt, '.git'), 'gitdir: ../x/.git/worktrees/w\n');
  const r = audit(W, ['--expect', 'x,missing-one']);
  const f = findings(r.rep, 'x');
  assert.ok(f.some((x) => x.level === 'note' && /intended: adds a pool section/.test(x.msg)));
  assert.ok(!f.some((x) => x.check === 'pin'));
  assert.deepEqual(r.rep.repos.map((x) => x.name), ['x']);
  assert.deepEqual(r.rep.missing, ['missing-one']);
  assert.equal(r.status, 0);
});

test('the ai-assets folder audit is folded in', () => {
  const W = workspace(); W.mk('clean');
  const r = audit(W);
  assert.ok(r.rep.assetAudit); assert.deepEqual(Object.keys(r.rep.assetAudit.files), ['DEMO-STANDARD.md']);
});

test("devkit's own tools: in line, behind a newer master, changed without a bump, newer than the master, no master", async () => {
  const { auditTools, TOOL_MASTERS } = await import('../lib/tool-masters.mjs'); const { sha256 } = await import('../lib/shims.mjs');
  const script = '#!/usr/bin/env node\n// demo\n', edited = script + '// changed\n';
  const md = (v, body) => `# Demo Standard (${v})\n\n\`\`\`bash\nnode demo.mjs\n\`\`\`\n\n\`\`\`js\n${body}\`\`\`\n`;
  const check = (text, rec = {}) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'icesuite-masters-')); if (text !== null) fs.writeFileSync(path.join(d, 'DEMO-STANDARD.md'), text);
    return auditTools(d, { 'demo.mjs': { standard: 'DEMO-STANDARD', version: 'v1.1', sha256: sha256(script), ...rec } })[0];
  };
  assert.equal(check(md('v1.1', script)).level, 'ok');
  assert.equal(check(md('v1.2', script)).level, 'ok', 'a new version with the same script needs no tool change');
  let f = check(md('v1.2', edited)); assert.equal(f.level, 'warn'); assert.match(f.msg, /follows DEMO-STANDARD v1\.1, the master is v1\.2/);
  f = check(md('v1.1', edited)); assert.equal(f.level, 'fail'); assert.match(f.msg, /changed while both say v1\.1/);
  f = check(md('v1', edited)); assert.equal(f.level, 'fail'); assert.match(f.msg, /newer than the master v1$/);
  assert.equal(check('# Demo Standard (v1.1)\n').level, 'warn'); assert.equal(check(null).level, 'note');
  // The records themselves: every tool has one, its header names the recorded version, and a verbatim tool is that script.
  assert.deepEqual(Object.keys(TOOL_MASTERS).sort(), fs.readdirSync(TOOLS).filter((x) => /\.(mjs|sh)$/.test(x)).sort());
  for (const [tool, rec] of Object.entries(TOOL_MASTERS)) {
    const text = fs.readFileSync(path.join(TOOLS, tool), 'utf8');
    if (rec.version) assert.match(text.split('\n')[1], new RegExp(`standard ${rec.version.replace('.', '\\.')}(?![.\\d]*\\d)`, 'i'), tool);
    if (rec.verbatim) assert.equal(sha256(text), rec.sha256, `${tool} is recorded as verbatim`);
  }
});

test('the report lists a devkit tool that fell behind its master', () => {
  const W = workspace(); W.mk('clean');
  fs.writeFileSync(path.join(W.assets, 'POST-MORTEM-STANDARD.md'), '# Post-Mortem Standard (v9)\n\n```js\n#!/usr/bin/env node\n// new\n```\n');
  const r = audit(W);
  assert.ok(r.rep.devkitTools.some((f) => f.path === 'tools/postmortem.mjs' && f.level === 'warn' && /the master is v9/.test(f.msg)));
  assert.match(r.stdout, /warn: tools\/postmortem\.mjs/); assert.match(r.md, /## devkit's tools[\s\S]*tools\/postmortem\.mjs/);
});

test('plug-in checks run once and their findings join the report', () => {
  const W = workspace(); const p = path.join(W.w, 'plugins', 'icesuite-labx');
  fs.mkdirSync(path.join(p, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(p, 'package.json'), JSON.stringify({ name: 'icesuite-labx', version: '0.1.0', icesuite: { commands: { labx: 'bin/labx.mjs' }, audit: 'bin/labx.mjs guests --json' } }));
  const runs = path.join(W.w, 'runs');
  fs.writeFileSync(path.join(p, 'bin/labx.mjs'), [
    "import fs from 'node:fs';",
    `fs.appendFileSync(${JSON.stringify(runs)}, process.argv.slice(2).join(' ') + '\\n');`,
    'console.log(JSON.stringify({ findings: [',
    "  { level: 'fail', id: 'guest-cap', where: 'host', text: '4 IceSuite guests running, the cap is 3' },",
    "  { level: 'info', id: 'pool', where: 'VMDisks', text: '120 GB free' },",
    "  { level: 'ok', id: 'paused', where: 'host', text: 'none paused' } ] }));",
    'process.exit(1);',
  ].join('\n'));
  W.mk('one', { extra: { plugins: { 'icesuite-labx': '0.1.0' } } }); W.mk('two', { extra: { plugins: { 'icesuite-labx': '0.1.0' } } });
  const r = audit(W, [], { ICESUITE_PLUGIN_PATH: path.join(W.w, 'plugins') });
  assert.equal(fs.readFileSync(runs, 'utf8').trim().split('\n').length, 1, 'once, though two repositories list it');
  const pc = r.rep.pluginChecks[0];
  assert.equal(pc.plugin, 'icesuite-labx');
  assert.deepEqual(pc.findings.map((f) => [f.check, f.level]), [['plugin:icesuite-labx', 'fail'], ['plugin:icesuite-labx', 'note'], ['plugin:icesuite-labx', 'ok']]);
  assert.equal(r.status, 1, 'a plug-in failure fails the audit');
  assert.match(r.stdout, /✗ plug-in icesuite-labx: 1 fail · 0 warn/);
  assert.match(r.md, /## Plug-in checks[\s\S]*\[guest-cap\] 4 IceSuite guests running/);
  assert.equal(audit(W, ['--no-plugin-checks'], { ICESUITE_PLUGIN_PATH: path.join(W.w, 'plugins') }).rep.pluginChecks.length, 0);
});

test('a plug-in check with unreadable output is one warning', () => {
  const W = workspace(); const p = path.join(W.w, 'plugins', 'icesuite-bad');
  fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(p, 'package.json'), JSON.stringify({ name: 'icesuite-bad', version: '1.0.0', icesuite: { audit: 'check.mjs' } }));
  fs.writeFileSync(path.join(p, 'check.mjs'), 'console.log("not json"); console.error("boom");');
  W.mk('one', { extra: { plugins: { 'icesuite-bad': '1.0.0' } } });
  const f = audit(W, [], { ICESUITE_PLUGIN_PATH: path.join(W.w, 'plugins') }).rep.pluginChecks[0].findings;
  assert.equal(f.length, 1); assert.equal(f[0].level, 'warn'); assert.match(f[0].msg, /no readable findings.*boom/);
});


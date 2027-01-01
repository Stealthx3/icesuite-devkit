// The icesuite dispatcher. Each command is a function of (args, ctx) returning an exit code.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { VERSION } from './version.mjs';
import { findRoot, loadManifest, compareVersions, section } from './manifest.mjs';
import { loadMachine, labEnv } from './machine.mjs';
import { findPlugins, pluginCommand, pluginLab, pluginPlace, repoPlugin, repoPluginHint } from './plugins.mjs';
import { cmdInit } from './init.mjs';
import { cmdUpdate } from './update.mjs';
import { fileURLToPath } from 'node:url';

const TOOLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools');
const tilde = (p) => p.replace(os.homedir(), '~');

/** Run a packaged tool with inherited stdio; returns its exit code. */
function tool(bin, args, { env = {}, cwd = process.cwd() } = {}) {
  const r = spawnSync(bin, args, { stdio: 'inherit', cwd, env: { ...process.env, ...env } });
  if (r.error) { console.error(`icesuite: cannot run ${bin}: ${r.error.message}`); return 127; }
  return r.status ?? (r.signal ? 128 + (os.constants.signals[r.signal] || 0) : 1);
}
const node = (script, args, opts) => tool(process.execPath, [path.join(TOOLS, script), ...args], opts);

export const COMMANDS = {
  lab: {
    help: 'libvirt lab guests (VM Lab Standard): doctor, up, run, exec, push, pull, put, snap, down …',
    run(args, ctx) {
      const env = { LAB_ROOT: ctx.root, ...labEnv(ctx.machine) };
      const lab = section(ctx.manifest, 'lab', {});
      if (lab.env && process.env.LAB_ENV === undefined && lab.env !== 'lab.env') env.LAB_ENV = lab.env;
      // A subcommand lab.sh doesn't have goes to the plug-in that declares it (icesuite-lab: server, image …).
      const plug = args[0] && !LAB_SUBCOMMANDS.includes(args[0]) ? pluginLab(ctx.plugins, args[0]) : null;
      if (plug) return tool(process.execPath, [plug.file, ...args], { env: { ...env, ...pluginEnv(ctx) } });
      if (args[0] && !LAB_SUBCOMMANDS.includes(args[0]) && unseenRepoPlugin(ctx, `lab ${args[0]}`, (rp) => rp.labSubcommands.includes(args[0]))) return 2;
      // lab up: a plug-in's placement hook picks the host before a new guest is created (lab.sh place_guest).
      const place = args[0] === 'up' ? pluginPlace(ctx.plugins) : null;
      if (place) Object.assign(env, pluginEnv(ctx), { LAB_PLACE_NODE: process.execPath, LAB_PLACE_SCRIPT: place.file, LAB_PLACE_ARGS: place.args.join(' '), LAB_PLACE_FROM: place.plugin.name });
      return tool('bash', [path.join(TOOLS, 'lab.sh'), ...args], { env });
    },
  },
  progress: {
    help: 'generate the progress page (and README badge) from the plan (Progress Bar Standard)',
    run(args, ctx) {
      const cfg = section(ctx.manifest, 'progress', {}).config;
      return node('progress.mjs', args.length || !cfg ? args : [path.resolve(ctx.root, cfg)]);
    },
  },
  alert: {
    help: 'phone alerts (Phone Alerts Standard): check, install, test, session-start, notify',
    run(args, ctx) {
      const backup = ctx.machine.data.alerts && ctx.machine.data.alerts.backup;
      return node('phone-alerts.mjs', args, { env: backup ? { ICESUITE_ALERT_BACKUP: JSON.stringify(backup) } : {} });
    },
  },
  pii: {
    help: 'PII scan (PII Redaction Standard): init, scan, fix, history, install-hooks; archive checks a release file',
    async run(args, ctx) {
      if (args[0] === 'archive') return (await import('./pii-archive.mjs')).cmdPiiArchive(args.slice(1), ctx);
      return node('pii-scan.mjs', args);
    },
  },
  'repo-check': { help: 'repository structure (Repo Structure Standard): check, scaffold, progress, log', run: (args) => node('repo-check.mjs', args) },
  postmortem: { help: 'post-mortem (Post-Mortem Standard): mine, check, report', run: (args) => node('postmortem.mjs', args) },
  locks: { help: "compare repositories' Cargo.lock files, or check them against a bundle's (--base)", run: async (args) => (await import('./locks.mjs')).cmdLocks(args) },
  init: { help: 'add .icesuite.json (and, with --shims, replace script copies with shims)', run: (args, ctx) => cmdInit(args, ctx) },
  update: { help: 'move the pin to this devkit version, changelog shown first; --standards also updates the copied standards', run: (args, ctx) => cmdUpdate(args, ctx) },
  audit: { help: 'check every repository against the standards; one Markdown and one JSON report', run: async (args, ctx) => (await import('./audit.mjs')).cmdAudit(args, ctx) },
  doctor: { help: 'check .icesuite.json, machine.json, plug-ins and the devkit pin', run: (args, ctx) => doctor(ctx) },
  version: { help: 'print the devkit version', run: () => { console.log(VERSION); return 0; } },
  help: { help: 'this list', run: (args, ctx) => { usage(console.log, ctx); return 0; } },
};
/** lab.sh's own subcommands; a plug-in can't replace them. */
export const LAB_SUBCOMMANDS = ['doctor', 'up', 'view', 'ip', 'ssh', 'exec', 'push', 'run', 'pull', 'put', 'snap', 'revert', 'snaps', 'down', 'destroy', 'list', 'hook', 'trim'];
/** What every plug-in process gets. */
export const pluginEnv = (ctx) => ({ ICESUITE_ROOT: ctx.root, ICESUITE_DEVKIT: path.resolve(TOOLS, '..'), ICESUITE_DEVKIT_VERSION: VERSION });
const QUIET = new Set(['version', 'help', 'doctor', 'update', 'init']); // no pin warning

function usage(out = console.log, ctx = null) {
  out(`icesuite ${VERSION} — the IceSuite standards' tools\n\nUsage: icesuite <command> [args]\n`);
  const extra = ctx ? ctx.plugins.flatMap((p) => [
    ...Object.keys(p.commands).map((c) => [c, `from ${p.name} ${p.version}`]),
    ...(p.lab ? p.lab.subcommands.filter((s) => !LAB_SUBCOMMANDS.includes(s)).map((s) => [`lab ${s}`, `from ${p.name} ${p.version}`]) : []),
  ]) : [];
  const rows = [...Object.entries(COMMANDS).map(([k, c]) => [k, c.help]), ...extra];
  const w = Math.max(...rows.map(([k]) => k.length));
  for (const [k, h] of rows) out(`  ${k.padEnd(w)}  ${h}`);
}

function context() {
  const root = findRoot();
  let manifest = loadManifest(root);
  const machine = loadMachine();
  const plugins = findPlugins(manifest);
  if (plugins.length) { // re-check with what the installed plug-ins declare they own
    const owned = Object.fromEntries(plugins.flatMap((p) => Object.keys(p.sections).map((s) => [s, p.name])));
    manifest = loadManifest(root, { owned });
  }
  return { root, manifest, machine, plugins };
}

export async function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === '-v' || cmd === '--version') return COMMANDS.version.run();
  const ctx = context();
  if (!cmd || cmd === '-h' || cmd === '--help') { usage(console.log, ctx); return cmd ? 0 : 2; }
  const c = COMMANDS[cmd];
  const plug = c ? null : pluginCommand(ctx.plugins, cmd);
  if (!c && !plug && unseenRepoPlugin(ctx, cmd, (rp) => rp.commands.includes(cmd))) return 2;
  if (!c && !plug) { console.error(`icesuite: unknown command "${cmd}"`); usage(console.error, ctx); return 2; }
  if (!QUIET.has(cmd)) pinWarning(ctx);
  if (plug) return tool(process.execPath, [plug.file, ...rest], { env: pluginEnv(ctx) });
  return await c.run(rest, ctx);
}

/** When this repository is a plug-in that declares `what` but devkit can't see it, say why on stderr; true if it did. */
function unseenRepoPlugin(ctx, what, declares) {
  const rp = repoPlugin(ctx.root, ctx.plugins, ctx.manifest);
  if (!rp || rp.seen || !declares(rp)) return false;
  console.error(`icesuite: "${what}" comes from the plug-in ${rp.name} in this repository, but devkit can't find that plug-in here.`);
  for (const l of repoPluginHint(rp, ctx.root)) console.error(`  ${l}`);
  return true;
}

/** One stderr line when the running devkit is not the repository's pin. */
function pinWarning(ctx) {
  const pin = ctx.manifest.data && ctx.manifest.data.devkit;
  if (!pin || process.env.ICESUITE_NO_PIN_WARNING || typeof pin !== 'string' || compareVersions(VERSION, pin) === 0) return;
  console.error(`icesuite: this is devkit ${VERSION}, but ${path.basename(ctx.root)} pins ${pin} (CI uses the pin; \`icesuite update\` moves it)`);
}

/** Manifest, machine file, plug-ins and pin. Exit 1 if anything blocks the tools; warnings don't. */
function doctor(ctx) {
  const lines = []; let fail = 0;
  const add = (level, msg) => { lines.push(`  ${{ ok: '✓', warn: '!', fail: '✗', info: '·' }[level]} ${msg}`); if (level === 'fail') fail++; };
  const major = +process.versions.node.split('.')[0];
  add(major >= 22 ? 'ok' : 'fail', `Node ${process.versions.node}${major >= 22 ? '' : ' (devkit needs 22 or later)'}`);

  const m = ctx.manifest;
  if (!m.exists) add('warn', `no .icesuite.json in ${tilde(ctx.root)} (run icesuite init)`);
  else {
    if (m.errors.length) { add('fail', `.icesuite.json has ${m.errors.length} problem(s):`); m.errors.forEach((e) => lines.push(`      ${e}`)); }
    else add('ok', `.icesuite.json valid (${m.data.project.name})`);
    m.warnings.forEach((w) => add('warn', w));
    if (m.data && typeof m.data.devkit === 'string') {
      const c = compareVersions(VERSION, m.data.devkit);
      add(c === 0 ? 'ok' : 'warn', c === 0 ? `devkit ${VERSION} matches the pin` : `this devkit is ${VERSION} but the repository pins ${m.data.devkit} (${c < 0 ? 'older' : 'newer'}; CI uses the pin)`);
    }
    for (const [name, want] of Object.entries((m.data && m.data.plugins) || {})) {
      const p = ctx.plugins.find((x) => x.name === name);
      if (!p) add('warn', `plug-in ${name} ${want} not installed (its commands are unavailable)`);
      else add(p.version === want ? 'ok' : 'warn', `plug-in ${name} ${p.version}${p.version === want ? '' : ` (pinned ${want})`}: ${Object.keys(p.commands).join(', ') || 'no commands'}`);
      for (const e of (p && p.sectionErrors) || []) add('fail', `${name}: ${e}`);
    }
    const rp = repoPlugin(ctx.root, ctx.plugins, m);
    if (rp && !rp.seen) {
      add('warn', `this repository is the plug-in ${rp.name}, but devkit can't find it (${[...rp.commands, ...rp.labSubcommands.map((x) => `lab ${x}`)].join(', ')} unavailable here)`);
      for (const l of repoPluginHint(rp, tilde(ctx.root))) lines.push(`      ${l}`);
    }
    for (const [key, rel] of [['lab', 'lab.env'], ['progress', 'progress.config.json'], ['pii', '.pii-redaction.json']]) {
      const s = section(m, key); if (!s) continue;
      const f = path.resolve(ctx.root, (key === 'lab' ? s.env : s.config) || rel);
      add(fs.existsSync(f) ? 'ok' : 'fail', `${key}: ${path.relative(ctx.root, f)}${fs.existsSync(f) ? '' : ' missing'}`);
    }
  }

  const mc = ctx.machine;
  if (!mc.exists) add('info', `no machine.json (${tilde(mc.file)}): machine defaults off; fine in CI`);
  else if (mc.errors.length) { add('fail', `machine.json has ${mc.errors.length} problem(s):`); mc.errors.forEach((e) => lines.push(`      ${e}`)); }
  else {
    const d = mc.data; const bits = [];
    if (d.lab) bits.push(`lab defaults: ${Object.keys(d.lab).filter((k) => k !== 'bases').join(', ') || 'none'}${d.lab.bases ? `, ${Object.keys(d.lab.bases).length} named base(s)` : ''}`);
    if (d.workspaces) bits.push(`${d.workspaces.length} workspace(s)`);
    if (d.aiAssets) bits.push('ai-assets path');
    if (d.alerts && d.alerts.backup) bits.push('alert channel');
    add('ok', `machine.json valid${bits.length ? ` (${bits.join('; ')})` : ''}`);
    for (const w of mc.warnings || []) add('warn', `machine.json: ${w} (from a newer devkit? this one ignores it)`);
    for (const w of d.workspaces || []) { const p = w.replace(/^~(?=$|\/)/, os.homedir()); if (!fs.existsSync(p)) add('warn', `workspace ${w} does not exist`); }
    if (d.aiAssets && !fs.existsSync(d.aiAssets.replace(/^~(?=$|\/)/, os.homedir()))) add('warn', `aiAssets ${d.aiAssets} does not exist`);
  }

  console.log(`icesuite doctor · devkit ${VERSION}`);
  lines.forEach((l) => console.log(l));
  console.log(fail ? `doctor: ${fail} problem(s)` : 'doctor: ready');
  return fail ? 1 : 0;
}

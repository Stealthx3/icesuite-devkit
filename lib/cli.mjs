// The icesuite dispatcher. Each command is a function returning an exit code.
import { VERSION } from './version.mjs';
import { findRoot, loadManifest, compareVersions } from './manifest.mjs';
import os from 'node:os';
import { loadMachine } from './machine.mjs';

const tilde = (p) => p.replace(os.homedir(), '~');

const COMMANDS = {
  doctor: { run: doctor, help: 'check this repository\'s .icesuite.json, this machine\'s machine.json and the devkit pin' },
  version: { run: () => { console.log(VERSION); return 0; }, help: 'print the devkit version' },
  help: { run: () => { usage(); return 0; }, help: 'this list' },
};

function usage(out = console.log) {
  out(`icesuite ${VERSION} — the IceSuite standards' tools\n\nUsage: icesuite <command> [args]\n`);
  const w = Math.max(...Object.keys(COMMANDS).map((k) => k.length));
  for (const [k, c] of Object.entries(COMMANDS)) out(`  ${k.padEnd(w)}  ${c.help}`);
}

export async function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '-h' || cmd === '--help') { usage(); return cmd ? 0 : 2; }
  if (cmd === '-v' || cmd === '--version') return COMMANDS.version.run();
  const c = COMMANDS[cmd];
  if (!c) { console.error(`icesuite: unknown command "${cmd}"`); usage(console.error); return 2; }
  return await c.run(rest);
}

/** Manifest, machine file and pin. Exit 1 if anything blocks the tools; warnings don't. */
function doctor() {
  const lines = []; let fail = 0;
  const add = (level, msg) => { lines.push(`  ${{ ok: '✓', warn: '!', fail: '✗', info: '·' }[level]} ${msg}`); if (level === 'fail') fail++; };
  const major = +process.versions.node.split('.')[0];
  add(major >= 22 ? 'ok' : 'fail', `Node ${process.versions.node}${major >= 22 ? '' : ' (devkit needs 22 or later)'}`);

  const root = findRoot();
  const m = loadManifest(root);
  if (!m.exists) add('warn', `no .icesuite.json in ${tilde(root)} (run icesuite init)`);
  else {
    if (m.errors.length) { add('fail', `.icesuite.json has ${m.errors.length} problem(s):`); m.errors.forEach((e) => lines.push(`      ${e}`)); }
    else add('ok', `.icesuite.json valid (${m.data.project.name})`);
    m.warnings.forEach((w) => add('warn', w));
    if (m.data && typeof m.data.devkit === 'string') {
      const c = compareVersions(VERSION, m.data.devkit);
      add(c === 0 ? 'ok' : 'warn', c === 0 ? `devkit ${VERSION} matches the pin` : `this devkit is ${VERSION} but the repository pins ${m.data.devkit} (${c < 0 ? 'older' : 'newer'}; CI uses the pin)`);
    }
  }

  const mc = loadMachine();
  if (!mc.exists) add('info', `no machine.json (${tilde(mc.file)}): machine defaults off; fine in CI`);
  else if (mc.errors.length) { add('fail', `machine.json has ${mc.errors.length} problem(s):`); mc.errors.forEach((e) => lines.push(`      ${e}`)); }
  else add('ok', 'machine.json valid');

  console.log(`icesuite doctor · devkit ${VERSION}`);
  lines.forEach((l) => console.log(l));
  console.log(fail ? `doctor: ${fail} problem(s)` : 'doctor: ready');
  return fail ? 1 : 0;
}

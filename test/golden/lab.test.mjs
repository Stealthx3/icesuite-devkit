// Golden tests for `lab.sh`: run each retired copy and devkit's tools/lab.sh with the same lab.env and
// the same stubbed virsh/virt-install/ssh/rsync, and compare stdout, stderr, exit code and every
// command they would have run. Differences must be exactly the intended ones listed in tools/ORIGINS.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const NEW = path.resolve(here, '../../tools/lab.sh');
const OLD = {
  master: path.join(here, 'old/lab.master-v1.2.sh'),
  audiocapsOrigin: path.join(here, 'old/lab.audiocaps-origin.sh'),
  audiocapsLocal: path.join(here, 'old/lab.audiocaps-local.sh'),
};
const STUBS = path.join(here, 'stubs');

function project(envText) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-golden-'));
  fs.mkdirSync(path.join(d, 'scripts'));
  fs.writeFileSync(path.join(d, 'key'), 'PRIVATE');
  fs.writeFileSync(path.join(d, 'key.pub'), 'ssh-ed25519 AAAAtest lab@example');
  fs.writeFileSync(path.join(d, 'lab.env'), envText.replaceAll('@KEY@', path.join(d, 'key.pub')));
  return d;
}

/** Run one lab.sh copy as if it were <proj>/scripts/lab.sh (old) or via LAB_ROOT (new). */
function run(script, proj, args, extraEnv = {}) {
  const log = path.join(proj, `stub-${path.basename(script)}-${args.join('_').replace(/\W/g, '')}.log`);
  fs.writeFileSync(log, '');
  let file = script; const env = {
    // The free-space floor, guest-space check and discard check are devkit's own additions (tools/ORIGINS.md): off here, so old and new compare alike.
    PATH: `${STUBS}:/usr/bin:/bin`, HOME: proj, STUB_LOG: log, LANG: 'C', LAB_FREE_FLOOR_GB: '0', LAB_GUEST_FREE_GB: '0', LAB_CHECK_DISCARD: '0', ...extraEnv,
  };
  if (script === NEW) env.LAB_ROOT = proj;
  else { file = path.join(proj, 'scripts', 'lab.sh'); fs.copyFileSync(script, file); fs.chmodSync(file, 0o755); }
  const r = spawnSync('bash', [file, ...args], { cwd: proj, env, encoding: 'utf8', timeout: 20000 });
  // New guests' disks get discard=unmap (devkit 1.2.0), the one change in the virt-install call.
  const norm = (s) => s.replace(/\\?,discard=unmap/g, '').replaceAll(proj, '<proj>').replace(/\/tmp\/tmp\.\w+/g, '<tmp>')
    .replace(/host: \d+ CPUs, \d+ GB RAM, \d+ MB free/, 'host: <host>')
    .replace(/^\S*lab[\w.-]*\.sh: line \d+:/gm, 'lab.sh: line N:');
  return { status: r.status, out: norm(r.stdout), err: norm(r.stderr), calls: norm(fs.readFileSync(log, 'utf8')) };
}

const ENV = (pool) => `LAB_PROJECT=demo
LAB_URI=qemu:///system
LAB_KIND=vm
LAB_NET=default
${pool === undefined ? '' : `LAB_POOL=${pool}\n`}LAB_BASE_VOL=lab-base-debian13.qcow2
LAB_OS_VARIANT=debian13
LAB_RAM_MB=1
LAB_HOST_RESERVE_MB=0
LAB_SSH_KEY="@KEY@"
LAB_AUTO_VIEW=1
`;

// Every command the copies share, with the domain present or absent where it matters.
const CASES = [
  { args: ['doctor'] },
  { args: ['list'], exists: 'lab-demo-main other-vm' },
  { args: ['ip'], exists: 'lab-demo-main' },
  { args: ['up'] },
  { args: ['up', 'snap'], exists: 'lab-demo-snap' },
  { args: ['up'], exists: 'lab-demo-main', state: 'shut off' },
  { args: ['push'], exists: 'lab-demo-main' },
  { args: ['exec', 'make test'], exists: 'lab-demo-main' },
  { args: ['run', '-r', 'snap', 'cargo test | tail -n 5'], exists: 'lab-demo-snap' },
  { args: ['pull', '/home/lab/src/out', 'dist'], exists: 'lab-demo-main' },
  { args: ['snap', 'provisioned'], exists: 'lab-demo-main' },
  { args: ['snap', 'Bad Name'], exists: 'lab-demo-main' },
  { args: ['snaps'], exists: 'lab-demo-main' },
  { args: ['revert', 'provisioned'], exists: 'lab-demo-main' },
  { args: ['down'], exists: 'lab-demo-main', state: 'shut off' },
  { args: ['destroy', 'main'], exists: 'lab-demo-main' },
  { args: ['destroy'] },
  { args: ['view'] },
];

for (const pool of ['VMDisks', 'other-pool', 'default', undefined]) {
  for (const c of CASES) {
    const label = `${c.args.join(' ')} · LAB_POOL=${pool ?? '(unset)'}${c.exists ? ` · exists ${c.exists}` : ''}${c.state ? ` · ${c.state}` : ''}`;
    test(`lab ${label}: new = AudioCaps local copy`, () => {
      const proj = project(ENV(pool));
      const env = { STUB_EXISTS: c.exists || '', STUB_STATE: c.state || 'running' };
      assert.deepEqual(run(NEW, proj, c.args, env), run(OLD.audiocapsLocal, proj, c.args, env));
    });
    test(`lab ${label}: new = master v1.2`, () => {
      const proj = project(ENV(pool));
      const env = { STUB_EXISTS: c.exists || '', STUB_STATE: c.state || 'running' };
      assert.deepEqual(run(NEW, proj, c.args, env), run(OLD.master, proj, c.args, env));
    });
    // AudioCaps' pushed copy differs only where LAB_POOL is unset (it defaulted to "default") or "default"
    // (it had no doctor check): the VMDisks fix from its 3 unpushed commits.
    if (pool !== undefined && pool !== 'default') test(`lab ${label}: new = AudioCaps origin copy`, () => {
      const proj = project(ENV(pool));
      const env = { STUB_EXISTS: c.exists || '', STUB_STATE: c.state || 'running' };
      assert.deepEqual(run(NEW, proj, c.args, env), run(OLD.audiocapsOrigin, proj, c.args, env));
    });
  }
}

test('lab put: new = AudioCaps copies (master has no put)', () => {
  const proj = project(ENV('VMDisks')); const env = { STUB_EXISTS: 'lab-demo-main' };
  const args = ['put', 'target/portable/', '/home/lab/portable', 'main'];
  const n = run(NEW, proj, args, env);
  assert.equal(n.status, 0); assert.match(n.calls, /rsync -az -e .* target\/portable\/ lab@198\.51\.100\.7:\/home\/lab\/portable\//);
  assert.deepEqual(n, run(OLD.audiocapsLocal, proj, args, env));
  assert.deepEqual(n, run(OLD.audiocapsOrigin, proj, args, env));
  assert.equal(run(OLD.master, proj, args, env).status, 2, 'master prints usage for put');
});

test('lab usage: only the header text and the hook and trim lines differ (names icesuite lab, put, hook and trim)', () => {
  const proj = project(ENV('VMDisks'));
  const n = run(NEW, proj, ['nope']), o = run(OLD.audiocapsLocal, proj, ['nope']);
  assert.equal(n.status, 2); assert.equal(o.status, 2);
  assert.match(n.out, /icesuite lab/); assert.match(n.out, /^# {3}hook \[role\]/m);
  // The old copies also printed `set -euo pipefail` (usage ran to line 12); the new usage ends with the trim line.
  const strip = (s) => s.split('\n').slice(2).filter((l) => !/^# {3}(hook|trim) |^set -euo pipefail$/.test(l)).join('\n').trimEnd();
  assert.equal(strip(n.out), strip(o.out));
});

test('lab hook: writes the console hook into the running guest, for interactive text logins only', () => {
  const proj = project(ENV('VMDisks'));
  const r = run(NEW, proj, ['hook'], { STUB_EXISTS: 'lab-demo-main' });
  assert.equal(r.status, 0, r.err);
  // gexec quotes the command twice (printf %q, then lab-run's bash -c), so match the words, not the escapes.
  assert.match(r.calls, /^ssh .*lab@198\.51\.100\.7 .*sudo\\+ -n\\+ tee\\+ \/etc\/profile\.d\/zz-lab-console\.sh/m);
  assert.match(r.out, /hook: lab-demo-main updated/);
  const stopped = run(NEW, proj, ['hook'], { STUB_EXISTS: 'lab-demo-main', STUB_STATE: 'shut off' });
  assert.equal(stopped.status, 1); assert.match(stopped.err, /not running/);
});

test('lab up: the console hook skips desktop logins (XDG_SESSION_TYPE) and non-interactive shells', () => {
  const src = fs.readFileSync(NEW, 'utf8');
  assert.match(src, /case "\$-:\$\(tty 2>\/dev\/null\)" in\n {8}\*i\*:\/dev\/tty1\|\*i\*:\/dev\/ttyS0\)/);
  assert.match(src, /if \[ "\$\{XDG_SESSION_TYPE:-tty\}" = tty \] && \[ "\$\(id -un\)" = "@USER@" \]/);
});

test('lab up: the console hook, run as a login shell, feeds text logins and leaves desktop sessions alone', () => {
  // The hook text from user_data, as cloud-init writes it, run under fake tty/id/tail/clear.
  const src = fs.readFileSync(NEW, 'utf8');
  const body = src.split('\n').reduce((acc, l) => {
    if (l === '  - path: /etc/profile.d/zz-lab-console.sh') acc.f = true;
    else if (acc.f && l === '    content: |') acc.c = true;
    else if (acc.c && !acc.done && l.startsWith('      ')) acc.lines.push(l.slice(6));
    else if (acc.c) acc.done = true;
    return acc;
  }, { lines: [] }).lines.join('\n').replace(/@USER@/g, 'lab').replace(/@NAME@/g, 'lab-demo-main');
  assert.match(body, /tail -n 200 -F/);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-hook-'));
  const fake = { tty: 'echo "${FAKE_TTY:-/dev/tty1}"', id: 'echo lab', tail: 'echo FEED', clear: 'true' };
  for (const [n, b] of Object.entries(fake)) { fs.writeFileSync(path.join(d, n), `#!/bin/sh\n${b}\n`); fs.chmodSync(path.join(d, n), 0o755); }
  fs.writeFileSync(path.join(d, 'hook.sh'), body);
  const shell = (flags, env) => spawnSync('bash', [...flags, '-c', `. ${d}/hook.sh; echo DONE`], { encoding: 'utf8', env: { PATH: `${d}:/usr/bin:/bin`, HOME: d, ...env } }).stdout;
  assert.match(shell(['-i'], {}), /FEED/, 'a text login on tty1 gets the feed');
  assert.match(shell(['-i'], { XDG_SESSION_TYPE: 'tty', FAKE_TTY: '/dev/ttyS0' }), /FEED/, 'the serial console too');
  for (const t of ['wayland', 'x11']) assert.doesNotMatch(shell(['-i'], { XDG_SESSION_TYPE: t }), /FEED/, `a ${t} session wrapper is left alone`);
  assert.doesNotMatch(shell([], {}), /FEED/, 'a non-interactive shell is left alone');
  assert.doesNotMatch(shell(['-i'], { FAKE_TTY: '/dev/pts/0' }), /FEED/, 'an ssh or terminal shell is left alone');
  assert.doesNotMatch(shell(['-i'], { LAB_CONSOLE_SHELL: '1' }), /FEED/, 'the shell after Ctrl-C is left alone');
});

/**
 * Push a git project for real: real git and rsync, a fake ssh that runs the remote side locally, so LAB_DEST is a
 * local folder. Returns the files the guest folder holds afterwards.
 */
function realPush(setup) {
  const proj = project(ENV('VMDisks')); const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-dest-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-bin-'));
  fs.writeFileSync(path.join(bin, 'ssh'), '#!/usr/bin/env bash\nwhile [ $# -gt 0 ]; do case "$1" in -i|-o|-p|-l) shift 2 ;; -*) shift ;; *) break ;; esac; done\nshift; exec bash -c "$*"\n');
  fs.chmodSync(path.join(bin, 'ssh'), 0o755); fs.symlinkSync(path.join(STUBS, 'stub'), path.join(bin, 'virsh'));
  const sh = (cmd) => { const r = spawnSync('bash', ['-c', cmd], { cwd: proj, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  setup(proj, dest, sh);
  const r = spawnSync('bash', [NEW, 'push'], { cwd: proj, encoding: 'utf8', timeout: 20000,
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: proj, LAB_ROOT: proj, LAB_DEST: dest, STUB_EXISTS: 'lab-demo-main', STUB_LOG: path.join(proj, '.stub.log'), LANG: 'C' } });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const out = []; const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = rel ? `${rel}/${e.name}` : e.name; e.isDirectory() ? walk(path.join(d, e.name), p) : out.push(p); } };
  walk(dest, ''); return out.sort();
}

test('lab push in a git repository sends what git sees: tracked files under a negated ignore pattern too', () => {
  const files = realPush((proj, dest, sh) => {
    const w = (f, t = 'x') => { fs.mkdirSync(path.dirname(path.join(proj, f)), { recursive: true }); fs.writeFileSync(path.join(proj, f), t); };
    // IceSignal's shape: upstream ignores every dotfile and *.sh, with ! exceptions; target/ is build output.
    w('.gitignore', '.*\n!.gitignore\n!.npmrc\n!.dockerignore\n*.sh\n!test.sh\ntarget/\nlab.env\nkey*\n.stub.log\n');
    for (const f of ['.npmrc', '.dockerignore', 'test.sh', 'sub/test.sh', 'build.sh', '.hidden', 'src/main.c', 'target/out.o', 'new-untracked.txt', '.github/workflows/ci.yml', 'odd [x]*.sh']) w(f);
    sh('git init -q && git add .gitignore .npmrc .dockerignore test.sh sub/test.sh src/main.c && git add -f .github/workflows/ci.yml "odd [x]*.sh"');
    // In the guest, as an earlier push left it: its .gitignore (rsync reads the guest's copy to protect ignored files from
    // --delete), a stale file since deleted on the host, and the guest's own build output.
    fs.copyFileSync(path.join(proj, '.gitignore'), path.join(dest, '.gitignore'));
    fs.writeFileSync(path.join(dest, 'stale.txt'), 'old'); fs.mkdirSync(path.join(dest, 'target')); fs.writeFileSync(path.join(dest, 'target/cache'), 'keep');
  });
  assert.deepEqual(files, ['.dockerignore', '.github/workflows/ci.yml', '.gitignore', '.npmrc', 'new-untracked.txt', 'odd [x]*.sh', 'src/main.c', 'sub/test.sh', 'target/cache', 'test.sh'],
    'tracked and untracked-unignored files arrive (force-added files in an ignored folder or with wildcard characters too); ignored ones stay home; a stale file is deleted; the guest\'s ignored build output is kept');
});

test('lab push outside git keeps the .gitignore filter, as before', () => {
  const files = realPush((proj, dest) => {
    fs.writeFileSync(path.join(proj, '.gitignore'), '*.log\nlab.env\nkey*\n.stub.log\n'); fs.writeFileSync(path.join(proj, 'a.txt'), 'x'); fs.writeFileSync(path.join(proj, 'b.log'), 'x');
  });
  assert.deepEqual(files, ['.gitignore', 'a.txt']);
});

test('lab: LAB_ROOT selects the project; without it the script\'s parent folder is used', () => {
  const proj = project(ENV('VMDisks'));
  const r = spawnSync('bash', [NEW, 'push'], { cwd: os.tmpdir(), env: { PATH: `${STUBS}:/usr/bin:/bin`, HOME: proj, LAB_ROOT: proj, STUB_EXISTS: 'lab-demo-main', STUB_LOG: path.join(proj, 'x.log') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(proj, 'x.log'), 'utf8'), new RegExp(`rsync .*${proj}/ lab@`));
});

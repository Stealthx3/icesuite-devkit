// Phase 2: the dispatcher, machine settings, plug-ins, init, update and shims.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { changelog, between } from '../lib/update.mjs';
import { shimText } from '../lib/shims.mjs';
import { ownStandards, planStandards } from '../lib/standards.mjs';
import { knownStandards, sha256 } from '../lib/shims.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.resolve(here, '../bin/icesuite.mjs');
const STUBS = path.join(here, 'golden/stubs');
const VERSION = JSON.parse(fs.readFileSync(path.join(here, '../package.json'), 'utf8')).version;
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'icesuite-p2-')));

/** A scratch repository with a manifest, a lab.env without a pool, and a machine file. */
function repo({ labEnv = '', machine = {}, manifest = {} } = {}) {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'key.pub'), 'ssh-ed25519 AAAAtest lab@example'); fs.writeFileSync(path.join(d, 'key'), 'x');
  fs.writeFileSync(path.join(d, 'lab.env'), `LAB_PROJECT=demo\nLAB_RAM_MB=1\nLAB_HOST_RESERVE_MB=0\nLAB_SSH_KEY="${d}/key.pub"\nLAB_AUTO_VIEW=0\n${labEnv}`);
  fs.writeFileSync(path.join(d, '.icesuite.json'), JSON.stringify({ schemaVersion: 1, devkit: VERSION, project: { name: 'demo' }, lab: { env: 'lab.env' }, ...manifest }));
  fs.writeFileSync(path.join(d, 'machine.json'), JSON.stringify(machine));
  return d;
}
const run = (d, args, env = {}) => spawnSync(process.execPath, [BIN, ...args], {
  cwd: d, encoding: 'utf8',
  env: { PATH: `${STUBS}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: d, ICESUITE_MACHINE: path.join(d, 'machine.json'), STUB_LOG: path.join(d, 'stub.log'), ...env },
});

test('lab: machine.json supplies the pool and base; lab.env still wins', () => {
  let d = repo({ machine: { lab: { pool: 'pool-from-machine', baseVol: 'base-m.qcow2' } } });
  let r = run(d, ['lab', 'doctor']);
  assert.match(r.stdout, /pool pool-from-machine running/); assert.match(r.stdout, /base volume base-m\.qcow2/);
  d = repo({ labEnv: 'LAB_POOL=pool-from-lab-env\n', machine: { lab: { pool: 'pool-from-machine' } } });
  r = run(d, ['lab', 'doctor']);
  assert.match(r.stdout, /pool pool-from-lab-env running/);
});

test('lab: ~/.config/vm-lab/machine.env (VM Lab v1.4) supplies values; machine.json and lab.env win over it', () => {
  const menv = (d, text) => { fs.mkdirSync(path.join(d, '.config/vm-lab'), { recursive: true }); fs.writeFileSync(path.join(d, '.config/vm-lab/machine.env'), text); };
  let d = repo(); menv(d, 'LAB_POOL=pool-from-machine-env\nLAB_BASES="deb=deb-env.qcow2:debian13"\n');
  fs.appendFileSync(path.join(d, 'lab.env'), 'LAB_BASE=deb\n');
  let r = run(d, ['lab', 'doctor']);
  assert.match(r.stdout, /pool pool-from-machine-env running/); assert.match(r.stdout, /base volume deb-env\.qcow2/);
  d = repo({ machine: { lab: { pool: 'pool-from-machine-json' } } }); menv(d, 'LAB_POOL=pool-from-machine-env\n');
  r = run(d, ['lab', 'doctor']);
  assert.match(r.stdout, /pool pool-from-machine-json running/);
  d = repo({ labEnv: 'LAB_POOL=pool-from-lab-env\n' }); menv(d, 'LAB_POOL=pool-from-machine-env\n');
  r = run(d, ['lab', 'doctor']);
  assert.match(r.stdout, /pool pool-from-lab-env running/);
});

test('lab: LAB_BASE picks a named base from machine.json; an unknown name stops', () => {
  const machine = { lab: { bases: { deb: { vol: 'deb13.qcow2', osVariant: 'debian13' } } } };
  let r = run(repo({ labEnv: 'LAB_BASE=deb\n', machine }), ['lab', 'doctor']);
  assert.match(r.stdout, /base volume deb13\.qcow2/);
  r = run(repo({ labEnv: 'LAB_BASE=nope\n', machine }), ['lab', 'doctor']);
  assert.equal(r.status, 2); assert.match(r.stderr, /LAB_BASE=nope is not a base/);
});

test('lab: maxGuests refuses a fourth running guest, and doctor reports the count', () => {
  const d = repo({ machine: { lab: { maxGuests: 3 } } });
  const env = { STUB_EXISTS: 'lab-a-main lab-b-main lab-c-main' };
  const r = run(d, ['lab', 'up'], env);
  assert.equal(r.status, 1); assert.match(r.stderr, /guest limit: 3 lab guests already running/);
  assert.match(run(d, ['lab', 'doctor'], env).stdout, /running lab guests: 3 of LAB_MAX_GUESTS=3/);
  assert.equal(run(repo(), ['lab', 'up'], env).status, 0, 'no limit without machine.json');
});

test('lab: a guest beyond the third needs 32 GB available, whatever maxGuests allows', () => {
  const d = repo({ machine: { lab: { maxGuests: 4 } } });
  const mem = (gb) => { const f = path.join(d, `meminfo-${gb}`); fs.writeFileSync(f, `MemTotal: 131072000 kB\nMemAvailable: ${gb * 1048576} kB\n`); return { LAB_MEMINFO: f }; };
  const three = { STUB_EXISTS: 'lab-a-main lab-b-main lab-c-main' };
  let r = run(d, ['lab', 'up'], { ...three, ...mem(31) });
  assert.equal(r.status, 1); assert.match(r.stderr, /guest limit: 3 lab guests already running, and one more needs 32768 MB available; there are 31744 MB/);
  assert.equal(run(d, ['lab', 'up'], { ...three, ...mem(33) }).status, 0);
  assert.equal(run(d, ['lab', 'up'], { ...three, ...mem(31), LAB_EXTRA_GUEST_MB: '0' }).status, 0, '0 turns it off');
  // The third guest needs no more than its own memory, and the cap itself still holds.
  assert.equal(run(d, ['lab', 'up'], { STUB_EXISTS: 'lab-a-main lab-b-main', ...mem(20) }).status, 0);
  r = run(d, ['lab', 'up'], { STUB_EXISTS: 'lab-a-main lab-b-main lab-c-main lab-d-main', ...mem(90) });
  assert.equal(r.status, 1); assert.match(r.stderr, /guest limit: 4 lab guests already running \(LAB_MAX_GUESTS=4/);
});

test('lab: run and doctor warn when a running guest is short of disk space, and never stop', () => {
  const d = repo();
  const env = { STUB_EXISTS: 'lab-demo-main lab-other-main', STUB_GUEST_FREE_GB: '2' };
  let r = run(d, ['lab', 'run', 'true'], env);
  assert.equal(r.status, 0, r.stderr); assert.match(r.stderr, /lab-demo-main has 2 GB free inside the guest, under LAB_GUEST_FREE_GB=5/);
  r = run(d, ['lab', 'doctor'], env);
  assert.match(r.stdout, /warn guest lab-demo-main: 2 GB free inside, under LAB_GUEST_FREE_GB=5/);
  assert.doesNotMatch(r.stdout, /lab-other-main: /, 'only this project\'s guests');
  r = run(d, ['lab', 'run', 'true'], { ...env, STUB_GUEST_FREE_GB: '20' });
  assert.doesNotMatch(r.stderr, /free inside/);
  assert.match(run(d, ['lab', 'doctor'], { ...env, STUB_GUEST_FREE_GB: '20' }).stdout, /ok {3}guest lab-demo-main: 20 GB free inside/);
  r = run(d, ['lab', 'run', 'true'], { ...env, LAB_GUEST_FREE_GB: '0' });
  assert.doesNotMatch(r.stderr, /free inside/, '0 turns it off');
});

test('lab: the pool drive keeps a free-space floor; new disks get discard=unmap', () => {
  const log = (d) => fs.readFileSync(path.join(d, 'stub.log'), 'utf8');
  // Room enough: created, with discard=unmap on the disk.
  let d = repo();
  let r = run(d, ['lab', 'up'], { STUB_FREE_GB: '500' });
  assert.equal(r.status, 0, r.stderr); assert.match(log(d), /--disk vol=VMDisks\/lab-demo-main\.qcow2\\,bus=virtio\\,discard=unmap/);
  // 50 GB free, a 20 GB disk and the 40 GB default floor: refused, with the reason, before anything is created.
  d = repo();
  r = run(d, ['lab', 'up'], { STUB_FREE_GB: '50' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /space: refusing creating lab-demo-main: the drive under pool VMDisks \(\/var\/lib\/libvirt\/images\) has 50 GB free, creating lab-demo-main may need 20 GB, and the floor is 40 GB/);
  assert.doesNotMatch(log(d), /vol-create-as|virt-install --connect/);
  // A lower floor from machine.json lets it through; 0 turns the check off.
  assert.equal(run(repo({ machine: { lab: { freeFloorGb: 10 } } }), ['lab', 'up'], { STUB_FREE_GB: '50' }).status, 0);
  d = repo();
  assert.equal(run(d, ['lab', 'up'], { STUB_FREE_GB: '1', LAB_FREE_FLOOR_GB: '0' }).status, 0);
  assert.doesNotMatch(log(d), /pool-dumpxml/);
  // Starting a stopped guest needs the floor itself.
  r = run(repo(), ['lab', 'up'], { STUB_FREE_GB: '30', STUB_EXISTS: 'lab-demo-main', STUB_STATE: 'shut off' });
  assert.equal(r.status, 1); assert.match(r.stderr, /refusing starting lab-demo-main: .* 30 GB free, .* 0 GB, and the floor is 40 GB/);
  // doctor reports it.
  assert.match(run(repo(), ['lab', 'doctor'], { STUB_FREE_GB: '500' }).stdout, /ok {3}pool drive: 500 GB free \(floor 40 GB\)/);
  assert.match(run(repo(), ['lab', 'doctor'], { STUB_FREE_GB: '20' }).stdout, /warn pool drive: 20 GB free, under the 40 GB floor: up will refuse/);
});

test('lab: maxGuestsIgnore leaves other projects\' guests out of the count', () => {
  const env = { STUB_EXISTS: 'lab-a-main lab-ti-tape-main lab-ti-tape-win10 lab-ti-tape-win11' };
  const d = repo({ machine: { lab: { maxGuests: 3, maxGuestsIgnore: ['lab-ti-*'] } } });
  assert.equal(run(d, ['lab', 'up'], env).status, 0, 'one counted guest of three');
  assert.match(run(d, ['lab', 'doctor'], env).stdout, /running lab guests: 1 of LAB_MAX_GUESTS=3 \(not counting lab-ti-\*\)/);
  const r = run(repo({ machine: { lab: { maxGuests: 3 } } }), ['lab', 'up'], env);
  assert.equal(r.status, 1, 'without the pattern all four count'); assert.match(r.stderr, /guest limit: 4/);
  // A pattern isn't expanded against files in the working folder.
  fs.writeFileSync(path.join(d, 'lab-ti-file'), '');
  assert.equal(run(d, ['lab', 'up'], env).status, 0);
});

test('doctor passes with a machine.json key this devkit doesn\'t know, and warns', () => {
  const d = repo({ machine: { lab: { pool: 'p', someFutureKey: ['x'] } } });
  const r = run(d, ['doctor']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /! machine\.json: \/lab\/someFutureKey: unknown key "someFutureKey" \(from a newer devkit\? this one ignores it\)/);
});

test('alert: the machine backup channel is used when the project has none', () => {
  const d = repo({ machine: { alerts: { backup: { url: 'https://ntfy.example.org/t' } } } });
  assert.match(run(d, ['alert', 'check']).stdout, /backup channel: ntfy via ntfy\.example\.org/);
  assert.match(run(repo(), ['alert', 'check']).stdout, /no backup channel/);
});

test('progress: the manifest names the config', () => {
  const d = repo({ manifest: { progress: { config: 'cfg/p.json' } } });
  fs.mkdirSync(path.join(d, 'cfg/docs'), { recursive: true });
  fs.writeFileSync(path.join(d, 'cfg/p.json'), JSON.stringify({ plan: 'docs/PLAN.md', out: 'out.html' }));
  fs.writeFileSync(path.join(d, 'cfg/docs/PLAN.md'), '## Phase 1 — A\n- [x] **1.1** a\n- [ ] **1.2** b\n');
  const r = run(path.join(d, 'cfg'), ['progress']);
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /1\/2 \(50%\)/); assert.ok(fs.existsSync(path.join(d, 'cfg/out.html')));
});

test('pin warning on stderr only when the pin differs', () => {
  const d = repo({ manifest: { devkit: '0.0.1' } });
  assert.match(run(d, ['pii', 'nope']).stderr, /pins 0\.0\.1/);
  assert.doesNotMatch(run(repo(), ['pii', 'nope']).stderr, /pins/);
});

test('plug-ins: commands, owned sections and their schemas', () => {
  const p = tmp(); const pkg = path.join(p, 'icesuite-demo');
  fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'icesuite-demo', version: '0.2.0', icesuite: { commands: { demo: 'bin/demo.mjs' }, sections: { demo: 'demo.schema.json' } } }));
  fs.writeFileSync(path.join(pkg, 'demo.schema.json'), JSON.stringify({ type: 'object', required: ['upstream'], properties: { upstream: { type: 'string' } } }));
  fs.writeFileSync(path.join(pkg, 'bin/demo.mjs'), 'console.log("demo", process.env.ICESUITE_ROOT, process.argv.slice(2).join(" ")); process.exit(3);');
  const env = { ICESUITE_PLUGIN_PATH: p };
  let d = repo({ manifest: { plugins: { 'icesuite-demo': '0.2.0' }, demo: { upstream: 'a/b' } } });
  let r = run(d, ['demo', 'x', 'y'], env);
  assert.equal(r.status, 3); assert.equal(r.stdout.trim(), `demo ${d} x y`);
  assert.match(run(d, ['doctor'], env).stdout, /plug-in icesuite-demo 0\.2\.0: demo/);
  assert.match(run(d, ['help'], env).stdout, /demo\s+from icesuite-demo 0\.2\.0/);
  d = repo({ manifest: { plugins: { 'icesuite-demo': '0.2.0' }, demo: {} } });
  r = run(d, ['doctor'], env); assert.equal(r.status, 1); assert.match(r.stdout, /missing required "upstream"/);
  d = repo({ manifest: { plugins: { 'icesuite-demo': '0.2.0' }, demo: { upstream: 'a/b' } } });
  r = run(d, ['doctor']); assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /not installed/);
});

test('plug-ins: unknown lab subcommands go to the plug-in that declares them; built-in ones never do', () => {
  const p = tmp(); const pkg = path.join(p, 'icesuite-labx');
  fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'icesuite-labx', version: '0.1.0', icesuite: { commands: { labx: 'bin/labx.mjs' }, lab: { run: 'bin/labx.mjs', subcommands: ['server', 'image', 'up'] } } }));
  fs.writeFileSync(path.join(pkg, 'bin/labx.mjs'), 'console.log("labx", process.argv.slice(2).join(" "), process.env.ICESUITE_ROOT, process.env.LAB_POOL || "-"); process.exit(4);');
  const env = { ICESUITE_PLUGIN_PATH: p };
  const d = repo({ manifest: { plugins: { 'icesuite-labx': '0.1.0' } }, machine: { lab: { pool: 'p-mach' } } });
  let r = run(d, ['lab', 'server', 'up', 'jellyfin'], env);
  assert.equal(r.status, 4); assert.equal(r.stdout.trim(), `labx server up jellyfin ${d} p-mach`, 'forwarded, with the lab environment');
  r = run(d, ['lab', 'up'], { ...env, STUB_EXISTS: 'lab-demo-main', STUB_RUNNING: 'lab-demo-main' });
  assert.doesNotMatch(r.stdout, /^labx/m, 'lab.sh keeps its own subcommands');
  assert.match(run(d, ['help'], env).stdout, /lab server\s+from icesuite-labx 0\.1\.0/);
  assert.doesNotMatch(run(d, ['help'], env).stdout, /lab up\s+from/);
  r = run(repo(), ['lab', 'server'], env);
  assert.doesNotMatch(r.stdout, /^labx/m, 'only a listed plug-in is used');
});

test('machine.json lab.hosts (labkit\'s host list) is validated, with no unknown-key warning', () => {
  const hosts = { local: { uri: 'qemu:///system', pool: 'VMDisks', maxGuests: 3, reserveMb: 4096 },
    'spare-1': { uri: 'qemu+ssh://spare-1/system', memoryMb: 32768, gpu: true, qemuIcesuite: true, ssh: 'spare-1' } };
  let r = run(repo({ machine: { lab: { hosts } } }), ['doctor']);
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.doesNotMatch(r.stdout, /unknown key/);
  for (const [bad, why] of [
    [{ Bad_Name: { uri: 'qemu:///system' } }, /\/lab\/hosts\/Bad_Name: key "Bad_Name" must match/],
    [{ h: { pool: 'p' } }, /\/lab\/hosts\/h: missing required "uri"/],
    [{ h: { uri: 'system' } }, /\/lab\/hosts\/h\/uri: must match/],
    [{ h: { uri: 'qemu:///system', maxGuests: 0, reserveMb: -1, gpu: 'yes' } }, /maxGuests: must be >= 1[\s\S]*reserveMb: must be >= 0[\s\S]*gpu: must be boolean/],
  ]) {
    r = run(repo({ machine: { lab: { hosts: bad } } }), ['doctor']);
    assert.equal(r.status, 1, JSON.stringify(bad)); assert.match(r.stdout, why);
  }
  r = run(repo({ machine: { lab: { hosts: { h: { uri: 'qemu:///system', cpus: 4 } } } } }), ['doctor']);
  assert.equal(r.status, 0, 'a host key from a newer labkit is a warning, like every unknown machine.json key');
  assert.match(r.stdout, /! machine\.json: \/lab\/hosts\/h\/cpus: unknown key "cpus"/);
  r = run(repo({ machine: { lab: { hosts } } }), ['lab', 'doctor']);
  assert.doesNotMatch(r.stdout + r.stderr, /LAB_HOSTS|spare-1/, 'hosts are not mapped into the lab environment');
});

/** A plug-in whose placement hook logs its arguments and answers as $PLACE_EXIT says. */
function placePlugin(meta) {
  const p = tmp(); const pkg = path.join(p, 'icesuite-labp');
  fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'icesuite-labp', version: '0.1.0', icesuite: meta }));
  fs.writeFileSync(path.join(pkg, 'bin/labp.mjs'), `import fs from 'node:fs';
fs.appendFileSync(process.env.PLACE_LOG, process.argv.slice(2).join(' ') + ' root=' + process.env.ICESUITE_ROOT + '\\n');
const code = Number(process.env.PLACE_EXIT || 0);
if (code === 0) console.log(process.env.PLACE_OUT ?? 'LAB_URI=qemu+ssh://spare-1/system LAB_HOST=spare-1');
else console.error('spare-1: 2 GB free, wants 4; local: at its cap');
process.exit(code);`);
  return p;
}

test('lab up: a plug-in\'s placement hook picks the host before a new guest is created', () => {
  const p = placePlugin({ commands: { labp: 'bin/labp.mjs' }, lab: { run: 'bin/labp.mjs', subcommands: ['hosts', 'place'] } });
  const d = repo({ manifest: { plugins: { 'icesuite-labp': '0.1.0' } } });
  const log = path.join(d, 'place.log'); const env = { ICESUITE_PLUGIN_PATH: p, PLACE_LOG: log };
  let r = run(d, ['lab', 'up', 'build'], env);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(log, 'utf8'), `place --project demo --role build --ram-mb 1 root=${d}\n`, 'subcommand, project, role; only the sizes the project gave');
  assert.match(r.stdout, /^place: spare-1 \(qemu\+ssh:\/\/spare-1\/system\)$/m);
  const stub = fs.readFileSync(path.join(d, 'stub.log'), 'utf8');
  assert.match(stub, /^virt-install --connect qemu\+ssh:\/\/spare-1\/system --name lab-demo-build /m, 'the guest is created on the placed host');
  assert.match(stub, /^virsh -q -c qemu\+ssh:\/\/spare-1\/system vol-create-as /m);

  fs.appendFileSync(path.join(d, 'lab.env'), 'LAB_DISK_GB=30\n'); fs.rmSync(log);
  run(d, ['lab', 'up'], env);
  assert.match(fs.readFileSync(log, 'utf8'), /^place --project demo --role main --ram-mb 1 --disk-gb 30 /);

  fs.rmSync(log);
  r = run(d, ['lab', 'up'], { ...env, STUB_EXISTS: 'lab-demo-main' });
  assert.equal(r.status, 0, r.stderr); assert.equal(fs.existsSync(log), false, 'an existing guest is started where it is, without placement');

  fs.rmSync(path.join(d, 'stub.log'));
  r = run(d, ['lab', 'up'], { ...env, PLACE_EXIT: '3' });
  assert.equal(r.status, 3); assert.match(r.stderr, /spare-1: 2 GB free/); assert.match(r.stderr, /no lab host fits lab-demo-main \(icesuite-labp place/);
  assert.doesNotMatch(fs.readFileSync(path.join(d, 'stub.log'), 'utf8'), /virt-install --connect|vol-create-as/, 'nothing is created');
  r = run(d, ['lab', 'up'], { ...env, PLACE_EXIT: '2' });
  assert.equal(r.status, 2); assert.match(r.stderr, /icesuite-labp place reported a usage error/);
  r = run(d, ['lab', 'up'], { ...env, PLACE_EXIT: '7' });
  assert.equal(r.status, 1); assert.match(r.stderr, /icesuite-labp place failed \(exit 7\)/);
  r = run(d, ['lab', 'up'], { ...env, PLACE_OUT: 'LAB_HOST=spare-1' });
  assert.equal(r.status, 1); assert.match(r.stderr, /printed no LAB_URI=/);
});

test('lab up: an explicit lab.place declaration is used; without one, lab up is unchanged', () => {
  const p = placePlugin({ commands: { labkit: 'bin/labp.mjs' }, lab: { run: 'bin/labp.mjs', subcommands: ['hosts'], place: 'bin/labp.mjs labkit place' } });
  const d = repo({ manifest: { plugins: { 'icesuite-labp': '0.1.0' } } });
  const log = path.join(d, 'place.log'); const env = { ICESUITE_PLUGIN_PATH: p, PLACE_LOG: log };
  assert.equal(run(d, ['lab', 'up'], env).status, 0);
  assert.match(fs.readFileSync(log, 'utf8'), /^labkit place --project demo --role main /);

  const q = placePlugin({ lab: { run: 'bin/labp.mjs', subcommands: ['hosts'] } });
  const e = repo({ manifest: { plugins: { 'icesuite-labp': '0.1.0' } } });
  const r = run(e, ['lab', 'up'], { ICESUITE_PLUGIN_PATH: q, PLACE_LOG: path.join(e, 'place.log') });
  assert.equal(r.status, 0, r.stderr); assert.equal(fs.existsSync(path.join(e, 'place.log')), false);
  assert.doesNotMatch(r.stdout, /^place:/m);
  assert.match(fs.readFileSync(path.join(e, 'stub.log'), 'utf8'), /^virt-install --connect qemu:\/\/\/system /m, 'LAB_URI as before');
});

test('plug-ins: a repository that is itself an unseen plug-in gets a hint, not just help', () => {
  const d = repo({ manifest: { plugins: { 'icesuite-selfx': '0.1.0' } } });
  fs.mkdirSync(path.join(d, 'bin'));
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: 'icesuite-selfx', version: '0.1.0', icesuite: { commands: { selfx: 'bin/selfx.mjs' }, lab: { run: 'bin/selfx.mjs', subcommands: ['qemu'] } } }));
  fs.writeFileSync(path.join(d, 'bin/selfx.mjs'), 'console.log("selfx", process.argv.slice(2).join(" ")); process.exit(5);');
  let r = run(d, ['selfx', 'qemu', 'install']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /"selfx" comes from the plug-in icesuite-selfx in this repository, but devkit can't find that plug-in here/);
  assert.match(r.stderr, new RegExp(`ICESUITE_PLUGIN_PATH="${d}" icesuite`));
  assert.doesNotMatch(r.stderr, /unknown command/, 'the hint replaces the help text');
  r = run(d, ['lab', 'qemu']); assert.equal(r.status, 2); assert.match(r.stderr, /"lab qemu" comes from the plug-in icesuite-selfx/);
  r = run(d, ['doctor']); assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /! this repository is the plug-in icesuite-selfx, but devkit can't find it \(selfx, lab qemu unavailable here\)/);
  assert.doesNotMatch(r.stdout, /add "icesuite-selfx" to "plugins"/, 'already listed');
  // With the path set, the command runs and doctor is quiet about it.
  r = run(d, ['selfx', 'qemu', 'install'], { ICESUITE_PLUGIN_PATH: d }); assert.equal(r.status, 5); assert.equal(r.stdout.trim(), 'selfx qemu install');
  assert.doesNotMatch(run(d, ['doctor'], { ICESUITE_PLUGIN_PATH: d }).stdout, /this repository is the plug-in/);
  // Not listed in .icesuite.json: the hint says to list it too; other unknown commands still print help.
  const e = repo(); fs.copyFileSync(path.join(d, 'package.json'), path.join(e, 'package.json'));
  assert.match(run(e, ['selfx']).stderr, /add "icesuite-selfx" to "plugins" in \.icesuite\.json/);
  assert.match(run(e, ['nope']).stderr, /unknown command "nope"/);
});

test('init: detects the repository; --shims replaces only known copies', () => {
  const d = tmp();
  spawnSync('git', ['init', '-q', d]); spawnSync('git', ['-C', d, 'remote', 'add', 'origin', 'https://github.com/Example/My-App.git']);
  fs.mkdirSync(path.join(d, 'docs/standards'), { recursive: true }); fs.mkdirSync(path.join(d, 'scripts'));
  fs.writeFileSync(path.join(d, 'docs/standards/VM-LAB-STANDARD.md'), '# VM Lab Standard (v1.2)\n');
  fs.writeFileSync(path.join(d, 'lab.env'), 'LAB_PROJECT=x\n'); fs.writeFileSync(path.join(d, 'lab.lxc.env'), '');
  fs.copyFileSync(path.join(here, '../tools/pii-scan.mjs'), path.join(d, 'scripts/pii-scan.mjs'));
  fs.copyFileSync(path.join(here, 'golden/old/lab.master-v1.2.sh'), path.join(d, 'scripts/lab.sh'));
  fs.writeFileSync(path.join(d, 'scripts/repo-check.mjs'), '// a local edit\n');
  const r = run(d, ['init', '--shims', '--kind', 'app']);
  assert.equal(r.status, 1, 'a kept copy makes init exit 1'); assert.match(r.stdout, /kept scripts\/repo-check\.mjs/);
  const m = JSON.parse(fs.readFileSync(path.join(d, '.icesuite.json'), 'utf8'));
  assert.equal(m.project.name, 'my-app', 'named after the repository, not the folder'); assert.equal(m.project.repo, 'Example/My-App'); assert.equal(m.project.kind, 'app');
  assert.deepEqual(m.standards, { 'VM-LAB-STANDARD': 'v1.2' }); assert.deepEqual(m.lab, { env: 'lab.env', roles: ['main'], extraEnvs: ['lab.lxc.env'] });
  assert.equal(m.devkit, VERSION);
  assert.match(fs.readFileSync(path.join(d, 'scripts/pii-scan.mjs'), 'utf8'), /icesuite-devkit shim/);
  assert.match(fs.readFileSync(path.join(d, 'scripts/lab.sh'), 'utf8'), /icesuite-devkit shim/);
  assert.equal(fs.readFileSync(path.join(d, 'scripts/repo-check.mjs'), 'utf8'), '// a local edit\n');
  assert.match(run(d, ['init']).stdout, /exists \(kept/);
});

test('shims call icesuite with the repository as root', () => {
  const d = repo(); fs.mkdirSync(path.join(d, 'scripts')); fs.mkdirSync(path.join(d, 'sub'));
  const binDir = tmp(); fs.symlinkSync(BIN, path.join(binDir, 'icesuite'));
  for (const [f, c] of [['scripts/lab.sh', 'lab'], ['scripts/pii-scan.mjs', 'pii']]) { fs.writeFileSync(path.join(d, f), shimText(f, c)); fs.chmodSync(path.join(d, f), 0o755); }
  const env = { PATH: `${binDir}:${STUBS}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: d, ICESUITE_MACHINE: path.join(d, 'machine.json'), STUB_EXISTS: 'lab-demo-main', STUB_LOG: path.join(d, 'stub.log') };
  let r = spawnSync('bash', [path.join(d, 'scripts/lab.sh'), 'push'], { cwd: path.join(d, 'sub'), env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.match(fs.readFileSync(path.join(d, 'stub.log'), 'utf8'), new RegExp(`rsync .*${d}/ lab@`));
  r = spawnSync(process.execPath, [path.join(d, 'scripts/pii-scan.mjs'), 'nope'], { cwd: d, env, encoding: 'utf8' });
  assert.equal(r.status, 2); assert.match(r.stdout, /pii-scan\.mjs — PII Redaction Standard/);
});

test('update: changelog sections between two versions', () => {
  const text = '# Changelog\n\n## [Unreleased]\n- next\n\n## [1.2.0] - 2027-01-10\n### Added\n- b\n\n## [1.1.0] - 2026-12-20\n- a\n\n## [1.0.0] - 2026-12-06\n- first\n';
  const s = changelog(text);
  assert.deepEqual(s.map((x) => x.version), ['Unreleased', '1.2.0', '1.1.0', '1.0.0']);
  assert.deepEqual(between(s, '1.0.0', '1.2.0').map((x) => x.version), ['1.2.0', '1.1.0']);
  assert.equal(s[1].date, '2027-01-10'); assert.match(s[1].body, /### Added/);
});

test('update --standards: older copies, a copied script, the manifest; what was edited here is kept', () => {
  const own = ownStandards(), P = 'PII-REDACTION-STANDARD', V = 'VM-LAB-STANDARD', now = own[P].version;
  const make = (manifest) => {
    const d = repo({ manifest }); fs.mkdirSync(path.join(d, 'docs/standards'), { recursive: true }); fs.mkdirSync(path.join(d, 'scripts'));
    fs.copyFileSync(path.join(here, 'golden/old/pii-redaction-standard.v1.md'), path.join(d, `docs/standards/${P}.md`));
    fs.writeFileSync(path.join(d, `docs/standards/${V}.md`), own[V].text + 'a line of our own\n');
    fs.copyFileSync(path.join(here, 'golden/old/lab.master-v1.2.sh'), path.join(d, 'scripts/lab.sh')); fs.chmodSync(path.join(d, 'scripts/lab.sh'), 0o755);
    fs.writeFileSync(path.join(d, 'CLAUDE.md'), `- \`${P}.md\` (v1)\n- \`${V}.md\` (v1)\n`);
    return d;
  };
  const read = (d, f) => fs.readFileSync(path.join(d, f), 'utf8');
  let d = make({ devkit: '1.0.0', standards: { [P]: 'v1', [V]: 'v1' } });
  let r = run(d, ['update', '--standards']);
  assert.equal(r.status, 1); assert.match(r.stdout, /update docs\/standards\/PII-REDACTION-STANDARD\.md: v1 → /); assert.match(read(d, `docs/standards/${P}.md`), /\(v1\)/, 'nothing changes without --yes');
  r = run(d, ['update', '--standards', '--yes']); assert.equal(r.status, 0, r.stderr);
  const m = JSON.parse(read(d, '.icesuite.json'));
  assert.equal(m.devkit, VERSION); assert.equal(m.standards[P], now); assert.equal(m.standards[V], 'v1', 'a kept file keeps its entry');
  assert.equal(read(d, `docs/standards/${P}.md`), own[P].text); assert.match(read(d, `docs/standards/${V}.md`), /a line of our own/);
  assert.match(r.stdout, /KEPT {3}docs\/standards\/VM-LAB-STANDARD\.md: .*differs: edited here/);
  assert.match(r.stdout, /update scripts\/lab\.sh/); assert.ok(own[V].text.includes(read(d, 'scripts/lab.sh'))); assert.ok(fs.statSync(path.join(d, 'scripts/lab.sh')).mode & 0o100, 'still executable');
  assert.match(r.stdout, /CLAUDE\.md:1 still says PII-REDACTION-STANDARD v1/); assert.doesNotMatch(r.stdout, /CLAUDE\.md:2/); assert.match(read(d, 'CLAUDE.md'), /\(v1\)/);
  assert.match(r.stdout, /pii-scan tree: /, 'the new scanner runs');
  r = run(d, ['update', '--standards']); assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /already on[\s\S]*nothing to update/);
  // One standard by name, without a manifest; an unknown name; --to another version.
  d = make({}); fs.rmSync(path.join(d, '.icesuite.json')); fs.mkdirSync(path.join(d, '.git'));
  r = run(d, ['update', '--yes', '--standards', 'pii-redaction']); assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(read(d, `docs/standards/${P}.md`), own[P].text); assert.doesNotMatch(r.stdout, /^ {2}(update|same|KEPT) +scripts\/lab\.sh/m); assert.ok(!fs.existsSync(path.join(d, '.icesuite.json')));
  r = run(d, ['update', '--standards', 'no-such']); assert.equal(r.status, 2); assert.match(r.stderr, /carries no NO-SUCH-STANDARD/);
  assert.equal(run(d, ['update', '--standards', '--to', '0.0.1']).status, 2);
});

test('update --standards: an older standard somebody edited is kept, and its script with it', () => {
  const P = 'PII-REDACTION-STANDARD', rel = `docs/standards/${P}.md`, old = fs.readFileSync(path.join(here, 'golden/old/pii-redaction-standard.v1.md'), 'utf8');
  const d = repo({ manifest: { devkit: '1.0.0', standards: { [P]: 'v1' } } });
  fs.mkdirSync(path.join(d, 'docs/standards'), { recursive: true }); fs.mkdirSync(path.join(d, 'scripts'));
  fs.writeFileSync(path.join(d, rel), old + 'a line of our own\n'); fs.writeFileSync(path.join(d, 'scripts/pii-scan.mjs'), 'an old copy\n');
  const r = run(d, ['update', '--standards', '--yes']); assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /KEPT {3}docs\/standards\/PII-REDACTION-STANDARD\.md: v1 is older, but not a text this devkit knows: edited here\?/);
  assert.match(r.stdout, /KEPT {3}scripts\/pii-scan\.mjs: stays with PII-REDACTION-STANDARD/);
  assert.equal(fs.readFileSync(path.join(d, rel), 'utf8'), old + 'a line of our own\n');
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, '.icesuite.json'), 'utf8')).standards[P], 'v1');
  fs.writeFileSync(path.join(d, rel), old); assert.equal(planStandards(d, [P])[0].action, 'write', 'the published text is replaced');
});

test('update --standards: lib/known-copies.json lists the text of every standard carried here', () => {
  // A release that vendors a new version adds its checksum, or the next devkit would take this text for an edited one.
  for (const [name, s] of Object.entries(ownStandards())) assert.ok(knownStandards()[name]?.includes(sha256(s.text)), name);
});

test('update --standards: the package carries them', () => {
  assert.ok(JSON.parse(fs.readFileSync(path.join(here, '../package.json'), 'utf8')).files.includes('docs/standards/'));
  assert.ok(Object.values(ownStandards()).every((s) => s.version));
});

test('update: moves the pin with --yes, refuses without it when not interactive', () => {
  const d = repo({ manifest: { devkit: '0.0.1', $schema: 'https://raw.githubusercontent.com/Stealthx3/icesuite-devkit/v0.0.1/schemas/icesuite.schema.json' } });
  let r = run(d, ['update']); assert.equal(r.status, 1); assert.match(r.stderr, /--yes/);
  r = run(d, ['update', '--yes']); assert.equal(r.status, 0, r.stderr);
  const m = JSON.parse(fs.readFileSync(path.join(d, '.icesuite.json'), 'utf8'));
  assert.equal(m.devkit, VERSION); assert.match(m.$schema, new RegExp(`/v${VERSION}/schemas/`));
  assert.match(run(d, ['update']).stdout, /already on/);
  assert.equal(run(d, ['update', '--to', '0.0.1']).status, 1, 'downgrade needs a flag');
  assert.equal(run(d, ['update', '--to', '99.0.0']).status, 1);
});

test('a .mjs shim finds its repository when the path has a space or a %-escape (1.0.1)', () => {
  const d = path.join(tmp(), 'my repo %20 x'); fs.mkdirSync(path.join(d, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(d, '.icesuite.json'), JSON.stringify({ schemaVersion: 1, devkit: VERSION, project: { name: 'demo' } }));
  const binDir = tmp(); const fake = path.join(binDir, 'icesuite');
  fs.writeFileSync(fake, '#!/bin/sh\nprintf "%s|%s" "$ICESUITE_ROOT" "$*"\n'); fs.chmodSync(fake, 0o755);
  fs.writeFileSync(path.join(d, 'scripts/pii-scan.mjs'), shimText('scripts/pii-scan.mjs', 'pii'));
  const env = { PATH: `${binDir}:${path.dirname(process.execPath)}:/usr/bin:/bin` };
  const r = spawnSync(process.execPath, [path.join(d, 'scripts/pii-scan.mjs'), 'scan'], { cwd: d, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, `${d}|pii scan`);
});

test('init --shims replaces a shim written by an older devkit and skips a current one (1.0.1)', () => {
  const d = repo(); fs.mkdirSync(path.join(d, 'scripts'));
  const older = shimText('scripts/pii-scan.mjs', 'pii').replace(/fileURLToPath\(import\.meta\.url\)/, 'new URL(import.meta.url).pathname');
  fs.writeFileSync(path.join(d, 'scripts/pii-scan.mjs'), older);
  assert.match(run(d, ['init', '--shims']).stdout, /replaced scripts\/pii-scan\.mjs with a shim for icesuite pii \(a shim from an older devkit\)/);
  assert.equal(fs.readFileSync(path.join(d, 'scripts/pii-scan.mjs'), 'utf8'), shimText('scripts/pii-scan.mjs', 'pii'));
  assert.match(run(d, ['init', '--shims']).stdout, /skipped scripts\/pii-scan\.mjs: already the current shim/);
});

test('the VM Lab v1.4 and v1.6 §10 lab.sh are known copies: init --shims replaces them', () => {
  for (const v of ['v1.4', 'v1.6']) {
    const d = repo(); fs.mkdirSync(path.join(d, 'scripts'));
    fs.copyFileSync(path.join(here, `golden/old/lab.master-${v}.sh`), path.join(d, 'scripts/lab.sh'));
    assert.match(run(d, ['init', '--shims']).stdout, /replaced scripts\/lab\.sh with a shim for icesuite lab \(a known copy\)/, v);
  }
});

test('repo-check progress counts phases the v1.1 way, like icesuite progress', async () => {
  const { V11_PLAN } = await import('./fixtures/progress/plans.mjs');
  const d = repo(); fs.mkdirSync(path.join(d, 'docs')); fs.writeFileSync(path.join(d, 'docs/PLAN.md'), V11_PLAN);
  fs.writeFileSync(path.join(d, 'README.md'), '# Demo\n\n<!-- progress:start -->\n<!-- progress:end -->\n');
  fs.writeFileSync(path.join(d, 'progress.config.json'), JSON.stringify({ plan: 'docs/PLAN.md', out: 'docs/progress/index.html' }));
  const r = run(d, ['repo-check', 'progress']);
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /50% \(2\/4\)/);
});

test('the v1.1 reference progress.mjs and devkit\'s repo-check.mjs are known copies', () => {
  const d = repo(); fs.mkdirSync(path.join(d, 'scripts'));
  fs.copyFileSync(path.join(here, 'golden/old/progress.master-v1.1.mjs'), path.join(d, 'scripts/progress.mjs'));
  fs.copyFileSync(path.join(here, '../tools/repo-check.mjs'), path.join(d, 'scripts/repo-check.mjs'));
  const out = run(d, ['init', '--shims']).stdout;
  assert.match(out, /replaced scripts\/progress\.mjs .*\(a known copy\)/); assert.match(out, /replaced scripts\/repo-check\.mjs .*\(same as devkit\)/);
});

test('postmortem counts phases the v1.1 way, like the reference script; that script is a known copy', async () => {
  const { V11_PLAN } = await import('./fixtures/progress/plans.mjs');
  const reference = path.join(here, 'golden/old/postmortem.master-v1.1.mjs');
  const mine = (script) => {
    const d = repo(); fs.mkdirSync(path.join(d, 'docs')); fs.writeFileSync(path.join(d, 'docs/PLAN.md'), V11_PLAN + '\n## Phase 3 — No tasks yet\n');
    const r = script ? spawnSync(process.execPath, [script, 'mine', '--no-transcripts'], { cwd: d, env: { PATH: process.env.PATH, HOME: d }, encoding: 'utf8' }) : run(d, ['postmortem', 'mine', '--no-transcripts']);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(fs.readFileSync(path.join(d, 'docs/postmortem/metrics.json'), 'utf8')).plan;
  };
  const plan = mine(null);
  assert.deepEqual(plan, { file: 'docs/PLAN.md', phases: 2, total: 4, done: 2, open: 2 }); assert.deepEqual(plan, mine(reference));
  const d = repo(); fs.mkdirSync(path.join(d, 'scripts')); fs.copyFileSync(reference, path.join(d, 'scripts/postmortem.mjs'));
  assert.match(run(d, ['init', '--shims']).stdout, /replaced scripts\/postmortem\.mjs .*\(a known copy\)/);
});

test('init names the project after the GitHub repository, else the folder', () => {
  const named = (remote) => {
    const d = path.join(tmp(), 'some-worktree'); fs.mkdirSync(d); spawnSync('git', ['init', '-q'], { cwd: d });
    if (remote) spawnSync('git', ['remote', 'add', 'origin', remote], { cwd: d });
    const r = run(d, ['init']); assert.equal(r.status, 0, r.stderr);
    return JSON.parse(fs.readFileSync(path.join(d, '.icesuite.json'), 'utf8')).project.name;
  };
  assert.equal(named('https://github.com/Example/My.App.git'), 'my-app');
  assert.equal(named('git@github.com:Example/.github.git'), 'github');
  assert.equal(named(null), 'some-worktree');
});

test("lab: devkit's list of lab.sh subcommands matches the script", async () => {
  const { LAB_SUBCOMMANDS } = await import('../lib/cli.mjs');
  const line = fs.readFileSync(path.join(here, '../tools/lab.sh'), 'utf8').match(/^\s+(doctor\|[a-z|]+)\)/m)[1];
  assert.deepEqual([...LAB_SUBCOMMANDS].sort(), line.split('|').sort());
});

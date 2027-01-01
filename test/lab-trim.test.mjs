// lab.sh trim and doctor's discard check, against a fake guest: virsh, virt-xml, qemu-img and ssh are scripts that
// keep its definition, state and disk file in a folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const SCRIPT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../tools/lab.sh');
const G = 'lab-demo-main';
const MB = 1 << 20;

function lab(t, { discard = '', state = 'shut off', extraDisk = '', file = `${G}.qcow2` } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-trim-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const f = (n) => path.join(d, n);
  fs.mkdirSync(f('bin')); fs.mkdirSync(f('pool'));
  const put = (n, body) => fs.writeFileSync(f(`bin/${n}`), `#!/usr/bin/env bash\nD='${d}'\n${body}\n`, { mode: 0o755 });
  put('virsh', `case " $* " in
  *" dumpxml "*) cat "$D/xml";;
  *" dominfo "*) [[ "$*" == *${G}* ]] || exit 1; echo "Managed save:   $(cat "$D/saved" 2>/dev/null || echo no)";;
  *" domstate "*) cat "$D/state";;
  *" domifaddr "*) echo " vnet0 52:54:00:xx:xx:xx ipv4 198.51.100.7/24";;
  *" pool-dumpxml "*) echo "<path>$D/pool</path>";;
  *" vol-path "*) echo "$D/pool/\${*: -1}";;
  *" start "*) echo start >> "$D/did"; echo running > "$D/state";;
  *" shutdown "*) echo shutdown >> "$D/did"; echo "shut off" > "$D/state";;
  *" list "*) printf '%s\\n' ${G} lab-other-main;;
  *" snapshot-list "*) printf 'clean\\nprovisioned\\n\\n';;
esac; exit 0`);
  put('virt-xml', `new="$(sed "0,/type='qcow2'/s//type='qcow2' discard='unmap'/" "$D/xml")"
case "$*" in
  *--print-diff*) printf '%s\\n' "$new" | diff -u "$D/xml" - ; [ ! -e "$D/more" ] || printf -- '-  <vcpu>2</vcpu>\\n+  <vcpu>4</vcpu>\\n'; exit 0;;
  *--define*) echo define >> "$D/did"; printf '%s\\n' "$new" > "$D/xml";;
esac`);
  put('qemu-img', 'echo check >> "$D/did"; rc="$(cat "$D/check" 2>/dev/null || echo 0)"; echo "check says $rc"; exit "$rc"');
  put('ssh', `case "$*" in *fstrim*) echo fstrim >> "$D/did"; [ ! -e "$D/hook" ] || . "$D/hook"; truncate -s 0 "$D/pool/${G}.qcow2"; echo "/: 4 MiB trimmed on /dev/vda1";; esac; exit 0`);
  fs.writeFileSync(f('state'), state); fs.writeFileSync(f('meminfo'), 'MemAvailable: 99999999 kB\n');
  fs.writeFileSync(f('xml'), `<domain type='kvm'>
  <devices>
    <disk type='file' device='disk'>
      <driver name='qemu' type='qcow2'${discard}/>
      <source file='${d}/pool/${file}'/>
      <backingStore type='file'><source file='${d}/pool/base.qcow2'/></backingStore>
      <target dev='vda' bus='virtio'/>
    </disk>
    <disk type='file' device='cdrom'>
      <driver name='qemu' type='raw'/>
      <target dev='sda' bus='sata'/>
    </disk>${extraDisk}
  </devices>
</domain>
`);
  fs.writeFileSync(f(`pool/${G}.qcow2`), Buffer.alloc(200 * MB, 1));
  fs.writeFileSync(f('key'), 'x'); fs.writeFileSync(f('key.pub'), 'x');
  fs.writeFileSync(f('lab.env'), `LAB_PROJECT=demo\nLAB_RAM_MB=1\nLAB_HOST_RESERVE_MB=0\nLAB_SSH_KEY="${f('key.pub')}"\nLAB_AUTO_VIEW=0\n`);
  const env = { PATH: `${f('bin')}:/usr/bin:/bin`, HOME: d, LAB_ROOT: d, LAB_MEMINFO: f('meminfo') };
  const kids = []; t.after(() => kids.forEach((k) => k.kill('SIGKILL')));
  return {
    f,
    run: (...a) => { const r = spawnSync('bash', [SCRIPT, ...a], { env, cwd: d, encoding: 'utf8', timeout: 30000 }); return { status: r.status, out: r.stdout + r.stderr }; },
    start: (...a) => { const k = spawn('bash', [SCRIPT, ...a], { env, cwd: d, stdio: 'ignore' }); kids.push(k); return { k, done: new Promise((res) => k.on('close', (c) => res(c))) }; },
    did: () => (fs.existsSync(f('did')) ? fs.readFileSync(f('did'), 'utf8').trim().split('\n').join(' ') : ''),
    state: () => fs.readFileSync(f('state'), 'utf8').trim(),
    xml: () => fs.readFileSync(f('xml'), 'utf8'),
  };
}

test('trim: sets discard, starts, trims, shuts down, and says what came free', (t) => {
  const l = lab(t); const r = l.run('trim');
  assert.equal(r.status, 0, r.out); assert.equal(l.did(), 'check define start fstrim shutdown check'); assert.equal(l.state(), 'shut off');
  assert.match(l.xml(), /type='qcow2' discard='unmap'/); assert.match(r.out, /file 0\.2 -> 0\.0 GiB, pool drive [\d.]+ -> [\d.]+ GiB free/);
  assert.match(r.out, /its 2 snapshot\(s\) are kept/);
});

test('trim: a guest with discard already is only trimmed', (t) => {
  const l = lab(t, { discard: " discard='unmap'" }); assert.equal(l.run('trim').status, 0); assert.equal(l.did(), 'check start fstrim shutdown check');
});

test('trim: refused, and nothing changed', (t) => {
  const second = "\n    <disk type='file' device='disk'><driver name='qemu' type='qcow2'/><source file='/x/b.qcow2'/><target dev='vdb'/></disk>";
  const cases = [[{ state: 'running' }, {}, /is running; somebody may be using it/], [{ state: 'paused' }, {}, /is paused/], [{}, { saved: 'yes' }, /saved state/],
    [{ extraDisk: second }, {}, /not exactly one disk/], [{ file: 'base.qcow2' }, {}, /is base\.qcow2, not/], [{}, { more: '' }, /more than one line/], [{}, { check: '2' }, /check before failed/]];
  for (const [opts, files, why] of cases) {
    const l = lab(t, opts); for (const [n, v] of Object.entries(files)) fs.writeFileSync(l.f(n), v);
    const xml = l.xml(); const r = l.run('trim');
    assert.equal(r.status, 1, r.out); assert.match(r.out, why); assert.equal(l.xml(), xml); assert.doesNotMatch(l.did(), /start|define|shutdown/);
  }
});

test('trim: leaked clusters are no damage; a check that fails afterwards is an error', (t) => {
  let l = lab(t); fs.writeFileSync(l.f('check'), '3'); assert.match(l.run('trim').out, /leaked clusters/); assert.equal(l.state(), 'shut off');
  l = lab(t); fs.writeFileSync(l.f('hook'), 'echo 2 > "$D/check"'); const r = l.run('trim'); assert.equal(r.status, 1); assert.match(r.out, /check after failed/);
});

test('trim: fstrim fails, or trim is stopped: the guest it started goes off', async (t) => {
  let l = lab(t); fs.writeFileSync(l.f('hook'), 'exit 1');
  const r = l.run('trim'); assert.equal(r.status, 1); assert.match(r.out, /fstrim failed/); assert.equal(l.state(), 'shut off');
  l = lab(t); fs.writeFileSync(l.f('hook'), 'sleep 2');
  const s = l.start('trim'); for (let i = 0; i < 200 && !l.did().includes('fstrim'); i++) await delay(25);
  s.k.kill('SIGTERM'); assert.notEqual(await s.done, 0); assert.equal(l.state(), 'shut off');
});

test('while a guest is trimmed, nobody else uses it', async (t) => {
  const l = lab(t); fs.writeFileSync(l.f('hook'), 'sleep 3');
  const s = l.start('trim'); for (let i = 0; i < 200 && !l.did().includes('fstrim'); i++) await delay(25);
  for (const a of [['up'], ['down'], ['run', 'true'], ['trim'], ['revert', 'clean']]) { const r = l.run(...a); assert.equal(r.status, 1, a[0]); assert.match(r.out, /is being trimmed/); }
  assert.equal(await s.done, 0); assert.doesNotMatch(l.run('snaps').out, /is being trimmed/);
});

test('doctor names this project\'s guests without discard', (t) => {
  assert.match(lab(t).run('doctor').out, /warn guest lab-demo-main: disk vda has no discard=unmap.*icesuite lab trim main/);
  const r = lab(t, { discard: " discard='unmap'" }).run('doctor').out; assert.doesNotMatch(r, /no discard=unmap/);
  assert.doesNotMatch(lab(t).run('doctor').out, /lab-other-main/);
});

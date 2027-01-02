// lab up's guest limit: which guests count, where they are looked for, and what happens when a libvirt is not there or
// gives no answer. The count is icesuite-lab's (lib/cap.sh); the last test compares the two texts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const LAB = path.resolve(here, '../tools/lab.sh');
const ABSENT = ["Failed to connect socket to '/run/libvirt/libvirt-sock': No such file or directory", 'no connection driver available for qemu:///session', "Cannot find 'virtqemud' in path"];
const SILENT = ["Failed to connect socket to '/run/libvirt/libvirt-sock': Connection refused", 'authentication unavailable: no polkit agent available', ''];

function lab(cmd, env = {}, labEnv = '') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-count-'));
  fs.writeFileSync(path.join(d, 'key.pub'), 'ssh-ed25519 AAAAtest lab@example'); fs.writeFileSync(path.join(d, 'key'), 'x');
  fs.writeFileSync(path.join(d, 'lab.env'), `LAB_PROJECT=icedemo\nLAB_BASE_VOL=b.qcow2\nLAB_RAM_MB=1\nLAB_HOST_RESERVE_MB=0\nLAB_SSH_KEY="${d}/key.pub"\nLAB_AUTO_VIEW=0\n${labEnv}`);
  fs.writeFileSync(path.join(d, 'meminfo'), 'MemAvailable: 62914560 kB\n');
  const r = spawnSync('bash', [LAB, cmd], { cwd: d, encoding: 'utf8', env: { PATH: `${path.join(here, 'golden/stubs')}:/usr/bin:/bin`, HOME: d, LAB_ROOT: d, LAB_MAX_GUESTS: '3', LAB_MEMINFO: path.join(d, 'meminfo'), STUB_LOG: path.join(d, 'stub.log'), ...env } });
  fs.rmSync(d, { recursive: true, force: true }); return r;
}
const refused = (r, why) => { assert.equal(r.status, 1, r.stdout); assert.match(r.stderr, why); };
const qemu = (n) => `/usr/bin/qemu-system-x86_64 -name guest=${n},debug-threads=on`;

test('system and session count together, by IceSuite\'s names only', () => {
  const two = { STUB_EXISTS: 'lab-icefin-main lab-audiocaps-main lab-ti-tape-main lab-altered-main somebody-else' };
  assert.equal(lab('up', two).status, 0);
  refused(lab('up', { ...two, STUB_SESSION: 'argosy-lab-kde' }), /guest limit: 3 IceSuite guests already running/);
  assert.match(lab('doctor', { ...two, STUB_SESSION: 'argosy-lab-kde' }).stdout, /running IceSuite guests: 3 of LAB_MAX_GUESTS=3/);
  refused(lab('up', { ...two, STUB_SESSION: 'lab-mine-main', LAB_SUITE_GUESTS: 'lab-mine-*' }), /guest limit: 3/);
});

test('guests that run without libvirt count, and none counts twice', () => {
  const env = { STUB_EXISTS: 'lab-icefin-main lab-icetube-main', STUB_PROCESSES: [qemu('lab-icefin-main'), qemu('lab-icetube-main')].join('\n') };
  assert.equal(lab('up', env).status, 0);
  refused(lab('up', { ...env, STUB_PROCESSES: `${env.STUB_PROCESSES}\n/opt/icesuite-qemu/bin/qemu-system-x86_64 -name lab-icesuite-lab-av,process=x -m 4096` }), /guest limit: 3/);
});

test('a libvirt that is not there is no reason to refuse; its guests are found by their processes', () => {
  for (const e of ABSENT) {
    assert.equal(lab('up', { STUB_SESSION_ERROR: e }).status, 0, e);
    assert.equal(lab('up', { STUB_SYSTEM_ERROR: e }, 'LAB_URI=qemu:///session\n').status, 0, e);
  }
  refused(lab('up', { STUB_SYSTEM_ERROR: ABSENT[0], STUB_PROCESSES: [1, 2, 3].map((n) => qemu(`lab-ice${n}`)).join('\n') }, 'LAB_URI=qemu:///session\n'), /guest limit: 3/);
});

test('one that gives no answer is: up refuses and names it, doctor warns; without a limit nobody asks', () => {
  for (const e of SILENT) for (const u of ['system', 'session']) {
    const env = { [`STUB_${u.toUpperCase()}_ERROR`]: e }; const why = new RegExp(`virsh gives no answer on qemu:///${u}, so the running guests can't be counted`);
    refused(lab('up', env), why); assert.match(lab('doctor', env).stdout, why); assert.equal(lab('up', { ...env, LAB_MAX_GUESTS: '' }).status, 0);
  }
});

test('on another lab host its own guests count, not this computer\'s', () => {
  const env = { STUB_EXISTS: 'lab-ice1 lab-ice2', STUB_SESSION: 'lab-ice3', STUB_PROCESSES: qemu('lab-ice4') };
  assert.equal(lab('up', env, 'LAB_URI=qemu+ssh://host.example/system\n').status, 0);
  refused(lab('up', { ...env, STUB_EXISTS: 'lab-ice1 lab-ice2 lab-ice5' }, 'LAB_URI=qemu+ssh://host.example/system\n'), /guest limit: 3/);
});

test('the count is the same text as icesuite-lab\'s', (t) => {
  const block = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '').match(/^# --- guest count:[^]*?^# --- end of guest count ---$/m)?.[0];
  const theirs = block(path.join(process.env.ICESUITE_LAB || path.resolve(here, '../../icesuite-lab'), 'lib/cap.sh'));
  if (!theirs && !process.env.ICESUITE_LAB) return t.skip('no icesuite-lab with lib/cap.sh beside this checkout (CI fetches one)');
  assert.ok(theirs, 'no guest count in icesuite-lab\'s lib/cap.sh'); assert.equal(block(LAB), theirs);
});

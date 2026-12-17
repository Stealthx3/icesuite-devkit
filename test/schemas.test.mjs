import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validate } from '../lib/schema.mjs';
import { checkManifest, loadManifest, findRoot, compareVersions, manifestSchema } from '../lib/manifest.mjs';
import { loadMachine, machineSchema, labEnv } from '../lib/machine.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL(f, import.meta.url), 'utf8'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'icesuite-test-'));
const base = () => ({ schemaVersion: 1, devkit: '1.0.0', project: { name: 'demo' } });

test('examples validate', () => {
  for (const f of ['icefin-player', 'audiocaps']) {
    const r = checkManifest(read(`../examples/${f}.icesuite.json`));
    assert.deepEqual(r.errors, [], f);
  }
  assert.deepEqual(validate(machineSchema(), read('../examples/machine.example.json')), []);
});

test('the minimal manifest is valid', () => assert.deepEqual(checkManifest(base()).errors, []));

test('manifest: required keys, exact pins, kebab names', () => {
  assert.match(checkManifest({}).errors.join('\n'), /missing required "devkit"/);
  for (const devkit of ['^1.0.0', '1.0', 'v1.0.0', 'latest']) assert.ok(checkManifest({ ...base(), devkit }).errors.length, devkit);
  assert.ok(checkManifest({ ...base(), devkit: '1.0.0-rc.1' }).errors.length === 0);
  assert.ok(checkManifest({ ...base(), project: { name: 'Demo App' } }).errors.length);
  assert.ok(checkManifest({ ...base(), schemaVersion: 2 }).errors.length);
  assert.ok(checkManifest({ ...base(), project: { name: 'demo', colour: 'x' } }).errors.length, 'unknown project key');
});

test('manifest: standards keys and versions', () => {
  assert.deepEqual(checkManifest({ ...base(), standards: { 'VM-LAB-STANDARD': 'v1.2' } }).errors, []);
  assert.ok(checkManifest({ ...base(), standards: { 'vm-lab': 'v1.2' } }).errors.length);
  assert.ok(checkManifest({ ...base(), standards: { 'VM-LAB-STANDARD': '1.2' } }).errors.length);
});

test('manifest: plug-in sections', () => {
  const fork = { upstream: 'a/b' };
  assert.match(checkManifest({ ...base(), fork }).errors.join(), /belongs to plug-in icesuite-forkkit/);
  assert.deepEqual(checkManifest({ ...base(), fork, plugins: { 'icesuite-forkkit': '1.0.0' } }).errors, []);
  assert.match(checkManifest({ ...base(), colours: {} }).errors.join(), /unknown section/);
  assert.deepEqual(checkManifest({ ...base(), 'x-notes': { any: 1 } }).errors, []);
  const w = checkManifest({ ...base(), plugins: { 'icesuite-other': '0.1.0' }, other: {} });
  assert.deepEqual(w.errors, []); assert.equal(w.warnings.length, 1);
  const owned = checkManifest({ ...base(), plugins: { 'icesuite-other': '0.1.0' }, other: {}, stray: {} }, { owned: { other: 'icesuite-other' } });
  assert.match(owned.errors.join(), /stray: unknown section/);
});

test('machine: everything optional, unknown keys rejected, URLs checked', () => {
  assert.deepEqual(validate(machineSchema(), {}), []);
  assert.ok(validate(machineSchema(), { pool: 'x' }).length, 'pool belongs under lab');
  assert.ok(validate(machineSchema(), { lab: { maxGuests: 0 } }).length);
  assert.ok(validate(machineSchema(), { alerts: { backup: { url: 'ftp://x' } } }).length);
  assert.ok(validate(machineSchema(), { lab: { bases: { d: {} } } }).length, 'a base needs vol');
});

test('loadManifest and findRoot', () => {
  const d = tmp(); const sub = path.join(d, 'a', 'b'); fs.mkdirSync(sub, { recursive: true });
  assert.equal(loadManifest(d).exists, false);
  fs.writeFileSync(path.join(d, '.icesuite.json'), '{ nope');
  assert.match(loadManifest(d).errors[0], /not valid JSON/);
  fs.writeFileSync(path.join(d, '.icesuite.json'), JSON.stringify(base()));
  assert.equal(findRoot(sub, {}), d);
  assert.equal(findRoot(sub, { ICESUITE_ROOT: sub }), sub);
  const m = loadManifest(d); assert.deepEqual(m.errors, []); assert.equal(m.data.project.name, 'demo');
});

test('loadMachine and labEnv precedence', () => {
  const d = tmp(); const f = path.join(d, 'machine.json');
  assert.equal(loadMachine({ ICESUITE_MACHINE: f }).exists, false);
  fs.writeFileSync(f, JSON.stringify({ lab: { pool: 'p1', maxGuests: 3, sshKey: '~/k.pub', bases: { deb: { vol: 'deb.qcow2', osVariant: 'debian13' } } } }));
  const m = loadMachine({ ICESUITE_MACHINE: f }); assert.deepEqual(m.errors, []);
  const e = labEnv(m, { LAB_POOL: 'mine' });
  assert.equal(e.LAB_POOL, undefined, 'an explicit environment value wins');
  assert.equal(e.LAB_MAX_GUESTS, '3');
  assert.equal(e.LAB_SSH_KEY, path.join(os.homedir(), 'k.pub'));
  assert.equal(e.LAB_BASES, 'deb=deb.qcow2:debian13');
  const x = loadMachine({ XDG_CONFIG_HOME: d }); assert.equal(x.file, path.join(d, 'icesuite', 'machine.json'));
});

test('loadMachine: unknown keys are warnings, so a newer machine.json never breaks an older devkit', () => {
  const d = tmp(); const f = path.join(d, 'machine.json');
  fs.writeFileSync(f, JSON.stringify({ lab: { pool: 'p1', futureKey: ['x'], bases: { deb: { vol: 'd.qcow2', later: 1 } } }, laterTop: true }));
  const m = loadMachine({ ICESUITE_MACHINE: f });
  assert.deepEqual(m.errors, []);
  assert.deepEqual(m.warnings.sort(), ['/lab/bases/deb/later: unknown key "later"', '/lab/futureKey: unknown key "futureKey"', '/laterTop: unknown key "laterTop"']);
  assert.equal(labEnv(m, {}).LAB_POOL, 'p1', 'known keys still apply');
  fs.writeFileSync(f, JSON.stringify({ lab: { pool: '', maxGuests: 0, futureKey: 1 } }));
  const bad = loadMachine({ ICESUITE_MACHINE: f });
  assert.equal(bad.errors.length, 2, 'a known key with a bad value is still an error'); assert.equal(bad.warnings.length, 1);
});

test('compareVersions', () => {
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('1.0.0', '1.0.1'), -1);
  assert.equal(compareVersions('1.10.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.0.0-rc.1', '1.0.0'), -1);
  assert.equal(compareVersions('v2.0.0', '1.9.0'), 1);
});

test('the schemas themselves are well formed', () => {
  for (const s of [manifestSchema(), machineSchema()]) { assert.equal(s.type, 'object'); assert.ok(s.$id.includes('icesuite-devkit')); }
});

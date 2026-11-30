import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BIN = new URL('../bin/icesuite.mjs', import.meta.url).pathname;
const run = (args, opts = {}) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', ...opts });
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('version and help', () => {
  assert.equal(run(['--version']).stdout.trim(), pkg.version);
  assert.equal(run(['help']).status, 0);
  assert.equal(run([]).status, 2);
  assert.equal(run(['nope']).status, 2);
});

test('doctor: valid manifest, pin mismatch warns, bad machine file fails', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'icesuite-cli-'));
  fs.writeFileSync(path.join(d, '.icesuite.json'), JSON.stringify({ schemaVersion: 1, devkit: '9.9.9', project: { name: 'demo' } }));
  const env = { ...process.env, ICESUITE_MACHINE: path.join(d, 'none.json') };
  let r = run(['doctor'], { cwd: d, env });
  assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /pins 9\.9\.9/);
  fs.writeFileSync(path.join(d, 'm.json'), JSON.stringify({ lab: { pool: 3 } }));
  r = run(['doctor'], { cwd: d, env: { ...env, ICESUITE_MACHINE: path.join(d, 'm.json') } });
  assert.equal(r.status, 1); assert.match(r.stdout, /machine\.json has 1 problem/);
});

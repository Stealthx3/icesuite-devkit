import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readLock } from '../lib/locks.mjs';

const BIN = new URL('../bin/icesuite.mjs', import.meta.url).pathname;
const lock = (own, crates) => `version = 4\n\n[[package]]\nname = "${own}"\nversion = "1.0.0"\n` + crates.map(([n, v]) => `\n[[package]]\nname = "${n}"\nversion = "${v}"\nsource = "registry+https://example.org"\nchecksum = "00"\ndependencies = [\n "x",\n]\n`).join('');
function repos(all) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'icesuite-locks-'));
  for (const [name, crates] of Object.entries(all)) { fs.mkdirSync(path.join(d, name)); fs.writeFileSync(path.join(d, name, 'Cargo.lock'), lock(name, crates)); }
  return (...a) => spawnSync(process.execPath, [BIN, 'locks', ...a], { cwd: d, encoding: 'utf8' });
}

test('locks: a lock file read: versions per crate, the repository\'s own crates left out', () => {
  const l = readLock(lock('own', [['syn', '2.0.1'], ['syn', '3.0.0'], ['libc', '0.2.9']]));
  assert.deepEqual([...l.keys()], ['syn', 'libc']); assert.deepEqual([...l.get('syn')], ['2.0.1', '3.0.0']);
});

test('locks: against a base, a library may lock only what the base does', () => {
  const run = repos({
    bundle: [['libc', '0.2.10'], ['syn', '2.0.1'], ['syn', '3.0.0'], ['zbus', '6.11.1'], ['only-bundle', '1.0.0']],
    good: [['libc', '0.2.10'], ['syn', '3.0.0'], ['only-good', '9.0.0']],
    behind: [['libc', '0.2.9'], ['syn', '2.0.1'], ['zbus', '6.2.1']],
  });
  let r = run('--base', 'bundle', 'good');
  assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /2 shared crates, none differs from bundle/);
  r = run('--base', 'bundle', 'good', 'behind/Cargo.lock');
  assert.equal(r.status, 1); assert.match(r.stdout, /libc +0\.2\.10 +0\.2\.10 +0\.2\.9 \*/); assert.match(r.stdout, /zbus +6\.11\.1 +— +6\.2\.1 \*/);
  assert.doesNotMatch(r.stdout, /syn|only-/); assert.match(r.stdout, /2 of 3 shared crates differ from bundle/);
});

test('locks: without a base, any two that differ', () => {
  const run = repos({ a: [['libc', '1.0.0'], ['x', '1.0.0']], b: [['libc', '1.0.1'], ['x', '1.0.0']] });
  const r = run('a', 'b'); assert.equal(r.status, 1); assert.match(r.stdout, /1 of 2 shared crates differ/);
  assert.equal(run('a', 'a').status, 0);
});

test('locks: usage and unreadable files exit 2, never "none differs"', () => {
  const run = repos({ a: [['libc', '1.0.0']], empty: [] });
  for (const args of [[], ['a'], ['--nope', 'a', 'a'], ['a', 'missing'], ['a', 'empty']]) { const r = run(...args); assert.equal(r.status, 2, args.join(' ')); assert.doesNotMatch(r.stdout, /none differs/); }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PII = new URL('../tools/pii-scan.mjs', import.meta.url).pathname;

// A repo and a private config dir in a temp folder; git's global config is kept out.
function setup(identity) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'icesuite-pii-'));
  const conf = path.join(d, 'conf'), repo = path.join(d, 'repo');
  fs.mkdirSync(path.join(conf, 'pii-redaction'), { recursive: true }); fs.mkdirSync(repo);
  if (identity) fs.writeFileSync(path.join(conf, 'pii-redaction', 'identity.json'), JSON.stringify(identity));
  const env = { ...process.env, XDG_CONFIG_HOME: conf, GIT_CONFIG_GLOBAL: path.join(d, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tname = and\n');
  spawnSync('git', ['init', '-q'], { cwd: repo, env });
  spawnSync('git', ['config', 'user.name', 'Example Maintainer'], { cwd: repo, env });
  fs.writeFileSync(path.join(repo, 'README.md'), 'This and that, and the other: Al went to Zygmuntowski Street.\n');
  const run = (...a) => spawnSync(process.execPath, [PII, ...a], { cwd: repo, env, encoding: 'utf8' });
  return { conf, repo, run };
}

test('pii: common words and short tokens in the identity file are ignored and warned about', () => {
  const { run } = setup({ version: 1, names: ['Al', 'Zygmuntowski'], discovered: { names: ['and'], usernames: ['the'] } });
  const r = run('scan');
  assert.equal(r.status, 1, r.stdout); // the real name still fails
  assert.equal((r.stdout.match(/FAIL README\.md:1 \[names\]/g) || []).length, 1, r.stdout);
  assert.match(r.stdout, /warn identity file \[names\] discovered\.names holds "and", .*ignored\. To remove it, run init again/);
  assert.match(r.stdout, /warn identity file \[usernames\] discovered\.usernames holds "the"/);
  assert.match(r.stdout, /warn identity file \[names\] names holds \*\*, .*delete it from the "names" list in /);
  assert.doesNotMatch(r.stdout, /holds "Al"/); // short non-words are masked
});

test('pii: discovery skips common words, so init clears a bad discovered entry', () => {
  const { conf, run } = setup({ version: 1, names: ['Zygmuntowski'], discovered: { names: ['and'] } });
  assert.equal(run('init').status, 0);
  const id = JSON.parse(fs.readFileSync(path.join(conf, 'pii-redaction', 'identity.json'), 'utf8'));
  assert.deepEqual(id.discovered.names, []); // global user.name "and" is not taken
  assert.deepEqual(id.names, ['Zygmuntowski']); // the user's own list is kept
  assert.doesNotMatch(run('scan').stdout, /identity file/);
});

test('pii: the staged scan (pre-commit hook) does not repeat the identity warnings', () => {
  const { repo, run } = setup({ version: 1, discovered: { names: ['and'] } });
  spawnSync('git', ['add', 'README.md'], { cwd: repo });
  const r = run('scan', '--staged');
  assert.equal(r.status, 0, r.stdout); assert.doesNotMatch(r.stdout, /identity file/);
});

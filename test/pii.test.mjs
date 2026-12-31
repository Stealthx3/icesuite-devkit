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

test('pii: named paths are read where they are, inside the repository or not; nothing is skipped silently', () => {
  const { repo, run } = setup({ version: 1, names: ['Zygmuntowski'] });
  const pkg = fs.mkdtempSync(path.join(os.tmpdir(), 'icesuite-pii-pkg-')); // a release package outside the repository
  fs.mkdirSync(path.join(pkg, 'docs')); fs.writeFileSync(path.join(pkg, 'docs', 'notes.txt'), 'Built by Zygmuntowski.\n');
  fs.writeFileSync(path.join(pkg, 'clean.txt'), 'nothing here\n');
  let r = run('scan', pkg); // a folder outside: every file in it
  assert.equal(r.status, 1, r.stdout); assert.match(r.stdout, /FAIL \S*docs\/notes\.txt:1 \[names\]/);
  r = run('scan', path.join(pkg, 'docs', 'notes.txt')); // one file outside, by absolute path
  assert.equal(r.status, 1, r.stdout); assert.match(r.stdout, /FAIL \S*notes\.txt:1 \[names\]/);
  assert.equal(run('scan', path.join(pkg, 'clean.txt')).status, 0);
  fs.mkdirSync(path.join(repo, 'docs')); fs.writeFileSync(path.join(repo, 'docs', 'a.md'), 'Zygmuntowski\n');
  r = run('scan', 'docs'); // a folder inside the repository, by relative path
  assert.equal(r.status, 1, r.stdout); assert.match(r.stdout, /FAIL docs\/a\.md:1 \[names\]/);
  r = run('scan', path.join(repo, 'README.md')); // inside, by absolute path
  assert.equal(r.status, 1, r.stdout); assert.match(r.stdout, /FAIL README\.md:1 \[names\]/);
  r = run('scan', path.join(pkg, 'missing.txt'));
  assert.equal(r.status, 2); assert.match(r.stderr, /scan: .*missing\.txt: no such file or directory/);
  fs.mkdirSync(path.join(pkg, 'empty'));
  r = run('scan', path.join(pkg, 'empty'));
  assert.equal(r.status, 2); assert.match(r.stderr, /scan: nothing to scan in /); assert.doesNotMatch(r.stdout, /CLEAN/);
  assert.equal(run('fix', path.join(pkg, 'missing.txt')).status, 2);
  r = run('fix', pkg, '--apply'); // fix reaches outside files too
  assert.equal(r.status, 0, r.stderr); assert.doesNotMatch(fs.readFileSync(path.join(pkg, 'docs', 'notes.txt'), 'utf8'), /Zygmuntowski/);
});

// ---------- known gaps: a scan that says CLEAN about something it did not read ----------
// `todo` tests state what should happen and fail today; they are reported without failing the run.
// The scanner is PII-REDACTION-STANDARD's own script, so its fix goes through that standard.
const FILLER = 'nothing personal on this line\n';

test('pii gap: a text file over 5 MB that holds a name is not CLEAN', { todo: 'only a warning today, exit 0' }, () => {
  const { repo, run } = setup({ version: 1, names: ['Zygmuntowski'] });
  fs.writeFileSync(path.join(repo, 'README.md'), 'clean\n');
  fs.writeFileSync(path.join(repo, 'strings.txt'), FILLER.repeat(Math.ceil((5 * 1024 * 1024) / FILLER.length) + 1) + 'Zygmuntowski\n');
  const r = run('scan');
  assert.notEqual(r.status, 0, r.stdout); assert.doesNotMatch(r.stdout, /CLEAN/);
});

test('pii gap: a compiled file that holds a name is not CLEAN', { todo: 'skipped without a word today, exit 0' }, () => {
  const { repo, run } = setup({ version: 1, names: ['Zygmuntowski'] });
  fs.writeFileSync(path.join(repo, 'README.md'), 'clean\n');
  fs.writeFileSync(path.join(repo, 'libdemo.so.1'), Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0]), Buffer.from('\0built by Zygmuntowski\0')]));
  const r = run('scan');
  assert.match(r.stdout, /libdemo\.so\.1/, 'the file is at least mentioned');
  assert.notEqual(r.status, 0, r.stdout);
});

test('pii gap: /root in a scanned file is a home directory', { todo: 'no rule covers /root today' }, () => {
  const { repo, run } = setup({ version: 1 });
  fs.writeFileSync(path.join(repo, 'README.md'), 'built in /root/project/src\n');
  assert.equal(run('scan').status, 1);
});

// The scanning machine's own home is always a finding, so a CI build path is caught on the CI runner and
// passes elsewhere: the answer depends on where the scan runs. These two are nobody's home.
test('pii: build machines\' home directories pass a source scan, on purpose (a release archive needs its own rule)', () => {
  const { repo, run } = setup({ version: 1 });
  fs.writeFileSync(path.join(repo, 'README.md'), '/home/docker/src /home/build/x\n');
  const r = run('scan');
  assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /CLEAN/);
});

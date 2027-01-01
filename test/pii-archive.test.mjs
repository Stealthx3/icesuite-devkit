// icesuite pii archive: something planted in each place a release file can hide it, and files it can't read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { homesIn, stringsIn, textLines, dirtree, realAddress } from '../lib/pii-archive.mjs';

const BIN = new URL('../bin/icesuite.mjs', import.meta.url).pathname;
const NAME = 'Zygmuntowski'; // made up, from pii.test.mjs
const HOME = '/home/' + 'builder7/src/demo', WIN = 'C:\\Users\\' + 'builder7\\src'; // nobody's home

function tarOf(entries, { owner = 'root', end = true } = {}) {
  const out = [];
  for (const [name, data, type = '0', link = ''] of entries) {
    const h = Buffer.alloc(512), body = Buffer.from(data ?? '');
    h.write(name, 0); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(body.length.toString(8).padStart(11, '0') + '\0', 124); h.write('00000000000\0', 136); h.write('        ', 148);
    h.write(type, 156); h.write(link, 157); h.write('ustar\x0000', 257); h.write(owner, 265); h.write('root', 297);
    h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    out.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return Buffer.concat(end ? [...out, Buffer.alloc(1024)] : out);
}
function zipOf(entries, { flags = 0, method = 8 } = {}) {
  const parts = [], dir = []; let at = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name), raw = Buffer.from(data), z = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(method, 8); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(flags, 8); c.writeUInt16LE(method, 10); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, z); dir.push(c, n); at += 30 + n.length + z.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, e]);
}
/** A classic PDB with one stream whose blocks are stored in reverse, so text over a block edge is cut in the file. */
function pdbOf(text, bs = 512) {
  const body = Buffer.alloc(bs * 2, 'x'); body.write(text, bs - 10);
  const dir = Buffer.alloc(16); dir.writeUInt32LE(1, 0); dir.writeUInt32LE(body.length, 4); dir.writeUInt32LE(5, 8); dir.writeUInt32LE(4, 12);
  const f = Buffer.alloc(bs * 6); f.write('Microsoft C/C++ MSF 7.00\r\n\x1aDS\0\0\0', 'latin1');
  f.writeUInt32LE(bs, 32); f.writeUInt32LE(6, 40); f.writeUInt32LE(dir.length, 44); f.writeUInt32LE(2, 52);
  f.writeUInt32LE(3, bs * 2); dir.copy(f, bs * 3); body.copy(f, bs * 5, 0, bs); body.copy(f, bs * 4, bs); return f;
}
const elf = (...parts) => Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]), Buffer.alloc(64), ...parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))), Buffer.alloc(8)]);

function check(name, buf, { identity, config, args = [] } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'icesuite-arch-')); const conf = path.join(d, 'conf', 'pii-redaction'), repo = path.join(d, 'repo');
  fs.mkdirSync(conf, { recursive: true }); fs.mkdirSync(repo);
  if (identity) fs.writeFileSync(path.join(conf, 'identity.json'), JSON.stringify(identity));
  if (config) fs.writeFileSync(path.join(repo, '.pii-redaction.json'), JSON.stringify(config));
  fs.writeFileSync(path.join(d, name), buf);
  const r = spawnSync(process.execPath, [BIN, 'pii', 'archive', path.join(d, name), ...args], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, XDG_CONFIG_HOME: path.join(d, 'conf'), ICESUITE_NO_PIN_WARNING: '1' } });
  fs.rmSync(d, { recursive: true, force: true });
  assert.ok(!r.stdout.includes('builder7') && !r.stdout.includes(NAME), 'a found value is never printed: ' + r.stdout);
  return r;
}
const dirty = (r, where) => { assert.equal(r.status, 1, r.stdout + r.stderr); assert.match(r.stdout, /NOT CLEAN/); if (where) assert.match(r.stdout, where); };
const tgz = (entries, o) => zlib.gzipSync(tarOf(entries, o));

test('archive: a clean release is CLEAN, with the number of files read', () => {
  const r = check('demo.tar.gz', tgz([['demo/bin/demo', elf('nothing personal')], ['demo/README.md', 'hello\n']]));
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /CLEAN · 0 fail · 0 warn · 2 file\(s\) read · rules only/);
  for (const tiny of ['', 'x', 'PK', '\x1f\x8b']) assert.equal(check('tiny.tar', tarOf([['t', tiny]])).status, 0, JSON.stringify(tiny));
});

test('archive: a home directory is refused wherever it is, build machines included', () => {
  dirty(check('a.tar.gz', tgz([['bin/x', elf(HOME)]])), /a\.tar\.gz!bin\/x|a\.tar!bin\/x/);
  dirty(check('b.tar.gz', tgz([['bin/x', elf('/home/' + 'runner/work/demo')]])), /\[home\]/);
  const root = '/' + 'root/'; // in two parts, so that a scan of this repository passes
  dirty(check('c.tar.gz', tgz([['notes.txt', `built in ${root}project/src\n`]])), /\/root\/…/);
  const folder = check('c2.tar.gz', tgz([['notes.txt', `tests/fixtures/htpc${root}sys/class\n`]])); // a folder called root
  assert.equal(folder.status, 0, folder.stdout + folder.stderr);
  dirty(check('c3.tar.gz', tgz([['notes.txt', `tests/fixtures/htpc${root.slice(0, -1)}/home/${'zyg' + 'munt'}/x\n`]])), /notes\.txt/);
  dirty(check('d.zip', zipOf([['bin/x.exe', Buffer.concat([Buffer.from('MZ\0\0'), Buffer.from(WIN, 'utf16le'), Buffer.alloc(2)])]])), /x\.exe \[home\]/);
  dirty(check('e.zip', zipOf([['bin/x.exe', Buffer.concat([Buffer.from('MZ\0'), Buffer.from(WIN, 'utf16le').swap16(), Buffer.alloc(2)])]])), /\[home\]/);
  dirty(check('f.zip', zipOf([['x.pdb', pdbOf(HOME)]])), /x\.pdb!stream 0 \[home\]/);
});

test('archive: a name from the identity file is found in compiled, large, nested and oddly named files', () => {
  const o = { identity: { version: 1, names: [NAME] } };
  dirty(check('a.tar.gz', tgz([['lib/libdemo.so.1', elf('\0by ' + NAME + '\0')]]), o), /libdemo\.so\.1 \[names\]/);
  const line = 'nothing personal on this line, number ';
  let big = ''; for (let i = 0; big.length < 6 * 1024 * 1024; i++) big += line + i + '\n';
  dirty(check('b.tar.gz', tgz([['strings.txt', big + NAME + '\n']]), o), /strings\.txt \[names\]/);
  dirty(check('c.tar.gz', tgz([['one-line.js', 'x'.repeat(5 * 1024 * 1024) + ' ' + NAME + ' ' + 'y'.repeat(2 * 1024 * 1024)]]), o), /\[names\]/);
  dirty(check('d.zip', zipOf([['inner.tar.gz', tgz([['deep.zip', zipOf([['a.bin', elf(NAME)]])]])]]), o), /deep\.zip!a\.bin/);
  // Names the source scan leaves out on purpose.
  dirty(check('e.tar.gz', tgz([['node_modules/x/index.js', NAME], ['DEMO-STANDARD.md', NAME], ['scripts/pii-scan.mjs', NAME]]), o), /3 fail/);
  dirty(check('f.tar.gz', tgz([['docs/' + NAME + '.txt', NAME]]), o), /<name hidden, #1> \[names\]/);
  dirty(check('f.zip', zipOf([[NAME + '.zip', zipOf([['a.txt', NAME]])]]), o), /<name hidden, #1>!a\.txt \[names\]/);
  dirty(check(NAME + '.zip', zipOf([['a.txt', 'x']]), o), /<name hidden/);
  dirty(check('g.tar.gz', tgz([['link', '', '2', '/srv/' + NAME]]), o), null);
  dirty(check('h.tar.gz', zlib.gzipSync(tarOf([['a', Buffer.from('\ufeff' + NAME, 'utf16le')]])), o), /\[names\]/);
});

test('archive: compressed parts inside a file are read', () => {
  const o = { identity: { version: 1, names: [NAME] } };
  const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32BE(data.length, 0); h.write(type, 4); return Buffer.concat([h, data, Buffer.alloc(4)]); };
  const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('zTXt', Buffer.concat([Buffer.from('Author\0\0'), zlib.deflateSync(NAME)])), chunk('IEND', Buffer.alloc(0))]);
  dirty(check('a.zip', zipOf([['icon.png', png]]), o), /icon\.png!text chunk/);
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n'), zlib.deflateSync(NAME + ' '.repeat(50)), Buffer.from('\nendstream\nendobj\n')]);
  dirty(check('b.zip', zipOf([['guide.pdf', pdf]]), o), /guide\.pdf!stream 1/);
  // An ELF with one compressed section, as compressed debug information is stored.
  const z = zlib.deflateSync(Buffer.from('DW_AT_comp_dir ' + NAME)); const f = Buffer.alloc(64 + 64 + 24 + z.length);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]).copy(f); f.writeBigUInt64LE(64n, 40); f.writeUInt16LE(64, 58); f.writeUInt16LE(1, 60);
  f.writeBigUInt64LE(0x800n, 72); f.writeBigUInt64LE(128n, 88); f.writeBigUInt64LE(BigInt(24 + z.length), 96); f.writeUInt32LE(1, 128); z.copy(f, 152);
  dirty(check('c.zip', zipOf([['demo.debug', f]]), o), /compressed section 0/);
});

test('archive: what it cannot read fails, unless named with --unread-ok', () => {
  dirty(check('a.zip', zipOf([['inner.7z', Buffer.from('7z\xbc\xaf\x27\x1c rest', 'latin1')]])), /can't read it: 7-Zip/);
  dirty(check('b.zip', zipOf([['secret.txt', 'x']], { flags: 1 })), /encrypted/);
  dirty(check('c.zip', zipOf([['x', 'y']], { method: 12 })), /zip method 12/);
  dirty(check('d.tar.gz', tgz([['x', 'y']]).subarray(0, 60)), /can't read it/);
  dirty(check('e.tar', tarOf([['x', 'y'.repeat(900)]]).subarray(0, 900)), /ends in the middle/);
  const font = zipOf([['f.woff2', Buffer.from('wOF2 rest')]]);
  dirty(check('f.zip', font), /WOFF2/);
  const ok = check('f.zip', font, { args: ['--unread-ok', 'f.zip!*.woff2'] });
  assert.equal(ok.status, 0, ok.stdout); assert.match(ok.stdout, /warn .*allowed by --unread-ok/);
});

test('archive: every finding counts, past the 60 the scanner lists', () => {
  const entries = Array.from({ length: 150 }, (_, i) => [`f${i}.txt`, NAME]);
  const r = check('a.tar.gz', tgz(entries), { identity: { version: 1, names: [NAME] }, args: ['--all'] });
  dirty(r, /150 fail/); assert.equal((r.stdout.match(/\[names\]/g) || []).length, 150);
  // In one file: a name behind 200 other hits is still found.
  const mails = Array.from({ length: 200 }, (_, i) => `someone${i}@vendor.invalid`).join('\n');
  dirty(check('b.tar.gz', tgz([['notes.txt', mails + '\n' + NAME + '\n']]), { identity: { version: 1, names: [NAME] }, args: ['--all'] }), /notes\.txt \[names\]/);
});

test("archive: the project's allow list applies, its skip list doesn't; an owner in the tar is a warning", () => {
  const rel = tgz([['doc.txt', 'see ' + HOME + '\n']]);
  assert.equal(check('a.tar.gz', rel, { config: { allow: ['/home/' + 'builder7'] } }).status, 0);
  assert.equal(check('a.tar.gz', rel, { config: { allow: ['builder7'] } }).status, 0);
  dirty(check('a.tar.gz', rel, { config: { skip: ['**'] } }));
  const r = check('b.tar.gz', tgz([['x', 'y']], { owner: 'builder7' }));
  assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /warn .*names the owner b\*+7/);
});

test('archive: machine code that looks like an address passes; a real one in a compiled file is still found', () => {
  const at = '@', noise = [['m', 't.Hi'], ['M', 'L.VzMo'], ['aG', 'xy.de'], ['q7w', 'x.com'], ['xyz', 'abc.Qw'], ['abc', 'defg.Us']].map((p) => p.join(at));
  const bin = (s) => tgz([['bin/x', elf(...noise.map((n) => '\0' + n + '\0'), s)]]);
  const r = check('a.tar.gz', bin('')); assert.equal(r.status, 0, r.stdout);
  for (const real of [['jane.roe', 'mail.vendor.com'], ['JANE', 'VENDOR.DE'], ['bob', 'my-isp.co.uk']].map((p) => p.join(at))) { assert.ok(realAddress(real), real); dirty(check('b.tar.gz', bin(real)), /bin\/x \[emails\]/); }
  for (const n of noise) assert.equal(realAddress(n), false, n);
  // UTF-16 text in a compiled file is held to the same rule; a text file keeps the scanner's own.
  dirty(check('c.zip', zipOf([['x.exe', Buffer.concat([Buffer.from('MZ\0\0'), Buffer.from(['jane.roe', 'vendor.com'].join(at), 'utf16le'), Buffer.alloc(2)])]])), /\[emails\]/);
  dirty(check('d.tar.gz', tgz([['notes.txt', 'write to ' + noise[0] + '\n']])), /notes\.txt \[emails\]/);
  // The owner's own address is found whatever it looks like.
  const own = ['x', 'q.zz'].join(at);
  dirty(check('e.tar.gz', bin('\0' + own + '\0'), { identity: { version: 1, emails: [own] } }), /bin\/x \[emails\]/);
});

test('archive: usage errors exit 2', () => {
  const r = (...a) => spawnSync(process.execPath, [BIN, 'pii', 'archive', ...a], { encoding: 'utf8' });
  assert.equal(r().status, 2); assert.equal(r('/nonexistent.zip').status, 2); assert.equal(r('--nope').status, 2);
});

test('archive helpers: homes, text runs and Flatpak folder lists', () => {
  const h = '/home/';
  assert.deepEqual(homesIn(`https://example.com${h}page and src${h}index.js`), []);
  assert.equal(homesIn('-I' + HOME)[0].shown, h + 'b******7');
  // In a compiled file strings run together; a URL there is still a URL.
  assert.equal(homesIn('panicked at' + HOME, { compiled: true }).length, 1);
  assert.deepEqual(homesIn(`https://example.com${h}page`, { compiled: true }), []);
  assert.equal(homesIn('file://' + HOME).length, 1);
  // A Java class: a package called home is no home; one stray length character before a path is allowed for.
  const cls = (s) => Buffer.concat([Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 65, 1, 0]), Buffer.from([s.length]), Buffer.from(s), Buffer.from([1, 0])]);
  const inClass = (s) => { const l = textLines(cls(s)); return l.flatMap((x) => homesIn(x, l)).length; };
  assert.equal(inClass(`Lcom/demo/ui${h}HomeScreen;`), 0); assert.equal(inClass(HOME + '/' + 'x'.repeat(20)), 1);
  assert.equal(homesIn('C:\\\\Users\\\\' + 'builder7\\\\x').length, 1);
  assert.deepEqual([...stringsIn(Buffer.from('\0\x01abcd\0ab\0'))], ['abcd']);
  assert.ok(textLines(Buffer.from('\ufeffhello', 'utf16le')).includes('hello'));
  const file = Buffer.concat([Buffer.from('a.txt\0'), Buffer.alloc(32, 0xab), Buffer.from([6])]);
  const dir = Buffer.concat([Buffer.from('sub\0'), Buffer.alloc(32, 1), Buffer.alloc(32, 2), Buffer.from([36, 4])]);
  const files = Buffer.concat([file, Buffer.from([file.length])]), dirs = Buffer.concat([dir, Buffer.from([dir.length])]);
  assert.deepEqual(dirtree(Buffer.concat([files, dirs, Buffer.from([files.length])])), { files: [['a.txt', 'ab'.repeat(32)]], dirs: [['sub', '01'.repeat(32)]] });
});

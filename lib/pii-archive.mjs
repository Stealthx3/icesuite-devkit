// icesuite pii archive <file…> — the PII check for a release file. It unpacks the file (archives inside archives
// too), reads the text in every file, compiled ones included, and gives that text to the standard's scanner
// (tools/pii-scan.mjs, unchanged). On top of the scanner's rules it refuses any home directory, a build machine's
// included, and it fails on whatever it can't read. It never prints a value it found, only a masked form.
//
// It works without a private identity file: then only the pattern rules and the project's .pii-redaction.json apply.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCANNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'pii-scan.mjs');
const MAX_DEPTH = 12, MAX_OUT = 2 ** 31 - 1; // one unpacked file: just under 2 GiB
const CHUNK = 2 * 1024 * 1024; // the scanner cuts up text files over 5 MB itself, without line numbers
const MIN_RUN = 4;
const PIECE = 512, OVERLAP = 160;

// ---------- what counts as a home directory ----------
const HOMES = [
  /\/(?:home|Users)\/+([A-Za-z0-9._-]+)/g,
  /\/root\/+([^\s"':;,)]+)/g,
  /(?<![A-Za-z])[A-Za-z]:[\\/]+Users[\\/]+([A-Za-z0-9._ -]+)/gi,
];
const mask = (v) => (v.length <= 3 ? '*'.repeat(v.length) : v[0] + '*'.repeat(Math.min(v.length - 2, 8)) + v[v.length - 1]);

// In a text file a folder called home inside a project is just a folder. In a compiled file one string can follow
// another with nothing between them, so there a letter before the path proves nothing. A URL's path never counts.
const NOT_START = /(?:^|[^A-Za-z0-9])-[A-Za-z]$/, INSIDE = /[\w.%-]$/, URL = /[a-z][a-z0-9+.-]*:\/\/[A-Za-z0-9.-]+[^\s"'<>]*$/i;

/** Home directories in one line, as [{ shown, full, who }]; `shown` never holds the name.
 *  `java`: a class file. It stores each string by itself, after its length, so only one stray character can come first. */
export function homesIn(line, { compiled = false, java = false } = {}) {
  const out = [];
  for (const re of HOMES) for (const m of line.matchAll(re)) {
    const before = line.slice(Math.max(0, m.index - 200), m.index);
    if (m[0][0] === '/' && (URL.test(before) || ((java ? before.length > 1 : !compiled) && INSIDE.test(before) && !NOT_START.test(before)))) continue;
    const root = m[0].startsWith('/root');
    const lead = m[0].slice(0, m[0].length - m[1].length);
    out.push({ full: root ? '/root' : m[0], who: root ? 'root' : m[1], shown: root ? '/root/…' : lead + mask(m[1]) });
  }
  return out;
}

// ---------- e-mail addresses in a compiled file ----------
// Machine code holds text that looks like a very short address, and any rebuild can bring another. In a compiled
// file an address must look like a real one: 3 characters or more before the @, a domain part of 2 or more, and a
// known ending in one case. The machine's own addresses (the private identity file) count whatever they look like.
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const ENDINGS = new Set(('com org net edu gov mil int info biz name io dev app me co ai tv cc xyz tech cloud email online site page team zone world live pro ' +
  'ac ar at au be bg br ca ch cl cn cz de dk ee es eu fi fr gr hk hr hu id ie il in is it jp kr lt lu lv ms mx my nl no nu nz pe ph pl pt ro rs ru se sg si sk th to tr tw ua uk us uy ve vn za').split(' '));
/** Whether an address found in a compiled file is worth reporting. */
export function realAddress(v) {
  const [local, domain] = v.split('@'), parts = domain.split('.'), end = parts.pop();
  return local.length >= 3 && parts[parts.length - 1].length >= 2 && ENDINGS.has(end.toLowerCase()) && (end === end.toLowerCase() || v === v.toUpperCase());
}
/** The owner's addresses, lower case: from the private identity file and git's global configuration. */
function ownAddresses() {
  const file = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'pii-redaction', 'identity.json');
  let id = {}; try { id = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* rules only */ }
  const git = spawnSync('git', ['config', '--global', 'user.email'], { encoding: 'utf8' }).stdout || '';
  return new Set([...(id.emails || []), ...(id.discovered?.emails || []), git.trim()].filter(Boolean).map((s) => s.toLowerCase()));
}
/** The lines of a compiled file for the scanner, with the @ taken out of what only looks like an address. */
const withoutNoise = (lines, own) => (lines.compiled ? lines.map((l) => (l.includes('@') ? l.replace(EMAIL, (v) => (realAddress(v) || [...own].some((o) => v.toLowerCase().includes(o)) ? v : v.replace('@', ' '))) : l)) : lines);

// ---------- text in a file ----------
/** The runs of printable text in a binary: ASCII, and UTF-16 in either byte order at any offset. Each line once. */
export function stringsIn(buf) {
  const out = new Set();
  const printable = (c) => (c >= 0x20 && c < 0x7f) || c === 9;
  let start = -1;
  for (let i = 0; i <= buf.length; i++) {
    if (i < buf.length && printable(buf[i])) { if (start < 0) start = i; continue; }
    if (start >= 0 && i - start >= MIN_RUN) out.add(buf.latin1Slice(start, i));
    start = -1;
  }
  // UTF-16: printable, 0, printable, 0 … The big-endian form of the same text is this one, a byte later.
  for (let i = 0; i + 1 < buf.length;) {
    if (!printable(buf[i]) || buf[i + 1] !== 0) { i++; continue; }
    let j = i; while (j + 1 < buf.length && printable(buf[j]) && buf[j + 1] === 0) j += 2;
    // Big-endian text loses its last letter here (its zero comes before it), so take that one too.
    let s = buf.latin1Slice(i, j).replace(/\0/g, ''); if (j < buf.length && printable(buf[j])) s += String.fromCharCode(buf[j]);
    if (s.length >= MIN_RUN) out.add(s);
    i = j + 1;
  }
  return Object.assign([...out], { compiled: true });
}
/** All the text of a file: whole for a text file, the runs of text for a binary one. */
export function textLines(buf) {
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
    const even = Buffer.from(buf.subarray(2, buf.length - (buf.length % 2)));
    return (buf[0] === 0xfe ? even.swap16() : even).toString('utf16le').split(/\r?\n/);
  }
  if (!buf.includes(0)) return buf.toString('utf8').split(/\r?\n/);
  return Object.assign(stringsIn(buf), { java: buf.length >= 8 && buf.readUInt32BE(0) === 0xcafebabe && buf.readUInt16BE(6) >= 45 });
}

// ---------- containers ----------
const starts = (b, ...bytes) => bytes.every((x, i) => b[i] === x);
const magic = (b, s, at = 0) => b.length >= at + s.length && b.latin1Slice(at, at + s.length) === s;
const OPAQUE = [['7z\xbc\xaf\x27\x1c', '7-Zip'], ['Rar!', 'RAR'], ['MSCF', 'Windows cabinet'], ['hsqs', 'squashfs image'], ['wOF2', 'WOFF2 font'],
  ['BSJB', 'portable .NET symbols'], ['MSFZ', 'compressed PDB'], ['\xd0\xcf\x11\xe0', 'OLE document or MSI'], ['xar!', 'xar package'], ['LZIP', 'lzip'], ['\x04"M\x18', 'LZ4']];
class Unread extends Error {}

/** Unpacks with a system tool when Node has no reader for the format. */
function external(cmd, args, buf) {
  const r = spawnSync(cmd, args, { input: buf, maxBuffer: MAX_OUT });
  if (r.error?.code === 'ENOENT') throw new Unread(`needs ${cmd}, which isn't installed`);
  if (r.error || r.status !== 0) throw new Unread(`${cmd} failed: ${(r.error?.message || r.stderr.toString()).trim().split('\n')[0].slice(0, 120)}`);
  return r.stdout;
}
const cstr = (b, a, z) => { const e = b.indexOf(0, a); return b.toString('utf8', a, e < 0 || e > z ? z : e); };

function gzip(buf) {
  const meta = []; const flags = buf[3]; let at = 10;
  if (flags & 4) at += 2 + buf.readUInt16LE(at);
  if (flags & 8) { const s = cstr(buf, at, buf.length); meta.push(s); at += Buffer.byteLength(s) + 1; }
  if (flags & 16) meta.push(cstr(buf, at, buf.length));
  return { data: zlib.gunzipSync(buf, { maxOutputLength: MAX_OUT }), meta };
}

/** Tar entries: { name, data, meta }. Reads ustar, GNU long names and pax headers. */
function* tar(buf) {
  let at = 0, long = null, longLink = null, pax = {}, ended = false;
  const num = (a, n) => {
    if (buf[a] & 0x80) { let v = 0; for (let i = a + 1; i < a + n; i++) v = v * 256 + buf[i]; return v; }
    return parseInt(cstr(buf, a, a + n).trim() || '0', 8);
  };
  while (at + 512 <= buf.length) {
    if (buf.subarray(at, at + 512).every((x) => x === 0)) { ended = true; break; }
    if (!magic(buf, 'ustar', at + 257)) throw new Unread('a damaged tar header');
    const type = String.fromCharCode(buf[at + 156] || 48);
    const size = 'size' in pax ? +pax.size : num(at + 124, 12);
    if (!Number.isFinite(size) || at + 512 + size > buf.length) throw new Unread('the tar ends in the middle of a file');
    const data = buf.subarray(at + 512, at + 512 + size); const h = at; at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { long = cstr(data, 0, data.length); continue; }
    if (type === 'K') { longLink = cstr(data, 0, data.length); continue; }
    if (type === 'x' || type === 'g') {
      const p = {}; let i = 0;
      while (i < data.length) { const sp = data.indexOf(32, i); const n = +data.toString('utf8', i, sp); if (!n || sp < 0) break; const kv = data.toString('utf8', sp + 1, i + n - 1); const eq = kv.indexOf('='); p[kv.slice(0, eq)] = kv.slice(eq + 1); i += n; }
      if (type === 'x') pax = p; else yield { name: '(tar header)', data: null, meta: Object.values(p) };
      continue;
    }
    if (type === 'S') throw new Unread('a sparse file in the tar');
    const prefix = magic(buf, 'ustar\0', h + 257) ? cstr(buf, h + 345, h + 500) : '';
    const name = pax.path || long || (prefix ? prefix + '/' : '') + cstr(buf, h, h + 100);
    const link = pax.linkpath || longLink || cstr(buf, h + 157, h + 257);
    const owners = [pax.uname ?? cstr(buf, h + 265, h + 297), pax.gname ?? cstr(buf, h + 297, h + 329)].filter(Boolean);
    const other = Object.entries(pax).filter(([k]) => !['path', 'linkpath', 'uname', 'gname', 'size', 'mtime', 'atime', 'ctime'].includes(k)).map(([, v]) => v);
    yield { name, data: '07'.includes(type) ? data : null, meta: [name, link, ...other].filter(Boolean), owners };
    long = longLink = null; pax = {};
  }
  if (!ended && at < buf.length) throw new Unread('the tar has no end mark');
}

const eocdAt = (buf) => { for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf[i] === 0x50 && buf.readUInt32LE(i) === 0x06054b50 && i + 22 + buf.readUInt16LE(i + 20) === buf.length) return i; return -1; };
/** Zip entries, through the central directory. `lead`: bytes before the zip (a self-extracting program). */
function* zip(buf, end) {
  const n = buf.readUInt16LE(end + 10), size = buf.readUInt32LE(end + 12), off = buf.readUInt32LE(end + 16);
  if (n === 0xffff || off === 0xffffffff) throw new Unread('a zip64 archive');
  const lead = end - size - off;
  if (lead < 0) throw new Unread('a damaged zip directory');
  yield { name: '(zip comment)', data: null, meta: [buf.toString('utf8', end + 22)] };
  let at = end - size;
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Unread('a damaged zip directory');
    const flags = buf.readUInt16LE(at + 8), method = buf.readUInt16LE(at + 10), csize = buf.readUInt32LE(at + 20), usize = buf.readUInt32LE(at + 24);
    const nl = buf.readUInt16LE(at + 28), xl = buf.readUInt16LE(at + 30), cl = buf.readUInt16LE(at + 32), local = lead + buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nl), extra = buf.subarray(at + 46 + nl, at + 46 + nl + xl), comment = buf.toString('utf8', at + 46 + nl + xl, at + 46 + nl + xl + cl);
    at += 46 + nl + xl + cl;
    const meta = [name, comment, ...stringsIn(extra)].filter(Boolean);
    if (name.endsWith('/')) { yield { name, data: null, meta }; continue; }
    let data = null, unread = null;
    try {
      if (flags & 1) throw new Unread('it is encrypted');
      const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28); const raw = buf.subarray(from, from + csize);
      if (method === 0) data = raw;
      else if (method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: MAX_OUT });
      else if (method === 93) data = zstd(raw);
      else throw new Unread(`zip method ${method}`);
      if (data.length !== usize) throw new Unread('its size differs from the zip directory');
    } catch (e) { unread = e.message; }
    yield { name, data, meta, unread };
  }
}
const zstd = (buf) => (zlib.zstdDecompressSync ? zlib.zstdDecompressSync(buf, { maxOutputLength: MAX_OUT }) : external('zstd', ['-dc'], buf));

/** Members of an ar archive (.deb, static libraries). */
function* ar(buf) {
  let at = 8;
  while (at + 60 <= buf.length) {
    const name = buf.toString('utf8', at, at + 16).trim().replace(/\/$/, ''), size = +buf.toString('latin1', at + 48, at + 58);
    if (!Number.isFinite(size) || at + 60 + size > buf.length) throw new Unread('a damaged ar archive');
    yield { name: name || '(index)', data: buf.subarray(at + 60, at + 60 + size), meta: [name] };
    at += 60 + size + (size % 2);
  }
}

/** The streams of a classic PDB. Its blocks aren't in order, so a path could be cut in two when read straight. */
function* pdb(buf) {
  const bs = buf.readUInt32LE(32), dirBytes = buf.readUInt32LE(44), mapAt = buf.readUInt32LE(52) * bs;
  if (!bs || mapAt >= buf.length) throw new Unread('a damaged PDB');
  const join = (blocks, size) => { const out = Buffer.alloc(size); blocks.forEach((b, i) => buf.copy(out, i * bs, b * bs, b * bs + Math.min(bs, size - i * bs))); return out; };
  const dir = join(Array.from({ length: Math.ceil(dirBytes / bs) }, (_, i) => buf.readUInt32LE(mapAt + i * 4)), dirBytes);
  const n = dir.readUInt32LE(0); let at = 4 + n * 4;
  for (let s = 0; s < n; s++) {
    let size = dir.readUInt32LE(4 + s * 4); if (size === 0xffffffff) size = 0;
    const blocks = []; for (let i = 0; i < Math.ceil(size / bs); i++, at += 4) blocks.push(dir.readUInt32LE(at));
    if (size) yield { name: `stream ${s}`, data: join(blocks, size), meta: [], compiled: true };
  }
}

/** Compressed sections of a 64-bit ELF file (debug information, mostly), unpacked. */
function* elfCompressed(buf) {
  if (buf[4] !== 2 || buf[5] !== 1 || buf.length < 64) return;
  const shoff = Number(buf.readBigUInt64LE(40)), size = buf.readUInt16LE(58), n = buf.readUInt16LE(60);
  for (let i = 0; i < n; i++) {
    const h = shoff + i * size; if (h + 64 > buf.length) return;
    if (!(buf.readBigUInt64LE(h + 8) & 0x800n)) continue;
    const off = Number(buf.readBigUInt64LE(h + 24)), len = Number(buf.readBigUInt64LE(h + 32)); const type = buf.readUInt32LE(off), body = buf.subarray(off + 24, off + len);
    yield { name: `compressed section ${i}`, data: type === 1 ? zlib.inflateSync(body, { maxOutputLength: MAX_OUT }) : zstd(body), meta: [], compiled: true };
  }
}

/** The compressed text and profile chunks of a PNG. */
function* pngText(buf) {
  for (let at = 8; at + 12 <= buf.length;) {
    const len = buf.readUInt32BE(at), type = buf.latin1Slice(at + 4, at + 8), d = buf.subarray(at + 8, at + 8 + len); at += 12 + len;
    const z = d.indexOf(0);
    if (type === 'zTXt') yield { name: 'text chunk', data: zlib.inflateSync(d.subarray(z + 2)), meta: [] };
    if (type === 'iTXt' && d[z + 1] === 1) { const a = d.indexOf(0, z + 3), b = d.indexOf(0, a + 1); yield { name: 'text chunk', data: zlib.inflateSync(d.subarray(b + 1)), meta: [] }; }
    if (type === 'IEND') return;
  }
}

/** Compressed streams of a PDF. */
function* pdf(buf) {
  if (buf.includes('/Encrypt')) throw new Unread('an encrypted PDF');
  let at = 0, n = 0;
  while ((at = buf.indexOf('stream', at)) >= 0) {
    if (magic(buf, 'end', at - 3)) { at += 6; continue; }
    let from = at + 6; if (buf[from] === 13) from++; if (buf[from] === 10) from++;
    const to = buf.indexOf('endstream', from); if (to < 0) throw new Unread('a damaged PDF');
    const dict = buf.latin1Slice(Math.max(0, buf.lastIndexOf('obj', at)), at); n++; at = to + 9;
    if (!/\/FlateDecode/.test(dict) || /\/Subtype\s*\/Image/.test(dict)) continue;
    let data; try { data = zlib.inflateSync(buf.subarray(from, to), { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch { throw new Unread(`PDF stream ${n}`); }
    yield { name: `stream ${n}`, data, meta: [] };
  }
}

// ---------- Flatpak bundles ----------
// `flatpak build-import-bundle` turns a bundle into an OSTree repository: nothing is installed or run. Its files
// are zlib-compressed objects, and its folders are GVariant lists of names and checksums, read here.
const varOffset = (b, end, total) => { const w = total <= 0xff ? 1 : total <= 0xffff ? 2 : 4; return [w === 1 ? b[end - 1] : w === 2 ? b.readUInt16LE(end - 2) : b.readUInt32LE(end - 4), w]; };
function gvArray(b) {
  if (!b.length) return [];
  const [table, w] = varOffset(b, b.length, b.length); const n = (b.length - table) / w; const out = []; let from = 0;
  for (let i = 0; i < n; i++) { const p = table + i * w; const to = w === 1 ? b[p] : w === 2 ? b.readUInt16LE(p) : b.readUInt32LE(p); out.push(b.subarray(from, to)); from = to; }
  return out;
}
/** A dirtree object: { files: [[name, checksum]], dirs: [[name, checksum]] }. */
export function dirtree(b) {
  const [split, w] = varOffset(b, b.length, b.length);
  const entry = (e) => { const [nameEnd] = varOffset(e, e.length, e.length); return [e.toString('utf8', 0, nameEnd - 1), e.subarray(nameEnd, nameEnd + 32).toString('hex')]; };
  return { files: gvArray(b.subarray(0, split)).map(entry), dirs: gvArray(b.subarray(split, b.length - w)).map(entry) };
}
function* flatpak(buf, tmp) {
  const file = path.join(tmp, `bundle-${process.hrtime.bigint()}.flatpak`), repo = file + '.repo';
  fs.writeFileSync(file, buf);
  try {
    // An empty OSTree repository; build-import-bundle doesn't make one.
    for (const d of ['objects', 'tmp/cache', 'extensions', 'state', 'refs/heads', 'refs/mirror', 'refs/remotes']) fs.mkdirSync(path.join(repo, d), { recursive: true });
    fs.writeFileSync(path.join(repo, 'config'), '[core]\nrepo_version=1\nmode=archive-z2\n');
    external('flatpak', ['build-import-bundle', '--no-update-summary', repo, file], null);
    const obj = (sum, ext) => path.join(repo, 'objects', sum.slice(0, 2), sum.slice(2) + '.' + ext);
    const all = fs.readdirSync(path.join(repo, 'objects')).flatMap((d) => (d.length === 2 ? fs.readdirSync(path.join(repo, 'objects', d)).map((f) => d + f) : []));
    const trees = new Map(all.filter((f) => f.endsWith('.dirtree')).map((f) => { const s = f.slice(0, 64); return [s, dirtree(fs.readFileSync(obj(s, 'dirtree')))]; }));
    const inner = new Set([...trees.values()].flatMap((t) => t.dirs.map(([, s]) => s)));
    for (const f of all) if (/\.(commit|commitmeta)$/.test(f)) yield { name: '(commit)', data: fs.readFileSync(obj(f.slice(0, 64), f.slice(65))), meta: [] };
    const seen = new Set();
    function* walk(sum, at) {
      const t = trees.get(sum); if (!t) throw new Unread('a folder missing from the bundle');
      for (const [name, s] of t.files) {
        const p = at + name; seen.add(s);
        const raw = fs.readFileSync(obj(s, 'filez')); const head = raw.readUInt32BE(0);
        yield { name: p, data: raw.length > 8 + head ? zlib.inflateRawSync(raw.subarray(8 + head), { maxOutputLength: MAX_OUT }) : null, meta: [p, ...stringsIn(raw.subarray(8, 8 + head))] };
      }
      for (const [name, s] of t.dirs) yield* walk(s, at + name + '/');
    }
    for (const root of [...trees.keys()].filter((s) => !inner.has(s))) yield* walk(root, '');
    const left = all.filter((f) => f.endsWith('.filez') && !seen.has(f.slice(0, 64))).length;
    if (left) throw new Unread(`${left} file(s) of the bundle belong to no folder`);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); fs.rmSync(file, { force: true }); }
}

// ---------- the walk ----------
/** Reads one release file. Calls `leaf(name, lines)` for each file in it and `unread(name, why)` for what it can't read. */
export function readRelease(name, buf, { leaf, unread, owner = () => {}, tmp }, depth = 0) {
  const members = (list, { alsoSelf = false } = {}) => {
    if (alsoSelf) leaf(name, textLines(buf));
    for (const m of list) {
      const inner = `${name}!${m.name}`;
      if (m.meta?.length) leaf(inner + ' (name)', m.meta);
      for (const o of m.owners || []) owner(inner, o);
      if (m.unread) unread(inner, m.unread);
      else if (m.compiled) leaf(inner, stringsIn(m.data));
      else if (m.data) readRelease(inner, m.data, { leaf, unread, owner, tmp }, depth + 1);
    }
  };
  if (depth > MAX_DEPTH) return unread(name, 'archives nested too deep');
  const unpacked = (data, strip) => readRelease(name.replace(strip, (m) => (/^\.t/.test(m) && m !== '.tzst' ? '.tar' : '')) || name, data, { leaf, unread, owner, tmp }, depth + 1);
  try {
    if (starts(buf, 0x1f, 0x8b, 8)) { const g = gzip(buf); if (g.meta.length) leaf(name + ' (gzip header)', g.meta); return unpacked(g.data, /\.(gz|tgz)$/i); }
    if (starts(buf, 0x28, 0xb5, 0x2f, 0xfd)) return unpacked(zstd(buf), /\.(zst|tzst)$/i);
    if (starts(buf, 0xfd, 0x37, 0x7a, 0x58, 0x5a, 0)) return unpacked(external('xz', ['-dc'], buf), /\.(xz|txz)$/i);
    if (/^BZh[1-9]1AY&SY/.test(buf.latin1Slice(0, Math.min(10, buf.length)))) return unpacked(external('bzip2', ['-dc'], buf), /\.(bz2|tbz2?)$/i);
    if (magic(buf, 'flatpak\0\x01\0\x89\xe5') || magic(buf, 'xdg-app\0\x01\0\x89\xe5')) { leaf(name + ' (bundle header)', stringsIn(buf.subarray(0, 65536))); return members(flatpak(buf, tmp)); }
    if (magic(buf, 'ustar', 257)) return members(tar(buf));
    if (magic(buf, '!<arch>\n')) return members(ar(buf));
    if (magic(buf, 'Microsoft C/C++ MSF 7.00')) return members(pdb(buf));
    const end = magic(buf, 'PK') || magic(buf, 'MZ') || magic(buf, '\x7fELF') ? eocdAt(buf) : -1;
    if (end >= 0) return members(zip(buf, end), { alsoSelf: !magic(buf, 'PK') });
    if (magic(buf, 'PK\x03\x04')) return unread(name, 'a zip without its directory');
    for (const [m, what] of OPAQUE) if (magic(buf, m)) return unread(name, what);
    if (magic(buf, '\x7fELF')) return members(elfCompressed(buf), { alsoSelf: true });
    if (magic(buf, '\x89PNG')) return members(pngText(buf), { alsoSelf: true });
    if (magic(buf, '%PDF')) return members(pdf(buf), { alsoSelf: true });
    leaf(name, textLines(buf));
  } catch (e) { unread(name, e instanceof Unread ? e.message : `${e.code || e.name}: ${e.message}`.slice(0, 160)); }
}

// ---------- the scanner on the text ----------
/** Runs the standard's scanner over `leaves` ([{ name, lines }]); returns every finding: { name, kind, level, note }. */
function scan(leaves, tmp) {
  const dir = path.join(tmp, 'text'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
  const files = []; // each has its own number for a name: the scanner leaves some names out
  const put = (name, text) => { const f = `text/${String(files.length).padStart(7, '0')}.txt`; fs.writeFileSync(path.join(tmp, f), text); files.push({ f, name, size: text.length }); };
  for (const { name, lines } of leaves) {
    let part = [], size = 0;
    // Long lines go in overlapping pieces: some of the scanner's rules take time with the square of an unbroken run.
    // /root is judged by homesIn, which knows a folder called root inside a project from the home directory. The
    // space keeps the scanner's simpler rule out of it, and what follows is still read.
    for (const raw of lines) for (let i = 0, l = raw.replaceAll('/root/', '/root /'); i === 0 || i < l.length; i += PIECE) {
      const piece = l.length > PIECE + OVERLAP ? l.slice(i, i + PIECE + OVERLAP) : l; if (piece === l) i = l.length;
      part.push(piece); size += Buffer.byteLength(piece) + 1;
      if (size > CHUNK) { put(name, part.join('\n')); part = []; size = 0; }
    }
    if (part.length) put(name, part.join('\n'));
  }
  const byFile = new Map(files.map((x) => [x.f, x.name])); const out = []; let info = null;
  const run = (list) => {
    if (!list.length) return;
    const r = spawnSync(process.execPath, [SCANNER, 'scan', ...list.map((x) => x.f)], { cwd: tmp, encoding: 'utf8', maxBuffer: MAX_OUT });
    if (r.status !== 0 && r.status !== 1) throw new Error(`the scanner stopped (${r.status}): ${r.stderr.trim().slice(0, 300)}`);
    info ??= /no identity file/.test(r.stdout) ? 'rules only (no identity file)' : 'rules and the identity file';
    const cut = /^ {2}… \d+ more$/m.test(r.stdout); // the scanner lists 60 findings; ask again in halves for the rest
    if (cut && list.length > 1) { const h = list.length >> 1; run(list.slice(0, h)); run(list.slice(h)); return; }
    if (cut) { // one file with more than 60: split its text instead
      const lines = fs.readFileSync(path.join(tmp, list[0].f), 'utf8').split('\n');
      if (lines.length > 1) { const at = files.length, h = lines.length >> 1; put(list[0].name, lines.slice(0, h).join('\n')); put(list[0].name, lines.slice(h).join('\n')); for (const x of files.slice(at)) { byFile.set(x.f, x.name); run([x]); } return; }
    }
    let seen = 0;
    for (const l of r.stdout.split('\n')) {
      const m = l.match(/^ {2}(FAIL|warn) (text\/\d+\.txt)(?::\d+)? \[(\w+)\] (.*)$/); if (!m) continue;
      seen++; out.push({ name: byFile.get(m[2]), level: m[1] === 'FAIL' ? 'fail' : 'warn', kind: m[3], note: m[4] });
      if (/not (scanned|read)/.test(m[4])) out.push({ name: byFile.get(m[2]), level: 'fail', kind: 'unread', note: 'the scanner skipped it' });
    }
    if (cut) out.push({ name: list[0].name, level: r.status === 1 ? 'fail' : 'warn', kind: 'more', note: `more findings than the scanner lists (${seen} shown)` });
  };
  // Small batches: when one has too many findings to list, only that one is read again.
  const all = files.slice(); let batch = [], size = 0;
  for (const x of all) { batch.push(x); size += x.size; if (batch.length >= 100 || size > CHUNK) { run(batch); batch = []; size = 0; } }
  run(batch);
  return { findings: out, info };
}

/** Checks one release file; returns { findings, files, info }. */
export function checkRelease(file, { config = {}, unreadOk = [] } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'icesuite-pii-archive-'));
  try {
    // The project's rules, minus `skip`: a path that is fine in the source tree isn't thereby fine in a release.
    fs.writeFileSync(path.join(tmp, '.pii-redaction.json'), JSON.stringify({ ...config, allow: (config.allow || []).flatMap((a) => { const m = String(a).match(/^(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\)([^/\\]+)$/); return m ? [a, m[1]] : [a]; }), skip: [] }));
    const allow = new Set((config.allow || []).map((s) => String(s).toLowerCase()));
    const leaves = [], findings = [], names = new Set(), own = ownAddresses(); let count = 0;
    const flush = { size: 0, info: null };
    const scanNow = () => { const r = scan(leaves.splice(0), tmp); findings.push(...r.findings); flush.info ??= r.info; flush.size = 0; };
    const okay = unreadOk.map((g) => new RegExp('^' + g.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'));
    readRelease(path.basename(file), fs.readFileSync(file), {
      tmp,
      leaf(name, lines) {
        if (!/ \((name|gzip header|bundle header)\)$/.test(name)) count++;
        for (const l of lines) for (const h of homesIn(l, lines)) if (!allow.has(h.full.toLowerCase()) && !allow.has(h.who.toLowerCase())) findings.push({ name, level: 'fail', kind: 'home', note: h.shown });
        leaves.push({ name, lines: withoutNoise(lines, own) }); flush.size += lines.reduce((n, l) => n + l.length, 0);
        if (flush.size > 64 * CHUNK) scanNow();
      },
      unread(name, why) { const ok = okay.some((re) => re.test(name)); findings.push({ name, level: ok ? 'warn' : 'fail', kind: 'unread', note: `can't read it: ${why}${ok ? ' (allowed by --unread-ok)' : ''}` }); },
      owner(name, who) { if (!/^(root|wheel|0)$/.test(who) && !names.has(who)) { names.add(who); findings.push({ name, level: 'warn', kind: 'owner', note: `the archive names the owner ${mask(who)}` }); } },
    });
    leaves.push({ name: path.basename(file) + ' (name)', lines: [path.basename(file), ...names] }); scanNow();
    const homes = new Set(findings.filter((f) => f.kind === 'home').map((f) => f.name));
    const kept = findings.filter((f) => f.kind !== 'paths' || !homes.has(f.name));
    // A file whose own name is a finding is shown by a number, there and in every finding below it.
    const secret = [...new Set(kept.filter((f) => f.level === 'fail' && f.name.endsWith(' (name)')).map((f) => f.name.slice(0, -7)))].sort((a, b) => a.length - b.length);
    const shown = (name) => { for (const [i, s] of secret.entries()) if (name === s || name.startsWith(s + '!') || name.startsWith(s + ' (')) { const up = s.lastIndexOf('!'); return `${up < 0 ? '' : shown(s.slice(0, up)) + '!'}<name hidden, #${i + 1}>${name.slice(s.length)}`; } return name; };
    return { findings: kept.map((f) => ({ ...f, name: shown(f.name) })), files: count, info: flush.info, hidden: secret.includes(path.basename(file)) };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

export const USAGE = "usage: icesuite pii archive <release file…> [--unread-ok 'GLOB']… [--all]";
/** The command. Exit 0: clean. 1: something found, or a file it can't read. 2: usage. */
export function cmdPiiArchive(args, ctx) {
  const files = [], unreadOk = []; let all = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--unread-ok' && args[i + 1]) unreadOk.push(args[++i]);
    else if (args[i] === '--all') all = true;
    else if (args[i].startsWith('-')) { console.error(`pii archive: unknown option ${args[i]}\n${USAGE}`); return 2; }
    else files.push(args[i]);
  }
  if (!files.length) { console.error(USAGE); return 2; }
  for (const f of files) if (!fs.statSync(f, { throwIfNoEntry: false })?.isFile()) { console.error(`pii archive: ${f}: no such file`); return 2; }
  const cfg = path.join(ctx.root, '.pii-redaction.json');
  let config = {}; if (fs.existsSync(cfg)) { try { config = JSON.parse(fs.readFileSync(cfg, 'utf8')); } catch (e) { console.error(`pii archive: ${cfg}: ${e.message}`); return 2; } }
  let bad = 0;
  for (const f of files) {
    const r = checkRelease(f, { config, unreadOk });
    const rows = new Map(); // one line per file, kind and value, with a count
    for (const x of r.findings) { const k = JSON.stringify([x.level, x.name, x.kind, x.note]); rows.set(k, (rows.get(k) || 0) + 1); }
    const list = [...rows].map(([k, n]) => [...JSON.parse(k), n]).sort((a, b) => (a[0] === b[0] ? 0 : a[0] === 'fail' ? -1 : 1));
    const fails = list.filter((x) => x[0] === 'fail'), warns = list.filter((x) => x[0] !== 'fail');
    for (const [level, name, kind, note, n] of [...(all ? fails : fails.slice(0, 60)), ...(all ? warns : warns.slice(0, 10))]) console.log(`  ${level === 'fail' ? 'FAIL' : 'warn'} ${name} [${kind}] ${note}${n > 1 ? ` (${n} times)` : ''}`);
    const hidden = all ? 0 : Math.max(0, fails.length - 60) + Math.max(0, warns.length - 10);
    if (hidden) console.log(`  … ${hidden} more (--all lists them)`);
    console.log(`pii archive ${r.hidden ? '<name hidden>' : path.basename(f)}: ${fails.length ? 'NOT CLEAN' : 'CLEAN'} · ${fails.length} fail · ${warns.length} warn · ${r.files} file(s) read · ${r.info}`);
    if (fails.length) bad++;
  }
  return bad ? 1 : 0;
}

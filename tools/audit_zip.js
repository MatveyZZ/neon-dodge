// NEON DODGE — INDEPENDENT audit of a production ZIP.
// Reads the archive with a parser written directly from the ZIP specification
// (does not reuse the writer from build_release.js), checks the Yandex Games
// loader requirement "exactly one index.html" and prints the full entry list.
// Run: node tools/audit_zip.js [path/to/file.zip]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ZIP = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'dist', 'neon-dodge-1.0.0.zip');

const results = [];
function check(name, ok, details = '') {
  results.push({ name, ok: !!ok, details: String(details) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${details ? `  [${details}]` : ''}`);
}

if (!fs.existsSync(ZIP)) {
  console.error(`ZIP not found: ${ZIP}`);
  process.exit(2);
}

const buf = fs.readFileSync(ZIP);
console.log(`Auditing: ${ZIP}`);
console.log(`Size: ${buf.length} bytes, sha256 ${crypto.createHash('sha256').update(buf).digest('hex')}\n`);

// ---------- CRC32 (independent implementation of the spec table)
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

// ---------- Locate End Of Central Directory
let eocd = -1;
for (let i = buf.length - 22; i >= 0; i--) {
  if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
}
check('End Of Central Directory record found', eocd >= 0);
if (eocd < 0) process.exit(1);

const diskNo = buf.readUInt16LE(eocd + 4);
const cdDisk = buf.readUInt16LE(eocd + 6);
const entriesOnDisk = buf.readUInt16LE(eocd + 8);
const totalEntries = buf.readUInt16LE(eocd + 10);
const cdSize = buf.readUInt32LE(eocd + 12);
const cdOffset = buf.readUInt32LE(eocd + 16);
const commentLen = buf.readUInt16LE(eocd + 20);

check('ZIP is not a multi-disk archive', diskNo === 0 && cdDisk === 0, `disk=${diskNo} cdDisk=${cdDisk}`);
check('EOCD entry count matches CD entry count', entriesOnDisk === totalEntries, `${entriesOnDisk} / ${totalEntries}`);
check('ZIP64 is not used (loader-friendly)', totalEntries !== 0xFFFF && cdSize !== 0xFFFFFFFF && cdOffset !== 0xFFFFFFFF);
check('No ZIP archive comment', commentLen === 0, `commentLen=${commentLen}`);

// ---------- Parse central directory
const central = [];
let p = cdOffset;
for (let i = 0; i < totalEntries; i++) {
  if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`Corrupt central directory at entry ${i} (offset ${p})`);
  const versionMadeBy = buf.readUInt16LE(p + 4);
  const versionNeeded = buf.readUInt16LE(p + 6);
  const flags = buf.readUInt16LE(p + 8);
  const method = buf.readUInt16LE(p + 10);
  const modTime = buf.readUInt16LE(p + 12);
  const modDate = buf.readUInt16LE(p + 14);
  const crc = buf.readUInt32LE(p + 16);
  const csize = buf.readUInt32LE(p + 20);
  const usize = buf.readUInt32LE(p + 24);
  const nameLen = buf.readUInt16LE(p + 28);
  const extraLen = buf.readUInt16LE(p + 30);
  const commentLength = buf.readUInt16LE(p + 32);
  const internalAttrs = buf.readUInt16LE(p + 34);
  const externalAttrs = buf.readUInt32LE(p + 38);
  const localHeaderOffset = buf.readUInt32LE(p + 42);
  const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
  central.push({ index: i, name, method, flags, crc, csize, usize, modTime, modDate, localHeaderOffset, nameLen, extraLen, commentLength, versionMadeBy, versionNeeded, internalAttrs, externalAttrs });
  p += 46 + nameLen + extraLen + commentLength;
}
check('Central directory ends exactly at EOCD', p === cdOffset + cdSize, `parsed=${p} expected=${cdOffset + cdSize}`);
check('All entries have a DOS date (no zero timestamps)', central.every((e) => e.modDate !== 0 && e.modTime !== 0));

// ---------- Full entry list
console.log('\n--- Archive entries (' + central.length + ') ---');
for (const e of central) {
  console.log(`  ${String(e.index + 1).padStart(2)}. ${e.name}  (${e.usize} B, method=${e.method})`);
}
console.log('--- end of entry list ---\n');

// ---------- Structure checks
const names = central.map((e) => e.name);
const isDir = (n) => n.endsWith('/');
const fileEntries = central.filter((e) => !isDir(e.name));

check('No directory entries in the archive', central.every((e) => !isDir(e.name)), `${central.filter((e) => isDir(e.name)).length} dir entries`);
check('No absolute paths or ".." segments', names.every((n) => !n.startsWith('/') && !n.startsWith('\\') && !n.split(/[\\/]/).includes('..')), names.filter((n) => n.startsWith('/') || n.split(/[\\/]/).includes('..')).join(', '));
check('No backslashes in entry names', names.every((n) => !n.includes('\\')));
check('All entry names are ASCII without spaces', names.every((n) => /^[A-Za-z0-9._\-/]+$/.test(n)), names.filter((n) => !/^[A-Za-z0-9._\-/]+$/.test(n)).join(', '));
check('No duplicate entry names (exact)', new Set(names).size === names.length, (() => { const seen = new Map(); const dup = []; for (const n of names) { if (seen.has(n)) dup.push(n); seen.set(n, 1); } return dup.join(', '); })());
const normSeen = new Map(); const normDup = [];
for (const n of names) {
  const key = n.toLowerCase().replace(/\\/g, '/');
  if (normSeen.has(key)) normDup.push(`${n} ~ ${normSeen.get(key)}`);
  normSeen.set(key, n);
}
check('No duplicate entry names (case-insensitive)', normDup.length === 0, normDup.join(', '));
check('No entries under nested folders that wrap the game', names.every((n) => !/^[^/]+\/(index\.html)$/i.test(n)), 'no wrapped index.html');

// ---------- The "exactly one index.html" requirement
const indexEntries = central.filter((e) => path.posix.basename(e.name).toLowerCase() === 'index.html');
check('EXACTLY ONE index.html entry (case-insensitive, any depth)', indexEntries.length === 1, `found ${indexEntries.length}: ${indexEntries.map((e) => e.name).join(', ') || '-'}`);
check('index.html is at the archive root', indexEntries.length === 1 && indexEntries[0].name === 'index.html', indexEntries.length === 1 ? indexEntries[0].name : '-');
check('No file named Index.html / INDEX.HTML etc.', indexEntries.length === 1 && indexEntries[0].name === 'index.html');
check('No other HTML files besides index.html', fileEntries.filter((e) => e.name.toLowerCase().endsWith('.html') && e.name !== 'index.html').length === 0, fileEntries.filter((e) => e.name.toLowerCase().endsWith('.html')).map((e) => e.name).join(', '));

// ---------- Local headers, CRC and content
let localOk = true; const localIssues = [];
for (const e of central) {
  const off = e.localHeaderOffset;
  if (off + 30 > buf.length || buf.readUInt32LE(off) !== 0x04034b50) { localOk = false; localIssues.push(`${e.name}: bad local header`); continue; }
  const lnLen = buf.readUInt16LE(off + 26);
  const leLen = buf.readUInt16LE(off + 28);
  const lName = buf.slice(off + 30, off + 30 + lnLen).toString('utf8');
  if (lName !== e.name) { localOk = false; localIssues.push(`${e.name}: local name mismatch (${lName})`); }
  const dataStart = off + 30 + lnLen + leLen;
  const body = buf.slice(dataStart, dataStart + e.csize);
  if (body.length !== e.csize) { localOk = false; localIssues.push(`${e.name}: truncated body`); continue; }
  const data = e.method === 0 ? body : e.method === 8 ? zlib.inflateRawSync(body) : null;
  if (data === null) { localOk = false; localIssues.push(`${e.name}: unsupported method ${e.method}`); continue; }
  if (data.length !== e.usize) { localOk = false; localIssues.push(`${e.name}: size mismatch ${data.length} != ${e.usize}`); }
  if (crc32(data) !== e.crc) { localOk = false; localIssues.push(`${e.name}: CRC mismatch`); }
  e.data = data;
}
check('All local headers valid, CRC and sizes match', localOk, localIssues.slice(0, 3).join(' | '));

// ---------- Required game files
const required = ['index.html', 'manifest.json', 'icon.svg', 'css/main.css', 'css/screens.css', 'js/main.js'];
for (const r of required) check(`required file present: ${r}`, names.includes(r));
const jsCount = fileEntries.filter((e) => e.name.endsWith('.js')).length;
const cssCount = fileEntries.filter((e) => e.name.endsWith('.css')).length;
check('Game scripts and styles are present', jsCount >= 37 && cssCount === 2, `js=${jsCount} css=${cssCount}`);

// ---------- index.html content sanity (relative asset paths, /sdk.js)
const html = indexEntries.length === 1 ? indexEntries[0].data.toString('utf8') : '';
check('index.html references /sdk.js with a relative path', /<script\s+src=["']\/sdk\.js["']\s*><\/script>/.test(html));
const refs = [...html.matchAll(/(?:href|src)=["']([^"']+)["']/g)].map((m) => m[1]).filter((r) => !/^(https?:)?\/\//.test(r) && r !== '/sdk.js');
const missingRefs = refs.filter((r) => !names.includes(r));
check('All local resources referenced by index.html exist in the archive', missingRefs.length === 0, missingRefs.join(', ') || `${refs.length} refs`);

// ---------- No dev/test artifacts
check('No tools/, promo/, dist/, tests or docs in the archive', names.every((n) => !/^(tools|promo|dist|tests?)\//.test(n) && !n.endsWith('.md') && n !== 'package.json'));

// ---------- Summary
const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;
console.log('\n================ ZIP AUDIT ================');
console.log(`Entries: ${central.length} (files: ${fileEntries.length}, dirs: ${central.length - fileEntries.length})`);
console.log(`index.html entries: ${indexEntries.length} -> ${indexEntries.map((e) => e.name).join(', ') || 'none'}`);
console.log(`Checks: ${results.length}  PASSED: ${passed}  FAILED: ${failed}`);
const out = path.join(__dirname, 'zip-audit.json');
fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), zip: ZIP, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), entries: central.map((e) => ({ name: e.name, size: e.usize, method: e.method })), indexHtmlCount: indexEntries.length, checks: results }, null, 2));
console.log(`Report: ${path.relative(ROOT, out)}`);
process.exit(failed ? 1 : 0);

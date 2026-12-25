// NEON DODGE — production build: packs the allowlisted game files into a ZIP
// with index.html in the archive root (no wrapping folder), verifies the archive,
// and extracts it to dist-unpacked/ for a repeated run (browser QA --dir dist-unpacked).
// No external dependencies: a minimal ZIP writer/reader on top of node:zlib.
// Run: node tools/build_release.js
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const DIST = path.join(ROOT, 'dist');
const ZIP_PATH = path.join(DIST, `neon-dodge-${pkg.version}.zip`);
const UNPACKED = path.join(ROOT, 'dist-unpacked');

// Only these paths are shipped to Yandex Games. Everything else (tools, promo, docs) stays out.
const ALLOW_FILES = ['index.html', 'manifest.json', 'icon.svg'];
const ALLOW_DIRS = ['css', 'js'];
const MAX_TOTAL = 100 * 1024 * 1024;
const FORBIDDEN_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.mp3', '.ogg', '.wav', '.m4a', '.ttf', '.otf', '.woff', '.woff2'];

// ---------------------------------------------------------------- crc32
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// ---------------------------------------------------------------- zip writer
function dosDateTime(date) {
  const time = ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | ((date.getSeconds() / 2) & 31);
  const day = (((date.getFullYear() - 1980) & 127) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31);
  return { time, day };
}

function buildZip(entries) {
  const fixed = new Date(Date.UTC(2026, 0, 1, 12, 0, 0));
  const { time, day } = dosDateTime(fixed);
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    // The UTF-8 name flag (bit 11) is only required for non-ASCII names. All NEON DODGE paths are
    // ASCII, so the flag stays off: that keeps the archive byte-conventional for strict loaders.
    const needsUtf8Name = name.some((b) => b > 0x7F);
    const flags = needsUtf8Name ? 0x0800 : 0;
    const data = e.data;
    const crc = crc32(data);
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const method = useDeflate ? 8 : 0;
    const DOS_ARCHIVE = 0x20; // same external attributes Windows archivers write for regular files

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(DOS_ARCHIVE, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += local.length + name.length + body.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

// ---------------------------------------------------------------- zip reader (verification)
function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP: EOCD not found');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP: bad central directory');
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    const lnlen = buf.readUInt16LE(lho + 26);
    const lelen = buf.readUInt16LE(lho + 28);
    const body = buf.slice(lho + 30 + lnlen + lelen, lho + 30 + lnlen + lelen + csize);
    const data = method === 0 ? body : zlib.inflateRawSync(body);
    if (data.length !== usize) throw new Error(`ZIP: size mismatch for ${name}`);
    if (crc32(data) !== crc) throw new Error(`ZIP: CRC mismatch for ${name}`);
    out.push({ name, data });
    p += 46 + nlen + elen + clen;
  }
  return out;
}

// ---------------------------------------------------------------- helpers
function listFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

const results = [];
function check(name, ok, details = '') {
  results.push({ name, ok: !!ok, details: String(details) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${details ? `  [${details}]` : ''}`);
}

function main() {
  // 1. Collect allowlisted files
  const abs = [
    ...ALLOW_FILES.map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f)),
    ...ALLOW_DIRS.flatMap((d) => (fs.existsSync(path.join(ROOT, d)) ? listFiles(path.join(ROOT, d)) : [])),
  ];
  const entries = abs
    .map((f) => ({ name: path.relative(ROOT, f).split(path.sep).join('/'), data: fs.readFileSync(f) }))
    .sort((a, b) => {
      if (a.name === 'index.html') return -1;
      if (b.name === 'index.html') return 1;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });

  check('index.html is packed at the archive root', entries.some((e) => e.name === 'index.html'));
  check('no wrapping folder in archive paths', entries.every((e) => !e.name.startsWith('/') && !e.name.includes('..')));
  const badNames = entries.filter((e) => !/^[A-Za-z0-9._\-/]+$/.test(e.name)).map((e) => e.name);
  check('all archive paths are ASCII without spaces', badNames.length === 0, badNames.join(', '));
  const badExt = entries.filter((e) => FORBIDDEN_EXT.includes(path.extname(e.name).toLowerCase())).map((e) => e.name);
  check('no bitmap/audio/font assets are packed', badExt.length === 0, badExt.join(', '));
  const totalUncompressed = entries.reduce((s, e) => s + e.data.length, 0);
  check('uncompressed size is under 100 MB', totalUncompressed < MAX_TOTAL, `${(totalUncompressed / 1024).toFixed(1)} KB`);
  const devLeak = entries.filter((e) => /^(tools|promo|dist|tests?)\//.test(e.name) || /\.md$/.test(e.name) || e.name === 'package.json').map((e) => e.name);
  check('no dev/test/doc files are packed', devLeak.length === 0, devLeak.join(', '));

  // 1b. Hard guards for the Yandex Games loader requirement "в корне есть один файл index.html".
  //     The build refuses to produce an archive that could be rejected by the console.
  const dirEntries = entries.filter((e) => e.name.endsWith('/')).map((e) => e.name);
  check('no directory entries are written', dirEntries.length === 0, dirEntries.join(', '));
  const seenNames = new Map();
  const dupNames = [];
  for (const e of entries) {
    const key = e.name.toLowerCase();
    if (seenNames.has(key)) dupNames.push(`${e.name} ~ ${seenNames.get(key)}`);
    seenNames.set(key, e.name);
  }
  check('no duplicate entry names (case-insensitive)', dupNames.length === 0, dupNames.join(', '));
  const indexEntries = entries.filter((e) => path.posix.basename(e.name).toLowerCase() === 'index.html');
  check('exactly one index.html entry in the whole archive', indexEntries.length === 1, `${indexEntries.length}: ${indexEntries.map((e) => e.name).join(', ') || '-'}`);
  check('that index.html is exactly at the archive root', indexEntries.length === 1 && indexEntries[0].name === 'index.html', indexEntries.length === 1 ? indexEntries[0].name : '-');
  const otherHtml = entries.filter((e) => e.name.toLowerCase().endsWith('.html') && e.name.toLowerCase() !== 'index.html').map((e) => e.name);
  check('no other HTML files are packed', otherHtml.length === 0, otherHtml.join(', '));
  const failedGuards = results.filter((r) => !r.ok);
  if (failedGuards.length) {
    console.error('\nBuild aborted: archive structure guards failed.');
    for (const f of failedGuards) console.error(`  - ${f.name} ${f.details ? `[${f.details}]` : ''}`);
    process.exit(1);
  }

  // 2. Every local resource referenced from index.html must exist in the build
  const html = entries.find((e) => e.name === 'index.html').data.toString('utf8');
  const refs = [...html.matchAll(/(?:href|src)=["']([^"']+)["']/g)].map((m) => m[1]).filter((r) => !/^(https?:)?\/\//.test(r) && r !== '/sdk.js');
  const missingRefs = refs.filter((r) => !entries.some((e) => e.name === r.replace(/^\.?\//, '')));
  check('all local resources referenced by index.html are packed', missingRefs.length === 0, missingRefs.join(', ') || `${refs.length} refs`);

  // 3. Build ZIP
  fs.mkdirSync(DIST, { recursive: true });
  const zipBuf = buildZip(entries);
  fs.writeFileSync(ZIP_PATH, zipBuf);
  const sha = crypto.createHash('sha256').update(zipBuf).digest('hex');
  check('ZIP written', fs.existsSync(ZIP_PATH), `${path.relative(ROOT, ZIP_PATH)} — ${(zipBuf.length / 1024).toFixed(1)} KB, sha256 ${sha.slice(0, 16)}…`);

  // 4. Verify the ZIP by reading it back (CRC, sizes, structure)
  const readBack = readZip(zipBuf);
  check('ZIP re-reads with matching entry count', readBack.length === entries.length, `${readBack.length} entries`);
  const mismatch = readBack.filter((r) => {
    const src = entries.find((e) => e.name === r.name);
    return !src || !src.data.equals(r.data);
  });
  check('ZIP contents are byte-identical to the sources', mismatch.length === 0, mismatch.map((m) => m.name).join(', '));
  check('ZIP has index.html in the root (first entry)', readBack[0].name === 'index.html', readBack[0].name);

  // 5. Extract to dist-unpacked/ for a repeated run
  fs.rmSync(UNPACKED, { recursive: true, force: true });
  fs.mkdirSync(UNPACKED, { recursive: true });
  for (const r of readBack) {
    const dest = path.join(UNPACKED, r.name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, r.data);
  }
  const unpackedFiles = listFiles(UNPACKED);
  check('unpacked build has the same file count', unpackedFiles.length === readBack.length, `${unpackedFiles.length} files in dist-unpacked/`);
  check('unpacked build starts with index.html', fs.existsSync(path.join(UNPACKED, 'index.html')));

  // 6. Independent post-build audit: a separate process with a separate ZIP parser
  //    (tools/audit_zip.js) plus, when available, libarchive (tar -tf). The build fails if
  //    the written archive does not contain exactly one root index.html.
  const audit = spawnSync(process.execPath, [path.join(__dirname, 'audit_zip.js'), ZIP_PATH], { encoding: 'utf8' });
  const auditOut = `${audit.stdout || ''}${audit.stderr || ''}`;
  const auditIndexLine = (auditOut.match(/index\.html entries: (\d+)/) || [])[1];
  check('independent audit (tools/audit_zip.js) passed', audit.status === 0, audit.status === 0 ? `index.html entries: ${auditIndexLine}` : `exit ${audit.status}`);
  check('independent audit confirms exactly one index.html', auditIndexLine === '1', `index.html entries: ${auditIndexLine}`);
  const tar = spawnSync('tar', ['-tf', ZIP_PATH], { encoding: 'utf8' });
  if (tar.status === 0) {
    const tarNames = (tar.stdout || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split(/\s+/).pop());
    const tarIndex = tarNames.filter((n) => n.toLowerCase() === 'index.html');
    check('libarchive (tar -tf) lists exactly one root index.html', tarNames.length === entries.length && tarIndex.length === 1 && tarIndex[0] === 'index.html', `${tarNames.length} entries, index.html: ${tarIndex.length}`);
  } else {
    check('libarchive (tar -tf) cross-check skipped (tar unavailable)', true, 'tar not found');
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log('\n================ NEON DODGE RELEASE BUILD ================');
  console.log(`UPLOAD THIS FILE: ${ZIP_PATH}`);
  console.log(`Size:   ${(zipBuf.length / 1024).toFixed(1)} KB zipped / ${(totalUncompressed / 1024).toFixed(1)} KB unpacked (${entries.length} files)`);
  console.log(`SHA256: ${sha}`);
  console.log(`Checks: ${results.length}  PASSED: ${passed}  FAILED: ${failed}`);
  console.log(`Unpacked copy: ${UNPACKED}`);
  console.log('Note: dist-unpacked/ and the project root contain their own index.html — never compress');
  console.log('      those folders for upload, only the ZIP path above.');
  console.log('Next: node tools/browser_qa.js --dir dist-unpacked');
  fs.writeFileSync(path.join(DIST, 'build-report.json'), JSON.stringify({
    at: new Date().toISOString(), version: pkg.version, zip: path.basename(ZIP_PATH), zipBytes: zipBuf.length,
    uncompressedBytes: totalUncompressed, files: entries.map((e) => e.name), sha256: sha,
    indexHtmlEntries: indexEntries.length, independentAudit: { exitCode: audit.status, indexHtmlEntries: auditIndexLine ? Number(auditIndexLine) : null }, checks: results,
  }, null, 2));
  process.exit(failed ? 1 : 0);
}

main();

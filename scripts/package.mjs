// Makes a store upload with manifest.json at the root:
//   npm run package            Chrome Web Store / Edge Add-ons -> release/azure-palette-<version>-chrome.zip
//   npm run package:firefox    Firefox Add-ons (AMO)           -> release/azure-palette-<version>-firefox.zip
// It builds dist/ (or dist-firefox/), then zips it. The Chrome zip's manifest has no "key": the store
// keeps the ID of its item. (See README, "Publishing".) The Firefox ID is the gecko ID in build.mjs.
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

const TARGET = process.argv[2] === 'firefox' ? 'firefox' : 'chrome';
execSync(TARGET === 'firefox' ? 'node build.mjs --firefox' : 'node build.mjs', { stdio: 'inherit' });

const DIST = TARGET === 'firefox' ? 'dist-firefox' : 'dist';
const manifest = JSON.parse(readFileSync(join(DIST, 'manifest.json'), 'utf8'));
delete manifest.key;
if (manifest.description.length > 132) throw new Error(`The description has ${manifest.description.length} characters; the store allows 132.`);

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
})(DIST);

/** A plain ZIP writer (deflate, no zip64): the package is about 3 MB. */
// The same date on every file (1980-01-01, 00:00), so that a build of the same code gives the same zip.
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const parts = [];
const central = [];
let offset = 0;
// The same files, not zipped, in release/<target>/: CI uploads this folder as the build artifact, and
// GitHub zips it, so the artifact download is a store upload with manifest.json at the root.
const STAGE = `release/${TARGET}`;
rmSync(STAGE, { recursive: true, force: true });
for (const p of files) {
  const name = relative(DIST, p).split('\\').join('/');
  const data = name === 'manifest.json' ? Buffer.from(JSON.stringify(manifest, null, 2)) : readFileSync(p);
  mkdirSync(dirname(join(STAGE, name)), { recursive: true });
  writeFileSync(join(STAGE, name), data);
  const packed = deflateRawSync(data, { level: 9 });
  const crc = crc32(data);
  const n = Buffer.from(name);
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
  head.writeUInt16LE(0, 10); head.writeUInt16LE(DOS_DATE, 12); head.writeUInt32LE(crc, 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22);
  head.writeUInt16LE(n.length, 26); head.writeUInt16LE(0, 28);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
  cen.writeUInt16LE(0, 12); cen.writeUInt16LE(DOS_DATE, 14); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(packed.length, 20); cen.writeUInt32LE(data.length, 24);
  cen.writeUInt16LE(n.length, 28); cen.writeUInt32LE(offset, 42);
  parts.push(head, n, packed);
  central.push(cen, n);
  offset += head.length + n.length + packed.length;
}
const cenSize = central.reduce((a, b) => a + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cenSize, 12); end.writeUInt32LE(offset, 16);

mkdirSync('release', { recursive: true });
const out = `release/azure-palette-${manifest.version}-${TARGET}.zip`;
writeFileSync(out, Buffer.concat([...parts, ...central, end]));
console.log(`${out}: ${files.length} files, ${(statSync(out).size / 1e6).toFixed(1)} MB, no "key" in the manifest`);

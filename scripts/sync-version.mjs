// Copies the package.json version to src/manifest.json and src/shared/version.ts.
// npm runs it from the "version" script: `npm version patch` bumps all three, commits, and tags vX.Y.Z.
import { readFileSync, writeFileSync } from 'node:fs';

const v = JSON.parse(readFileSync('package.json', 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Error(`The store needs a version of 1 to 4 numbers: ${v}`);
const edit = (file, re, to) => {
  const s = readFileSync(file, 'utf8');
  if (!re.test(s)) throw new Error(`${file}: no version found`);
  writeFileSync(file, s.replace(re, to));
};
edit('src/manifest.json', /"version": "[^"]+"/, `"version": "${v}"`);
edit('src/shared/version.ts', /VERSION = '[^']+'/, `VERSION = '${v}'`);
console.log(`version ${v}`);

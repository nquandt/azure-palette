// Downloads the pinned model files to a folder and checks their SHA-256 (for the eval in CI).
// Usage: node scripts/fetch-model.mts <folder>
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DEFAULT_MODEL_URL, MODEL_FILES } from '../src/model/files.ts';

const dir = resolve(process.argv[2] ?? 'model');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
for (const f of MODEL_FILES) {
  const out = join(dir, f.path);
  if (existsSync(out) && sha(readFileSync(out)) === f.sha256) continue;
  const res = await fetch(DEFAULT_MODEL_URL + f.path);
  if (!res.ok) throw new Error(`${f.path}: HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (sha(buf) !== f.sha256) throw new Error(`${f.path}: wrong SHA-256`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buf);
  console.log(`${f.path}: ${buf.length} bytes`);
}
console.log(`Model files are in ${dir}`);

// Builds the extension.
//   node build.mjs              Chrome / Edge -> dist/
//   node build.mjs --firefox    Firefox       -> dist-firefox/
//   node build.mjs --all        both
// Flags: --watch, --harness (also builds the dev harness), --harness-only, --harness-out=<dir> (default harness-dist).
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const watch = argv.includes('--watch');
const harnessOnly = argv.includes('--harness-only');
const harness = harnessOnly || argv.includes('--harness');
const HARNESS_OUT = argv.find((a) => a.startsWith('--harness-out='))?.slice(14) || 'harness-dist';
const targets = harnessOnly ? [] : argv.includes('--all') ? ['chrome', 'firefox'] : argv.includes('--firefox') ? ['firefox'] : ['chrome'];

const OUT = { chrome: 'dist', firefox: 'dist-firefox' };
/** Firefox add-on ID. It fixes the redirect URI (https://<hash>.extensions.allizom.org/). */
const GECKO_ID = 'azure-palette@azure-palette.dev';

function manifestFor(target) {
  const m = JSON.parse(readFileSync('src/manifest.json', 'utf8'));
  if (target === 'firefox') {
    delete m.key;
    delete m.minimum_chrome_version;
    delete m.storage; // managed storage comes from policies.json in Firefox
    // The local model runs in the background page itself (Firefox has no offscreen documents).
    m.background = { scripts: ['model.js', 'background.js'] };
    m.permissions = m.permissions.filter((p) => p !== 'offscreen');
    m.browser_specific_settings = {
      gecko: { id: GECKO_ID, strict_min_version: '140.0', data_collection_permissions: { required: ['none'] } },
      // Firefox for Android reads data_collection_permissions from 142. (The palette is for desktop.)
      gecko_android: { strict_min_version: '142.0' },
    };
    // Ctrl+Shift+K opens the Web Console in Firefox.
    m.commands['toggle-palette'].suggested_key = { default: 'Alt+Shift+K', mac: 'Command+Shift+K' };
    m.action.default_title = 'Palette for Azure (Alt+Shift+K)';
  }
  return JSON.stringify(m, null, 2);
}

function copyStatic(target) {
  const out = OUT[target];
  writeFileSync(`${out}/manifest.json`, manifestFor(target));
  if (target === 'chrome') cpSync('src/managed_schema.json', `${out}/managed_schema.json`);
  cpSync('src/options/options.html', `${out}/options.html`);
  cpSync('src/options/options.css', `${out}/options.css`);
  cpSync('src/static/icons', `${out}/icons`, { recursive: true });
  if (target === 'chrome') cpSync('src/model/model.html', `${out}/model.html`);
  copyOrt(`${out}/ort`);
}

/** ONNX Runtime Web: the WASM files that the local model loads (code must be in the package). */
// WASM only: in tests WebGPU was slower for this small model (100-1000 ms, not 5 ms)
// and gave wrong scores on some adapters. The plain runtime is also half the size.
const ORT_DIR = 'node_modules/onnxruntime-web/dist';
const ORT_FILES = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];
function copyOrt(dir) {
  mkdirSync(dir, { recursive: true });
  for (const f of ORT_FILES) cpSync(`${ORT_DIR}/${f}`, `${dir}/${f}`);
}

const common = {
  bundle: true,
  // transformers.js imports the WebGPU build of ONNX Runtime; the local model uses WASM only.
  alias: { 'onnxruntime-web': 'onnxruntime-web/wasm' },
  loader: { '.css': 'text' },
  sourcemap: watch ? 'inline' : false,
  minify: !watch,
  logLevel: 'info',
  legalComments: 'none',
};

const builds = [];
for (const target of targets) {
  const out = OUT[target];
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const t = { ...common, target: target === 'firefox' ? 'firefox140' : 'chrome116', outdir: out };
  builds.push(
    // Firefox runs background.js as a classic event-page script, so it is an IIFE there.
    { ...t, entryPoints: { background: 'src/background/index.ts' }, format: target === 'firefox' ? 'iife' : 'esm', target: target === 'firefox' ? 'firefox140' : 'chrome116', _static: target },
    { ...t, entryPoints: { options: 'src/options/options.ts' }, format: 'esm' },
    // Chrome: a module in the offscreen document. Firefox: a classic background script.
    { ...t, entryPoints: { model: 'src/model/page.ts' }, format: target === 'firefox' ? 'iife' : 'esm' },
    { ...t, entryPoints: { content: 'src/content/index.ts', frame: 'src/content/frame.ts', history: 'src/content/history.ts' }, format: 'iife' },
  );
  copyStatic(target);
}
if (harness) {
  mkdirSync(HARNESS_OUT, { recursive: true });
  cpSync('dev/harness.html', `${HARNESS_OUT}/index.html`);
  copyOrt(`${HARNESS_OUT}/ort`);
  builds.push({ ...common, target: 'chrome116', minify: false, entryPoints: { harness: 'dev/harness.ts' }, format: 'esm', outdir: HARNESS_OUT });
}

const clean = ({ _static, ...b }) => b;
if (watch) {
  for (const b of builds) {
    const plugins = b._static ? [{ name: 'static', setup: (p) => p.onEnd(() => copyStatic(b._static)) }] : [];
    await (await esbuild.context({ ...clean(b), plugins })).watch();
  }
} else {
  await Promise.all(builds.map((b) => esbuild.build(clean(b))));
  for (const target of targets) removeCdnDefault(`${OUT[target]}/model.js`);
}

/**
 * transformers.js sets a jsdelivr URL as the default WASM path when it loads. runner.ts sets the
 * packaged ort/ folder before it uses it, so the URL is never fetched. Store reviews scan for remote
 * code URLs, so the build removes it, and fails if a jsdelivr URL is still in the file.
 */
function removeCdnDefault(file) {
  const src = readFileSync(file, 'utf8');
  const out = src.replaceAll('https://cdn.jsdelivr.net/npm/@huggingface/transformers@', 'ort/unused-default@');
  if (out.includes('cdn.jsdelivr.net')) throw new Error(`${file}: a cdn.jsdelivr.net URL is still in the bundle`);
  writeFileSync(file, out);
}

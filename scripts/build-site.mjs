// Builds the docs site: site/ -> site-dist/ (GitHub Pages).
//   node scripts/build-site.mjs          build
//   node scripts/build-site.mjs --serve  build, then serve on http://localhost:5179
// The live demo on the site is the dev harness (dev/harness.ts) with mock data. The build replaces
// the local model runner with dev/runner-stub.ts, so the page does not download the model code.
import * as esbuild from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = 'site-dist';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync('site', OUT, { recursive: true });

// Store images: screenshots and icon.
mkdirSync(`${OUT}/img`, { recursive: true });
for (const f of readdirSync('store')) if (f.endsWith('.png')) cpSync(`store/${f}`, `${OUT}/img/${f}`);
cpSync('src/static/icons', `${OUT}/img/icons`, { recursive: true });

const stubRunner = {
  name: 'stub-runner',
  setup(b) {
    b.onResolve({ filter: /model[\\/]runner\.ts$/ }, () => ({ path: resolve('dev/runner-stub.ts') }));
  },
};

await esbuild.build({
  entryPoints: { palette: 'dev/harness.ts' },
  outdir: `${OUT}/demo`,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  loader: { '.css': 'text' },
  plugins: [stubRunner],
  logLevel: 'info',
});

if (!existsSync(`${OUT}/media/demo.mp4`)) console.warn('site: no media/demo.mp4 yet (npm run demo:record)');

if (process.argv.includes('--serve')) {
  const { spawn } = await import('node:child_process');
  spawn(process.execPath, ['scripts/serve.mjs', OUT, '5179'], { stdio: 'inherit' });
}

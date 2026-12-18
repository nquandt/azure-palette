// Records the product demo from the docs site's stage page (site/demo/stage.html, mock data).
//   node scripts/record-demo.mjs               all scenes -> site/media/clips/<scene>.mp4, demo.mp4, demo.gif
//   node scripts/record-demo.mjs search act    only these scenes (the joined demo is made again from all clips)
//   node scripts/record-demo.mjs --shots       one screenshot at the end of each scene -> .demo-shots/ (fast check)
//   node scripts/record-demo.mjs --headed      show the browser
// Needs Google Chrome (Playwright channel "chrome") and ffmpeg on the PATH.
// Each scene is recorded with the Chrome DevTools screencast (sharp text), and ffmpeg makes the MP4 and the GIF.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';

const argv = process.argv.slice(2);
const shots = argv.includes('--shots');
const headed = argv.includes('--headed');
const only = argv.filter((a) => !a.startsWith('--'));
const W = 760; // CSS px: the palette is at most 720 px wide, so it fills the frame.
const DPR = 2; // Recorded at 2x, so the text stays sharp when the page shows the clip large.
// The headless screencast sends frames at CSS size, so the window is W*DPR wide and the stage has CSS zoom DPR.
const H = 640;
const MEDIA = 'site/media';
const CLIPS = `${MEDIA}/clips`;
const TMP = '.demo-frames';
const SHOTS = '.demo-shots';

/**
 * The scenes, in the order of the joined demo. `gif: true` puts the scene in demo.gif (keep the GIF short).
 * Each scene starts with the palette closed.
 */
const SCENES = [
  {
    name: 'search', gif: true, caption: 'Press Ctrl+K and find any resource',
    run: async (s) => {
      await s.open();
      await s.type('orders api prod');
      await s.wait(1400);
      await s.clear();
      await s.caption('Initials work too');
      await s.type('fdp');
      await s.wait(1600);
    },
  },
  {
    name: 'filters', gif: false, caption: 'Filter by type, environment, group or tag',
    run: async (s) => {
      await s.open();
      await s.type('t:keyvault e:prod');
      await s.wait(1800);
      await s.clear();
      await s.type('tag:owner=payments !t:storage');
      await s.wait(1800);
    },
  },
  {
    name: 'actions', gif: true, caption: 'Press Tab for the actions of a resource',
    run: async (s) => {
      await s.open();
      await s.type('orders api prod');
      await s.wait(600);
      await s.press('Tab');
      await s.wait(900);
      await s.press('ArrowDown');
      await s.wait(350);
      await s.press('ArrowDown');
      await s.wait(1400);
    },
  },
  {
    name: 'query', gif: true, caption: 'Query Resource Graph in plain words',
    run: async (s) => {
      await s.open();
      await s.type('count vms by location in westeurope');
      await s.wait(1000);
      await s.press('Enter');
      await s.wait(2600);
    },
  },
  {
    name: 'act', gif: true, caption: 'Restart, start or stop, after you confirm',
    run: async (s) => {
      await s.open();
      await s.type('restart orders api prod');
      await s.wait(1000);
      await s.press('Enter');
      await s.wait(1800);
      await s.press('Enter');
      await s.wait(6000);
    },
  },
  {
    name: 'facts', gif: false, caption: 'See metrics, URLs and free subnet IPs',
    run: async (s) => {
      await s.open();
      await s.type('requests per minute in the last hour for orders api prod', 45);
      await s.wait(2800);
    },
  },
  {
    name: 'logs', gif: false, caption: 'Find the errors, and their trend',
    run: async (s) => {
      await s.open();
      await s.type('errors payments api prod 12h');
      await s.wait(900);
      await s.press('Enter');
      await s.wait(3000);
    },
  },
  {
    name: 'entra', gif: false, caption: 'Search Entra ID: users, groups and apps',
    run: async (s) => {
      await s.open();
      await s.type('user: jane');
      await s.wait(1400);
      await s.clear();
      await s.caption('Paste a client ID to find the app');
      await s.paste('6f2c9a1e-4b7d-4c3e-9a8f-1d2e3f4a5b6c');
      await s.wait(1200);
      await s.press('Tab');
      await s.wait(2200);
    },
  },
  {
    name: 'pim', gif: false, caption: 'Your PIM roles, one word away',
    run: async (s) => {
      await s.open();
      await s.type('pim');
      await s.wait(1200);
      await s.press('Enter');
      await s.wait(2600);
    },
  },
];

// --- Build and serve the site ---------------------------------------------------------------

execFileSync(process.execPath, ['scripts/build-site.mjs'], { stdio: 'inherit' });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
  try {
    const body = readFileSync(join('site-dist', path));
    res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/demo/stage.html`;

const browser = await chromium.launch({ channel: 'chrome', headless: !headed });
const context = await browser.newContext({ viewport: { width: W * DPR, height: H * DPR }, deviceScaleFactor: 1, colorScheme: 'dark' });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
const page = await context.newPage();
page.on('pageerror', (e) => console.error('page error:', e.message));

const wait = (ms) => page.waitForTimeout(ms);
const stage = {
  wait,
  caption: (text) => page.evaluate((t) => window.stage.caption(t), text),
  keys: (...k) => page.evaluate((k) => window.stage.keys(...k), k),
  async open() {
    await wait(500);
    await stage.keys('Ctrl', 'K');
    await page.keyboard.press('Control+k');
    await wait(700);
  },
  async type(text, delay = 70) {
    await page.keyboard.type(text, { delay });
  },
  async press(key) {
    const label = { ArrowDown: '↓', ArrowUp: '↑', Enter: 'Enter', Tab: 'Tab', Escape: 'Esc' }[key] ?? key;
    await stage.keys(label);
    await page.keyboard.press(key);
  },
  async clear() {
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await wait(250);
  },
  async paste(text) {
    await stage.keys('Ctrl', 'V');
    await page.keyboard.insertText(text);
  },
};

/** Starts the screencast. The returned function stops it and returns the frames with their times. */
async function startScreencast() {
  const cdp = await context.newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', (f) => {
    frames.push({ data: f.data, t: f.metadata.timestamp });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'png', maxWidth: W * DPR, maxHeight: H * DPR, everyNthFrame: 1 });
  return async () => {
    await cdp.send('Page.stopScreencast');
    await cdp.detach();
    return { frames, end: Date.now() / 1000 };
  };
}

/** Writes the frames as an MP4 at 30 fps. Each frame lasts until the next one. */
function encode({ frames, end }, out) {
  rmSync(TMP, { recursive: true, force: true });
  mkdirSync(TMP, { recursive: true });
  const lines = [];
  frames.forEach((f, i) => {
    const file = `f${String(i).padStart(5, '0')}.png`;
    writeFileSync(join(TMP, file), Buffer.from(f.data, 'base64'));
    const next = frames[i + 1]?.t ?? end;
    lines.push(`file '${file}'`, `duration ${Math.max(next - f.t, 0.001).toFixed(4)}`);
  });
  lines.push(`file 'f${String(frames.length - 1).padStart(5, '0')}.png'`);
  writeFileSync(join(TMP, 'list.txt'), lines.join('\n'));
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', join(TMP, 'list.txt'), '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '20', '-preset', 'slow', '-movflags', '+faststart', '-an', out]);
  // The poster: the last frame, for the page before the video plays.
  ffmpeg(['-sseof', '-0.1', '-i', out, '-frames:v', '1', '-q:v', '3', out.replace(/\.mp4$/, '.jpg')]);
}

function ffmpeg(args) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
}

// --- Run --------------------------------------------------------------------------------------

mkdirSync(shots ? SHOTS : CLIPS, { recursive: true });
const run = SCENES.filter((s) => !only.length || only.includes(s.name));
for (const scene of run) {
  await page.goto(url);
  await page.addStyleTag({ content: `html { zoom: ${DPR}; }` });
  await page.waitForFunction(() => window.palette && window.stage);
  await page.evaluate(() => window.palette.preload());
  await wait(300);
  console.log(`scene: ${scene.name}`);
  const stop = shots ? null : await startScreencast();
  await stage.caption(scene.caption);
  await scene.run(stage);
  if (shots) {
    await page.screenshot({ path: `${SHOTS}/${scene.name}.png` });
  } else {
    await wait(400);
    encode(await stop(), `${CLIPS}/${scene.name}.mp4`);
  }
}
await browser.close();
server.close();
rmSync(TMP, { recursive: true, force: true });

if (!shots) {
  const all = SCENES.filter((s) => existsSync(`${CLIPS}/${s.name}.mp4`));
  const join2 = (list, file) => writeFileSync(file, list.map((s) => `file '${s.name}.mp4'`).join('\n'));
  join2(all, `${CLIPS}/all.txt`);
  join2(all.filter((s) => s.gif), `${CLIPS}/gif.txt`);
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', `${CLIPS}/all.txt`, '-c', 'copy', '-movflags', '+faststart', `${MEDIA}/demo.mp4`]);
  // The GIF: 960 px wide, 12 fps, one palette for the whole GIF.
  const vf = 'fps=12,scale=760:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle';
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', `${CLIPS}/gif.txt`, '-vf', vf, `${MEDIA}/demo.gif`]);
  rmSync(`${CLIPS}/all.txt`);
  rmSync(`${CLIPS}/gif.txt`);
  console.log(`demo: ${MEDIA}/demo.mp4, ${MEDIA}/demo.gif, ${all.length} clips in ${CLIPS}/`);
} else {
  console.log(`shots: ${SHOTS}/`);
}

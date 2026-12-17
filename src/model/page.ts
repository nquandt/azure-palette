/**
 * The model page. Chrome loads it in an offscreen document (model.html); Firefox
 * loads it as a background script, next to background.js.
 * It answers { type: 'model/classify', text } with a VerbScore.
 */
import { classify, runnerInfo } from './runner.ts';

const opts = { wasmBase: chrome.runtime.getURL('ort/') };
/** Chrome: the background closes the offscreen document after this idle time. */
const IDLE_MS = 10 * 60_000;
let idle: ReturnType<typeof setTimeout> | undefined;
const isOffscreen = location.pathname.endsWith('/model.html');

function touch(): void {
  if (!isOffscreen) return;
  clearTimeout(idle);
  idle = setTimeout(() => chrome.runtime.sendMessage({ type: 'model/idle' }).catch(() => {}), IDLE_MS);
}

export async function modelClassify(text: string) {
  touch();
  return { ...(await classify(opts, text)), ...runnerInfo() };
}

(globalThis as unknown as { apModel?: { classify: typeof modelClassify } }).apModel = { classify: modelClassify };

if (isOffscreen) {
  chrome.runtime.onMessage.addListener((msg: { type?: string; text?: string }, _sender, send) => {
    if (msg?.type !== 'model/classify') return false;
    modelClassify(String(msg.text ?? '')).then(
      (r) => send({ ok: true, value: r }),
      (e) => send({ ok: false, error: (e as Error).message }),
    );
    return true;
  });
  touch();
}

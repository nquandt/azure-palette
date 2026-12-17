/**
 * The background side of the 'local' model.
 * Chrome: the model runs in an offscreen document (a service worker cannot load
 * ONNX Runtime). Firefox: model.js runs in the background page itself and sets
 * globalThis.apModel.
 */
import type { VerbScore } from '../palette/semantic.ts';

type ModelAnswer = VerbScore & { ms: number; device: string; loadMs: number };
type PageModel = { classify(text: string): Promise<ModelAnswer> };

const OFFSCREEN = 'model.html';
/** Chrome only. Firefox has no offscreen documents (there the model runs in the background page). */
const offscreen = (): typeof chrome.offscreen | undefined => (chrome as unknown as Record<string, typeof chrome.offscreen | undefined>)['offscreen'];
let creating: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  const off = offscreen()!;
  const url = chrome.runtime.getURL(OFFSCREEN);
  const ctx = await chrome.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType], documentUrls: [url] });
  if (ctx?.length) return;
  creating ??= off
    .createDocument({ url: OFFSCREEN, reasons: ['WORKERS' as chrome.offscreen.Reason], justification: 'Runs the small local text model of the palette.' })
    .finally(() => (creating = null));
  await creating;
}

export async function localClassify(text: string): Promise<ModelAnswer> {
  const page = (globalThis as unknown as { apModel?: PageModel }).apModel;
  if (page) return page.classify(text);
  if (!offscreen()) throw new Error('This browser cannot run the local model.');
  await ensureOffscreen();
  const r = (await chrome.runtime.sendMessage({ type: 'model/classify', text })) as { ok: boolean; value?: ModelAnswer; error?: string } | undefined;
  if (!r?.ok) throw new Error(r?.error ?? 'The model page did not answer.');
  return r.value!;
}

/** Closes the offscreen document (after it was idle), to free its memory. */
export async function closeModel(): Promise<void> {
  await offscreen()?.closeDocument().catch(() => {});
}

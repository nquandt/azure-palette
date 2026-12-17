/**
 * Runs the 'local' model with transformers.js (ONNX Runtime Web).
 * It needs a page (not a service worker): the Chrome offscreen document, the
 * Firefox background page, or the dev harness.
 */
import { env, pipeline } from '@huggingface/transformers';
import { type EmbedFn, VerbClassifier, type VerbScore } from '../palette/semantic.ts';
import { MODEL_ID, cachedModelFile } from './files.ts';

export interface RunnerOptions {
  /** Folder URL with the ONNX Runtime files (ort-wasm-*.mjs and .wasm). */
  wasmBase: string;
  /** Returns a model file. Default: the verified files in the extension cache. */
  getFile?: (url: string) => Promise<Response | undefined>;
}

let classifier: VerbClassifier | null = null;
let loading: Promise<VerbClassifier> | null = null;
let info = { device: '' as string, loadMs: 0 };

function configure(o: RunnerOptions): void {
  const getFile = o.getFile ?? cachedModelFile;
  // Model files come only from getFile. Nothing is fetched from the network:
  // the remote host does not exist, and a file that getFile does not have fails.
  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.remoteHost = 'https://model.azure-palette.invalid/';
  env.useBrowserCache = false;
  env.useCustomCache = true;
  env.customCache = {
    match: async (req: string | Request) => getFile(typeof req === 'string' ? req : req.url),
    put: async () => {},
  };
  const wasm = env.backends.onnx.wasm!;
  wasm.wasmPaths = o.wasmBase;
  // Extension pages are not cross-origin isolated, so ONNX Runtime has no threads.
  wasm.numThreads = 1;
  wasm.proxy = false;
}

async function load(o: RunnerOptions): Promise<VerbClassifier> {
  configure(o);
  const t0 = performance.now();
  // WASM only (see build.mjs): for this model it is faster than WebGPU.
  const device = 'wasm';
  const ext = await pipeline('feature-extraction', MODEL_ID, { dtype: 'q8', device });
  const embed: EmbedFn = async (texts) => {
    const out = await ext(texts, { pooling: 'mean', normalize: true });
    const d = out.dims[1] as number;
    const data = out.data as Float32Array;
    return texts.map((_, i) => data.slice(i * d, (i + 1) * d));
  };
  const c = new VerbClassifier(embed);
  await c.init();
  info = { device, loadMs: Math.round(performance.now() - t0) };
  return c;
}

/** Loads the model once. A failed load can be tried again. */
export function getClassifier(o: RunnerOptions): Promise<VerbClassifier> {
  if (classifier) return Promise.resolve(classifier);
  if (!loading) {
    loading = load(o).then(
      (c) => (classifier = c),
      (e) => {
        loading = null;
        throw e;
      },
    );
  }
  return loading;
}

export async function classify(o: RunnerOptions, text: string): Promise<VerbScore & { ms: number }> {
  const c = await getClassifier(o);
  const t0 = performance.now();
  const r = await c.classify(text);
  return { ...r, ms: Math.round((performance.now() - t0) * 10) / 10 };
}

export function runnerInfo(): { device: string; loadMs: number } {
  return info;
}

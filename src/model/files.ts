/**
 * The files of the 'local' model, and their download.
 *
 * The extension contains the SHA-256 of each file. A download that does not match
 * is not kept, so a mirror (the aiModelUrl policy) must have identical files.
 * The files go to the Cache API of the extension origin; the model page, the
 * background and the settings page all see the same cache.
 */
export const MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
/** Hugging Face commit of the files below. A commit URL never changes. */
export const MODEL_REVISION = '751bff37182d3f1213fa05d7196b954e230abad9';
export const DEFAULT_MODEL_URL = `https://huggingface.co/${MODEL_ID}/resolve/${MODEL_REVISION}/`;

export const MODEL_FILES: ReadonlyArray<{ path: string; sha256: string; size: number }> = [
  { path: 'config.json', sha256: '7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7', size: 650 },
  { path: 'tokenizer.json', sha256: 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0', size: 711661 },
  { path: 'tokenizer_config.json', sha256: '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3', size: 366 },
  { path: 'onnx/model_quantized.onnx', sha256: 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1', size: 22972370 },
];
export const MODEL_BYTES = MODEL_FILES.reduce((n, f) => n + f.size, 0);

const CACHE = 'azure-palette-model-v1';
/** Cache keys. They are not fetched: the cache only needs a URL as the key. */
const key = (path: string) => `https://model.azure-palette.invalid/${path}`;

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function openCache(): Promise<Cache | undefined> {
  try {
    return await caches.open(CACHE);
  } catch {
    return undefined;
  }
}

/** True if all files are in the cache. */
export async function modelReady(): Promise<boolean> {
  const c = await openCache();
  if (!c) return false;
  for (const f of MODEL_FILES) if (!(await c.match(key(f.path)))) return false;
  return true;
}

/** Returns a cached file for a path that ends with one of the model paths, else undefined. */
export async function cachedModelFile(url: string): Promise<Response | undefined> {
  const f = MODEL_FILES.find((m) => url.endsWith(`/${m.path}`) || url === m.path);
  if (!f) return undefined;
  return (await (await openCache())?.match(key(f.path))) ?? undefined;
}

export async function deleteModel(): Promise<void> {
  await caches.delete(CACHE).catch(() => false);
}

/**
 * Downloads, checks and stores the files. onProgress gets the bytes done and the total.
 * Throws if a file is missing or its hash is wrong; then nothing new is kept.
 */
export async function downloadModel(baseUrl: string, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<void> {
  const base = (baseUrl || DEFAULT_MODEL_URL).replace(/\/?$/, '/');
  const got: Array<{ path: string; body: ArrayBuffer }> = [];
  let done = 0;
  for (const f of MODEL_FILES) {
    const res = await fetch(base + f.path, { signal, credentials: 'omit', cache: 'no-store' });
    if (!res.ok) throw new Error(`${f.path}: HTTP ${res.status}`);
    const reader = res.body?.getReader();
    let body: ArrayBuffer;
    if (reader) {
      const parts: Uint8Array[] = [];
      let n = 0;
      for (;;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        parts.push(value);
        n += value.length;
        onProgress?.(done + n, MODEL_BYTES);
      }
      const all = new Uint8Array(n);
      let o = 0;
      for (const p of parts) {
        all.set(p, o);
        o += p.length;
      }
      body = all.buffer;
    } else body = await res.arrayBuffer();
    const sum = hex(await crypto.subtle.digest('SHA-256', body));
    if (sum !== f.sha256) throw new Error(`${f.path}: the SHA-256 is not correct. The file was not kept.`);
    done += f.size;
    onProgress?.(done, MODEL_BYTES);
    got.push({ path: f.path, body });
  }
  const c = await openCache();
  if (!c) throw new Error('The browser cache is not available.');
  for (const g of got) {
    const type = g.path.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    await c.put(key(g.path), new Response(g.body, { headers: { 'content-type': type, 'content-length': String(g.body.byteLength) } }));
  }
}

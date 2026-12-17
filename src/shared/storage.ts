import type { IndexMeta, RecentEntry, ResourceTuple, SyncStatus } from './types.ts';

/** chrome.storage.local keys. */
export const K = {
  auth: 'auth',
  meta: 'index:meta',
  sync: 'sync:status',
  recents: 'recents',
  caps: 'caps',
  chunk: (gen: string, n: number) => `index:${gen}:${n}`,
} as const;

export const CHUNK_SIZE = 5000;
export const MAX_RECENTS = 200;

export async function getMeta(): Promise<IndexMeta | undefined> {
  return (await chrome.storage.local.get(K.meta))[K.meta] as IndexMeta | undefined;
}

export async function getSyncStatus(): Promise<SyncStatus | undefined> {
  return (await chrome.storage.local.get(K.sync))[K.sync] as SyncStatus | undefined;
}

/** Reads every chunk of the index. Returns an empty list if there is no index. */
export async function loadIndex(): Promise<{ meta?: IndexMeta; rows: ResourceTuple[] }> {
  const meta = await getMeta();
  if (!meta) return { rows: [] };
  const keys = Array.from({ length: meta.chunks }, (_, i) => K.chunk(meta.gen, i));
  const got = await chrome.storage.local.get(keys);
  const rows: ResourceTuple[] = [];
  for (const k of keys) {
    const chunk = got[k] as ResourceTuple[] | undefined;
    if (chunk) for (const r of chunk) rows.push(r);
  }
  return { meta, rows };
}

/** Writes a new generation of the index, then removes the old one. */
export async function writeIndex(
  rows: ResourceTuple[],
  info: Omit<IndexMeta, 'gen' | 'chunks' | 'count'>,
): Promise<IndexMeta> {
  const old = await getMeta();
  const gen = Date.now().toString(36);
  const chunks = Math.max(1, Math.ceil(rows.length / CHUNK_SIZE));
  const data: Record<string, unknown> = {};
  for (let i = 0; i < chunks; i++) data[K.chunk(gen, i)] = rows.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
  await chrome.storage.local.set(data);
  const meta: IndexMeta = { ...info, gen, chunks, count: rows.length };
  // The meta write is the switch-over: readers use the new generation from here on.
  await chrome.storage.local.set({ [K.meta]: meta });
  if (old) await removeGeneration(old);
  return meta;
}

export async function clearIndex(): Promise<void> {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith('index:'));
  if (keys.length) await chrome.storage.local.remove(keys);
}

async function removeGeneration(meta: IndexMeta): Promise<void> {
  const keys = Array.from({ length: meta.chunks }, (_, i) => K.chunk(meta.gen, i));
  await chrome.storage.local.remove(keys);
}

export async function getRecents(): Promise<RecentEntry[]> {
  return ((await chrome.storage.local.get(K.recents))[K.recents] as RecentEntry[] | undefined) ?? [];
}

export async function touchRecent(id: string): Promise<void> {
  const key = id.toLowerCase();
  const list = await getRecents();
  const i = list.findIndex((r) => r.id === key);
  const entry: RecentEntry = i >= 0 ? { ...list[i]!, t: Date.now(), n: list[i]!.n + 1 } : { id: key, t: Date.now(), n: 1 };
  if (i >= 0) list.splice(i, 1);
  list.unshift(entry);
  await chrome.storage.local.set({ [K.recents]: list.slice(0, MAX_RECENTS) });
}

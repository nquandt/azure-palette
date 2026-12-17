/**
 * Which card opens while the user types: one shared choice over the rows of
 * all providers. Pure, so the card routing can be tested (test/cards.test.ts).
 */
import type { SurfaceContext, SurfaceEntry, SurfaceProvider } from './types.ts';

/** The default bar of a provider. */
export const PREVIEW_AT = 0.85;
/** The live card must be this much above the best row of any other provider. */
export const PREVIEW_MARGIN = 0.15;

export interface Candidate {
  provider: SurfaceProvider;
  entry: SurfaceEntry;
  score: number;
}

export function scoreOf(e: SurfaceEntry): number {
  return e.score ?? (e.first ? 0.9 : 0.4);
}

/** All rows of all providers, with scores. A provider that fails gives no rows. */
export function candidates(q: string, ctx: SurfaceContext, providers: readonly SurfaceProvider[]): Candidate[] {
  const out: Candidate[] = [];
  if (/^\s*[>?]/.test(q)) return out;
  for (const provider of providers) {
    let rows: SurfaceEntry[];
    try {
      rows = provider.entries(q, ctx);
    } catch (e) {
      console.warn(`[azure-palette] ${provider.id}:`, e);
      continue;
    }
    for (const entry of rows) out.push({ provider, entry, score: scoreOf(entry) });
  }
  return out;
}

/**
 * The user's setting: how sure the palette must be. 'high' uses the owner's bar.
 * 'medium' and 'low' lower the bar and the margin. A bar above 1 (never) stays never.
 */
export type CardLevel = 'high' | 'medium' | 'low';
const LEVEL: Record<CardLevel, { lower: number; margin: number }> = {
  high: { lower: 0, margin: PREVIEW_MARGIN },
  medium: { lower: 0.15, margin: 0.1 },
  low: { lower: 0.3, margin: 0.05 },
};

/** The card for the text, or null when no provider is sure enough. */
export function pickPreview(cands: readonly Candidate[], level: CardLevel = 'high'): Candidate | null {
  const { lower, margin } = LEVEL[level];
  let best: Candidate | null = null;
  for (const c of cands) if (!best || c.score > best.score) best = c;
  if (!best) return null;
  const bar = best.provider.previewAt ?? PREVIEW_AT;
  if (bar > 1 || best.score < bar - lower) return null;
  for (const c of cands) {
    if (c.provider !== best.provider && c.score > best.score - margin) return null;
  }
  return best;
}

/** The id of the card that the text opens, or null (just search). For tests. */
export function routeText(q: string, ctx: SurfaceContext, providers: readonly SurfaceProvider[], level: CardLevel = 'high'): string | null {
  return pickPreview(candidates(q, ctx, providers), level)?.provider.id ?? null;
}

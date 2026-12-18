// The docs site demo replaces src/model/runner.ts with this file (scripts/build-site.mjs),
// so the page does not download Transformers.js and ONNX Runtime. The demo has no local model.
import type { VerbScore } from '../src/palette/semantic.ts';

export async function classify(_o: unknown, _text: string): Promise<VerbScore & { ms: number }> {
  throw new Error('The demo has no local model.');
}

export function runnerInfo(): { device: string; loadMs: number } {
  return { device: 'none', loadMs: 0 };
}

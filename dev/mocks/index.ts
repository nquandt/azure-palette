import type { ArgResult, ArmMethod, ArmResult } from '../../src/shared/types.ts';
import { ArmError, armErrorInfo } from '../../src/shared/armError.ts';
import { actMock } from './act.ts';
import { askMock } from './ask.ts';
import { entraMock } from './entra.ts';
import { factsMock } from './facts.ts';
import { formMock } from './form.ts';
import { logsMock } from './logs.ts';
import { queryMock } from './query.ts';
import type { MockCtx } from './types.ts';

const MOCKS = [entraMock, factsMock, actMock, formMock, queryMock, askMock, logsMock];
const wait = () => new Promise((r) => setTimeout(r, 250));

export async function mockArm(ctx: MockCtx, method: ArmMethod, path: string, apiVersion: string, body?: unknown): Promise<ArmResult> {
  ctx.log(`ARM ${method} ${path}?api-version=${apiVersion}${body !== undefined ? ` ${JSON.stringify(body)}` : ''}`);
  await wait();
  for (const m of MOCKS) {
    const r = await m.arm?.(ctx, method, path, apiVersion, body);
    // A mock answer with status >= 400 fails as the background does: an ArmError with the details.
    if (r && r.status >= 400) {
      throw new ArmError(armErrorInfo(r.status, r.body, { method, path, apiVersion, requestId: 'mock-req-0001', correlationId: 'mock-corr-0001' }));
    }
    if (r) return r;
  }
  throw new ArmError(armErrorInfo(404, { error: { code: 'ResourceNotFound', message: `No mock for ${method} ${path}` } }, { method, path, apiVersion }));
}

export async function mockArg(ctx: MockCtx, query: string, subscriptions?: string[], top?: number): Promise<ArgResult> {
  ctx.log(`ARG ${query}`);
  await wait();
  for (const m of MOCKS) {
    const r = await m.arg?.(ctx, query, subscriptions, top);
    if (r) return r;
  }
  return { rows: [], total: 0 };
}

export async function mockAsk(ctx: MockCtx, request: unknown): Promise<unknown> {
  ctx.log(`ASK ${JSON.stringify(request).slice(0, 300)}`);
  await wait();
  for (const m of MOCKS) {
    const r = await m.ask?.(ctx, request);
    if (r !== undefined) return r;
  }
  throw new Error('No mock for Ask');
}

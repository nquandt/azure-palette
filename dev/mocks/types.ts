import type { ArgResult, ArmMethod, ArmResult, ResourceTuple } from '../../src/shared/types.ts';

export interface MockCtx {
  /** The harness index rows. */
  rows: ResourceTuple[];
  subs: Record<string, string>;
  /** Writes a line in the harness log on the page. */
  log(s: string): void;
}

/** Each surface gives one. Return undefined when the call is not yours: the next mock gets it. */
export interface Mock {
  arm?(ctx: MockCtx, method: ArmMethod, path: string, apiVersion: string, body?: unknown): ArmResult | Promise<ArmResult> | undefined;
  arg?(ctx: MockCtx, query: string, subscriptions?: string[], top?: number): ArgResult | Promise<ArgResult> | undefined;
  ask?(ctx: MockCtx, request: unknown): unknown | Promise<unknown> | undefined;
}

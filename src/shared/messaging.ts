import type { ArmErrorInfo } from './armError.ts';
import type { BgMessage, BgResponse } from './types.ts';

export class BgError extends Error {
  code?: string;
  /** Details of a failed ARM call, if the background sent them. */
  info?: ArmErrorInfo;
  constructor(message: string, code?: string, info?: ArmErrorInfo) {
    super(message);
    this.code = code;
    this.info = info;
  }
}

/** Sends a message to the background service worker. Throws if the call fails. */
export async function bg<T = unknown>(msg: BgMessage): Promise<T> {
  const res = (await chrome.runtime.sendMessage(msg)) as BgResponse<T> | undefined;
  if (!res) throw new BgError('No response from the extension.');
  if (!res.ok) throw new BgError(res.error ?? 'Unknown error', res.code, res.info);
  return res.data as T;
}

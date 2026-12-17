/**
 * Details of a failed ARM call. The background makes them from the answer and
 * sends them with the error; the Act card shows them and puts them in the
 * error report. No token, no body of the request.
 */
export interface ArmErrorInfo {
  /** HTTP status, 0 if the call did not reach Azure. */
  status: number;
  /** The ARM error code, for example "AuthorizationFailed" or "Conflict". */
  code?: string;
  message: string;
  target?: string;
  /** Inner errors (error.details), one level deep is enough for a person. */
  details?: Array<{ code?: string; message?: string; target?: string }>;
  method?: string;
  /** The path without the host. Has resource names: the report says so. */
  path?: string;
  apiVersion?: string;
  /** x-ms-request-id and x-ms-correlation-request-id: Azure support needs them. */
  requestId?: string;
  correlationId?: string;
  /** ISO time of the failure. */
  at: string;
}

export class ArmError extends Error {
  info: ArmErrorInfo;
  constructor(info: ArmErrorInfo) {
    super(`ARM ${info.status}${info.code ? ` ${info.code}` : ''}: ${info.message}`);
    this.info = info;
  }
}

type RawError = { code?: string; message?: string; target?: string; details?: RawError[] };

/** The info from the JSON error body of ARM ({ error: { code, message, details } }). */
export function armErrorInfo(status: number, body: unknown, extra: Partial<ArmErrorInfo> = {}): ArmErrorInfo {
  const e = ((body as { error?: RawError } | null)?.error ?? (body as RawError | null)) ?? {};
  return {
    status,
    code: e.code,
    message: e.message ?? (typeof body === 'string' && body ? body.slice(0, 500) : `HTTP ${status}`),
    target: e.target,
    details: e.details?.slice(0, 10).map((d) => ({ code: d.code, message: d.message, target: d.target })),
    at: new Date().toISOString(),
    ...extra,
  };
}

/** The info of any error: an ArmError, an error with info from the background, or a plain error. */
export function errorInfo(e: unknown, extra: Partial<ArmErrorInfo> = {}): ArmErrorInfo {
  const info = (e as { info?: ArmErrorInfo } | null)?.info;
  if (info) return { ...extra, ...info };
  const message = (e as Error | null)?.message ?? String(e);
  const m = /^ARM (\d{3})(?: (\w+))?: (.*)$/s.exec(message);
  return { status: m ? Number(m[1]) : 0, code: m?.[2], message: m ? m[3]! : message, at: new Date().toISOString(), ...extra };
}

/** What the user can do, from the status and the code. Short, one or two sentences. */
export function errorHint(i: ArmErrorInfo): string {
  const code = (i.code ?? '').toLowerCase();
  if (i.status === 0) return 'The call did not reach Azure. Check the network and your sign-in, then try again.';
  if (i.status === 401 || code.includes('token')) return 'Your sign-in is not valid now. Sign in again from the extension settings.';
  if (i.status === 403 || code.includes('authorization') || code.includes('forbidden')) return 'Your account does not have the permission for this operation on this resource, or a deny assignment or policy blocks it.';
  if (code.includes('scopelocked') || code.includes('lock')) return 'A resource lock blocks the change. Remove the lock or ask its owner.';
  if (code.includes('policy')) return 'An Azure Policy blocks the change. The details name the policy.';
  if (i.status === 404) return 'Azure did not find the resource. It can be deleted or moved; refresh the index.';
  if (i.status === 409 || code.includes('conflict') || code.includes('inprogress')) return 'The resource is busy or in a state that does not allow this now. Wait for the other operation, then try again.';
  if (i.status === 429) return 'Azure limits the number of requests now. Wait a minute, then try again.';
  if (i.status === 400 && code.includes('apiversion')) return 'Azure does not accept the api-version for this resource type. Please report this to the palette project.';
  if (i.status === 400) return 'Azure did not accept the request. The details below say why.';
  if (i.status >= 500) return 'Azure had an internal error. Try again later; give the request ID to Azure support if it repeats.';
  return 'The details below say why.';
}

/** The text of a report to paste in an issue or a support case. Resource names are in the path: the user decides what to share. */
export function errorReport(i: ArmErrorInfo, what: string, version: string): string {
  const lines = [
    `Palette for Azure ${version}: ${what} failed`,
    `Time: ${i.at}`,
    `Status: ${i.status}${i.code ? ` ${i.code}` : ''}`,
    `Message: ${i.message}`,
  ];
  if (i.target) lines.push(`Target: ${i.target}`);
  for (const d of i.details ?? []) lines.push(`Detail: ${[d.code, d.message, d.target].filter(Boolean).join(' · ')}`);
  if (i.method || i.path) lines.push(`Request: ${i.method ?? ''} ${i.path ?? ''}${i.apiVersion ? `?api-version=${i.apiVersion}` : ''}`.trim());
  if (i.requestId) lines.push(`x-ms-request-id: ${i.requestId}`);
  if (i.correlationId) lines.push(`x-ms-correlation-request-id: ${i.correlationId}`);
  lines.push('', 'The request path has your subscription ID and resource names. Remove them before you post this in public.');
  return lines.join('\n');
}

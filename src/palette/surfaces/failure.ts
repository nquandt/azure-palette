/**
 * The failure view of a card: what failed, why (the ARM message and a hint),
 * the inner details, and the IDs that Azure support asks for. The card adds
 * the buttons ("Copy error report", "Open the resource").
 */
import { errorHint, errorReport, type ArmErrorInfo } from '../../shared/armError.ts';
import { VERSION } from '../../shared/version.ts';
import { h } from '../dom.ts';
import type { SurfaceContext } from './types.ts';

export function failureView(title: string, i: ArmErrorInfo): HTMLElement {
  const facts: Array<[string, string]> = [];
  facts.push(['Status', `${i.status || 'no answer'}${i.code ? ` · ${i.code}` : ''}`]);
  if (i.target) facts.push(['Target', i.target]);
  if (i.requestId) facts.push(['Request ID', i.requestId]);
  if (i.correlationId) facts.push(['Correlation ID', i.correlationId]);
  return h(
    'div',
    { class: 'ap-fail', role: 'alert' },
    h('div', { class: 'ap-bad ap-fail-title' }, `✕ ${title}`),
    h('div', null, i.message),
    h('div', { class: 'ap-muted' }, errorHint(i)),
    i.details?.length
      ? h('ul', { class: 'ap-fail-details' }, ...i.details.map((d) => h('li', null, [d.code, d.message].filter(Boolean).join(': '), d.target ? h('span', { class: 'ap-muted' }, ` (${d.target})`) : null)))
      : null,
    h('div', { class: 'ap-fail-facts' }, ...facts.flatMap(([k, v]) => [h('span', { class: 'ap-label' }, k), h('span', { class: 'ap-mono' }, v)])),
  );
}

/** The "Copy error report" button. */
export function reportButton(c: SurfaceContext, i: ArmErrorInfo, what: string): HTMLElement {
  const b = h('button', { class: 'ap-btn', type: 'button' }, 'Copy error report');
  b.addEventListener('click', () => c.env.copy(errorReport(i, what, VERSION), 'Error report'));
  return b;
}

export const failureCss = `
.ap-fail { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border-left: 3px solid var(--ap-bad, #d13438); background: var(--ap-hover); border-radius: 4px; font-size: 13px; line-height: 1.45; }
.ap-fail-title { font-weight: 600; }
.ap-fail-details { margin: 0; padding-left: 18px; font-size: 12px; }
.ap-fail-facts { display: grid; grid-template-columns: max-content 1fr; gap: 2px 10px; font-size: 12px; }
.ap-fail-facts .ap-mono { overflow-wrap: anywhere; }
`;

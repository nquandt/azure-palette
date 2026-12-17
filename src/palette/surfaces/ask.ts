/**
 * Ask: answers a question with the team's own model (see the design "Ask a question").
 *
 * Privacy: Ask is off until an endpoint is set. Nothing goes out while the user
 * types; only when the user runs the Ask row. The model gets the question, a short
 * list of matched resources (id, name, type) and the results of the read-only calls
 * that the palette makes for it. It never gets a token. Ask makes no writes.
 */
import { iamUrl, resourceUrl } from '../../shared/portal.ts';
import { h } from '../dom.ts';
import type { SearchItem } from '../search.ts';
import {
  type AskAction,
  type AskAnswer,
  type AskResource,
  type Inline,
  SYSTEM_PROMPT,
  TOOLS,
  compactResult,
  looksLikeQuestion,
  paragraphs,
  parseAnswer,
  parseInline,
  planTool,
  resourceWords,
} from './ask/logic.ts';
import type { Surface, SurfaceContext, SurfaceProvider } from './types.ts';

/** Rounds of tool calls before the model must answer. */
const MAX_ROUNDS = 4;
/** Tool calls the palette runs in one round. */
const MAX_CALLS = 6;

/** One message in OpenAI chat format. */
interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
}

/** What the palette sends to src/background/ask.ts (the background adds the model and the auth). */
export interface AskRequest {
  messages: ChatMessage[];
  tools?: typeof TOOLS;
  tool_choice?: 'auto' | 'none';
}

function host(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}

export const askProvider: SurfaceProvider = {
  id: 'ask',
  section: 'Ask',
  // Never a live card: Ask sends the text to a model only when the user presses Enter.
  previewAt: 2,
  entries(q, ctx) {
    if (!ctx.settings.askEndpoint?.trim() || !looksLikeQuestion(q)) return [];
    const question = q.trim();
    return [
      {
        title: `Ask your team's model: ${question}`,
        subtitle: `Sends the question to ${host(ctx.settings.askEndpoint)} when you press Enter`,
        badge: '?',
        first: question.endsWith('?'),
        open: () => askSurface(question),
      },
    ];
  },
};

/** Up to 8 resources that the question names ("orders prod" → rg-orders-prod, …). Resource groups first. */
export function matchResources(question: string, ctx: SurfaceContext): SearchItem[] {
  // Keep only words that are part of a name in the index ("sam" and "deploy" are not).
  const words = resourceWords(question).filter((w) => ctx.search(`'${w}`, 1).length > 0);
  for (let n = words.length; n > 0; n--) {
    const hits = ctx.search(words.slice(0, n).join(' '), 8);
    if (hits.length) {
      const container = (x: SearchItem) => (/^microsoft\.resources\//.test(x.type) ? 0 : 1);
      return hits.slice().sort((a, b) => container(a) - container(b));
    }
  }
  return [];
}

interface Step {
  text: string;
  state: 'run' | 'ok' | 'fail';
}

function askSurface(question: string): Surface {
  let started = false;
  let disposed = false;
  let phase: 'working' | 'done' | 'error' = 'working';
  let error = '';
  let answer: AskAnswer | undefined;
  const steps: Step[] = [];
  const chips: string[] = [];
  let armCalls = 0;

  async function runTool(name: string, args: string, ctx: SurfaceContext): Promise<string> {
    let plan;
    try {
      plan = planTool(name, args, ctx.subscriptions);
    } catch (e) {
      return JSON.stringify({ error: (e as Error).message });
    }
    const step: Step = { text: `${plan.step}…`, state: 'run' };
    steps.push(step);
    ctx.refresh();
    try {
      armCalls++;
      const body =
        plan.kind === 'arm'
          ? (await ctx.data.armRequest('GET', plan.url, '')).body
          : (await ctx.data.argQuery(plan.query, Object.keys(ctx.subscriptions), 50)).rows;
      step.state = 'ok';
      chips.push(plan.label);
      return compactResult(body);
    } catch (e) {
      step.state = 'fail';
      step.text = `${plan.step}: ${(e as Error).message}`;
      return JSON.stringify({ error: (e as Error).message.slice(0, 300) });
    }
  }

  async function run(ctx: SurfaceContext): Promise<void> {
    const resources: AskResource[] = matchResources(question, ctx).map((x) => ({ id: x.id, name: x.name, type: x.type }));
    const messages: ChatMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: JSON.stringify({ question, resources }) },
    ];
    const asking: Step = { text: `Asking your team's model (${resources.length} matched resources)…`, state: 'run' };
    steps.push(asking);
    ctx.refresh();
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const last = round === MAX_ROUNDS;
      const req: AskRequest = { messages, tools: TOOLS, tool_choice: last ? 'none' : 'auto' };
      const msg = ((await ctx.data.askChat(req)) ?? {}) as ChatMessage;
      if (disposed) return;
      const calls = (msg.tool_calls ?? []).filter((c) => c?.type === 'function' && c.function);
      if (!calls.length || last) {
        asking.state = 'ok';
        answer = parseAnswer(msg.content, (id) => ctx.env.findById(id)?.id);
        if (!answer.answer && !answer.steps.length) throw new Error('The model gave no answer.');
        phase = 'done';
        ctx.refresh();
        return;
      }
      messages.push({ role: 'assistant', content: msg.content ?? null, tool_calls: calls });
      for (const [i, c] of calls.entries()) {
        const content = i < MAX_CALLS ? await runTool(c.function.name, c.function.arguments, ctx) : JSON.stringify({ error: 'Too many calls in one round.' });
        if (disposed) return;
        messages.push({ role: 'tool', tool_call_id: c.id, content });
      }
      if (round === MAX_ROUNDS - 1) messages.push({ role: 'user', content: 'Answer now with the JSON.' });
      ctx.refresh();
    }
  }

  function start(ctx: SurfaceContext): void {
    started = true;
    run(ctx).catch((e: Error) => {
      if (disposed) return;
      for (const s of steps) if (s.state === 'run') s.state = 'fail';
      phase = 'error';
      error = e.message;
      ctx.refresh();
    });
  }

  function runAction(a: AskAction, ctx: SurfaceContext): void {
    if (a.type === 'copy') {
      ctx.env.copy(a.text, 'Text');
      return;
    }
    if (a.page === 'iam') return ctx.env.open(iamUrl(ctx.env.origin, ctx.env.tenantId, a.id), { alt: false });
    const blade = a.page === 'activity' ? 'activitylog' : a.page;
    ctx.env.open(resourceUrl(ctx.env.origin, ctx.env.tenantId, a.id, blade), { alt: false });
  }

  function render(ctx: SurfaceContext): HTMLElement {
    if (!started) start(ctx);
    const body = h('div', { class: 'ap-ask' }, h('div', { class: 'ap-ask-q' }, question));

    if (phase !== 'done' || steps.some((s) => s.state === 'fail')) {
      body.append(
        h(
          'ul',
          { class: 'ap-ask-steps' },
          ...steps.map((s) => h('li', { class: `ap-ask-step is-${s.state}` }, h('span', { class: 'ap-ask-dot', 'aria-hidden': 'true' }), s.text)),
        ),
      );
    }
    if (phase === 'error') {
      body.append(
        h('div', { class: 'ap-card' }, h('div', { class: 'ap-bad' }, `Ask failed: ${error}`)),
        h('div', { class: 'ap-buttons' }, button('Open settings', true, () => ctx.data.openOptions())),
      );
    }
    if (phase === 'done' && answer) {
      const a = answer;
      if (a.answer) body.append(h('div', { class: 'ap-ask-answer' }, ...paragraphs(a.answer).map((p) => h('p', null, ...inline(parseInline(p))))));
      if (a.steps.length) {
        body.append(h('div', null, h('div', { class: 'ap-label' }, 'To fix'), h('ol', { class: 'ap-ask-fix' }, ...a.steps.map((s) => h('li', null, ...inline(parseInline(s)))))));
      }
      if (chips.length) {
        body.append(h('div', null, h('div', { class: 'ap-label' }, 'Based on'), h('div', { class: 'ap-ask-chips' }, ...chips.map((c) => h('span', { class: 'ap-chip' }, c)))));
      }
      // The model writes the copy text, and tool results can steer the model. So the card
      // shows the exact text, and the button always says that it copies.
      for (const x of a.actions) {
        if (x.type === 'copy') body.append(h('div', null, h('div', { class: 'ap-label' }, `${copyLabel(x.label)} copies this text`), h('pre', { class: 'ap-ask-copy' }, x.text)));
      }
      if (a.actions.length) body.append(h('div', { class: 'ap-buttons' }, ...a.actions.map((x, i) => button(x.type === 'copy' ? copyLabel(x.label) : x.label, i === 0, () => runAction(x, ctx)))));
    }
    if (phase !== 'working') {
      const n = `${armCalls} ARM call${armCalls === 1 ? '' : 's'}`;
      body.append(h('div', { class: 'ap-note' }, `Answered by your organization's model · ${n} with your token · nothing sent to Palette for Azure`));
    }
    return body;
  }

  return {
    label: 'Ask',
    kind: 'Question',
    placeholder: 'Esc to go back',
    hints: [
      ['enter', 'first button'],
      ['esc', 'back'],
    ],
    render,
    onKey(e, ctx) {
      if (e.key !== 'Enter' || phase !== 'done' || !answer?.actions.length) return false;
      runAction(answer.actions[0]!, ctx);
      return true;
    },
    dispose() {
      disposed = true;
    },
  };
}

function button(label: string, primary: boolean, onClick: () => void): HTMLElement {
  const b = h('button', { class: primary ? 'ap-btn ap-btn-primary' : 'ap-btn', type: 'button' }, label);
  b.addEventListener('click', onClick);
  return b;
}

/** Inline pieces as nodes. Text stays text (h() makes text nodes), so no HTML from the model runs. */
export function inline(parts: Inline[]): Node[] {
  return parts.map((p) => (p.code ? h('code', { class: 'ap-ask-code' }, p.text) : p.bold ? h('b', null, p.text) : document.createTextNode(p.text)));
}

export const askCss = `
.ap-ask { display: flex; flex-direction: column; gap: 12px; }
.ap-ask-copy { margin: 4px 0 0; padding: 8px 10px; max-height: 120px; overflow: auto; white-space: pre-wrap; word-break: break-all; font: 12px/1.45 ui-monospace, Consolas, monospace; background: var(--ap-code-bg, rgba(127,127,127,.12)); border-radius: 6px; color: var(--ap-fg); }
.ap-ask-q { font-size: 15px; font-weight: 600; color: var(--ap-fg); }
.ap-ask-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--ap-muted); }
.ap-ask-step { display: flex; align-items: center; gap: 8px; }
.ap-ask-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; border: 2px solid var(--ap-accent); box-sizing: border-box; }
.ap-ask-step.is-run .ap-ask-dot { border-right-color: transparent; animation: ap-ask-spin 0.9s linear infinite; width: 12px; height: 12px; }
.ap-ask-step.is-ok .ap-ask-dot { background: #13a10e; border-color: #13a10e; }
.ap-ask-step.is-fail { color: #e74856; }
.ap-ask-step.is-fail .ap-ask-dot { background: #e74856; border-color: #e74856; }
@keyframes ap-ask-spin { to { transform: rotate(360deg); } }
.ap-ask-answer { font-size: 13px; line-height: 1.5; color: var(--ap-fg); }
.ap-ask-answer p { margin: 0 0 8px; }
.ap-ask-answer p:last-child { margin-bottom: 0; }
.ap-ask-fix { margin: 0; padding-left: 20px; font-size: 13px; line-height: 1.5; color: var(--ap-fg); }
.ap-ask-fix li { margin-bottom: 4px; }
.ap-ask-code { font-family: ui-monospace, Consolas, monospace; font-size: 12px; background: var(--ap-hover); border-radius: 3px; padding: 1px 4px; }
.ap-ask-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.ap-ask-chips .ap-chip { color: var(--ap-fg); }
`;

/** The button label of a copy action: it always starts with "Copy". */
export function copyLabel(label: string): string {
  return /^copy\b/i.test(label) ? label : `Copy: ${label}`;
}

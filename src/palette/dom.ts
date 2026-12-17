export type Child = Node | string | null | undefined | false;

/**
 * Makes an element. Strings become text nodes, so no value is ever parsed as HTML
 * (no innerHTML anywhere: page content and resource names stay text).
 */
export function h(tag: string, attrs: Record<string, string> | null, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** An SVG element (for charts). Attributes are set with setAttribute, never parsed. */
export function svg(tag: string, attrs: Record<string, string | number> | null, ...children: Array<SVGElement | null | undefined | false>): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of children) if (c) el.append(c);
  return el;
}

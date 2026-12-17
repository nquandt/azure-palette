/**
 * Surfaces: a view inside the palette that is not a list of rows (an action
 * card, a form, a query table, a log view, an answer). See the design canvas
 * "From fuzzy search to intent".
 *
 * A provider reads the query and offers rows. When the user runs a row, the
 * palette opens the surface in place of the list. Esc (or Backspace in an empty
 * input) goes back to the list.
 *
 * Live cards ("autocomplete for actions"): each row has a score. When one row
 * is at or above its provider's bar (previewAt) and clearly above the rows of
 * the other providers, the palette opens its surface as a preview under the
 * input after a short pause in the typing. Enter opens the card, the down arrow
 * goes to the list, Esc hides the card. Not sure: no card, only the list.
 * A preview is a normal surface: it may read (GET) but never write.
 *
 * Rules for every surface:
 * - Build DOM with h() and svg() from ../dom.ts. Never use innerHTML.
 * - A call that changes Azure (POST, PUT, PATCH, DELETE) runs only after the
 *   user confirms it on the surface (a button or Enter on a confirm step).
 * - provider.entries() runs on each key: it must be fast and must not use the network.
 * - surface.render() and open() may run for a preview: reads only, no writes.
 * - test/fixtures/cards.json has phrases and the card each one must open. Add
 *   phrases for a new card; CI fails if a card takes the phrases of another one.
 */
import type { Settings, Capabilities } from '../../shared/types.ts';
import type { Env } from '../commands.ts';
import type { PaletteData } from '../palette.ts';
import type { SearchItem } from '../search.ts';

export interface SurfaceContext {
  data: PaletteData;
  env: Env;
  settings: Settings;
  caps?: Capabilities;
  /** All indexed resources. */
  items: readonly SearchItem[];
  /** Fuzzy search on the index (palette syntax, e.g. "orders prod t:ca"), best first. */
  search(q: string, limit?: number): SearchItem[];
  /** Subscription names by ID. */
  subscriptions: Record<string, string>;
  /** Draws the open surface again (call it after async data arrives). */
  refresh(): void;
  toast(msg: string): void;
  /** Goes back to the list. */
  back(): void;
  /** Puts the keyboard focus back in the palette input. */
  focusInput(): void;
  /** Sets the text of the palette input (no input event). */
  setInput(text: string): void;
  close(): void;
}

export interface Surface {
  /** Short text in the chip left of the input (for example the resource name). */
  label: string;
  /** The kind line at the top, for example "Action · Restart". */
  kind: string;
  /** Builds the body. The palette calls it again after ctx.refresh(). */
  render(ctx: SurfaceContext): HTMLElement;
  /** Keys in the palette input. Return true if the surface handled the key. Esc goes back unless this returns true. */
  onKey?(e: KeyboardEvent, ctx: SurfaceContext): boolean;
  /** The input text changed while the surface is open. */
  onInput?(text: string, ctx: SurfaceContext): void;
  /** Underlines for the input text: the words that the surface understood. Runs on each key: fast, no network. */
  marks?(text: string): InputMark[];
  /** The text in the input when the surface opens. Default: an empty input. */
  input?: string;
  /** Input placeholder. */
  placeholder?: string;
  /** Footer hints: [key, label]. */
  hints?: Array<[string, string]>;
  /** The palette calls this when the surface closes. */
  dispose?(): void;
}

/** An underline under some characters of the palette input. */
export interface InputMark {
  start: number;
  end: number;
  /** A CSS color. */
  color: string;
  /** Dashed: a guess (for example a word read as part of a name). */
  dashed?: boolean;
}

export interface SurfaceEntry {
  title: string;
  subtitle?: string;
  /** 1–2 characters. */
  badge?: string;
  /** The resource the row is about (Tab shows its actions). */
  target?: SearchItem;
  /** true: the row goes above the resources (the provider is sure). Default: below. */
  first?: boolean;
  /** How sure the provider is that the text asks for this card, 0–1. Default: 0.9 if first, else 0.4. */
  score?: number;
  open(): Surface;
}

export interface SurfaceProvider {
  id: string;
  /** The section title of its rows. */
  section: string;
  /** The bar: the lowest score for a live card. Default PREVIEW_AT (0.85). Above 1: never a live card. */
  previewAt?: number;
  /** Rows for the query, or []. Runs on each key: fast, no network. */
  entries(q: string, ctx: SurfaceContext): SurfaceEntry[];
}

/** CSS for a surface: each module exports one string. The palette adds all of them to its shadow root. */
export type SurfaceCss = string;

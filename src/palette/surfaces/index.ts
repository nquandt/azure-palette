import { actCss, actProvider } from './act.ts';
import { factsCss, factsProvider } from './facts.ts';
import { failureCss } from './failure.ts';
import { formCss, formProvider } from './form.ts';
import { logsCss } from './logs.ts';
import { queryCss, queryProvider } from './query.ts';
import type { SurfaceProvider } from './types.ts';

/** The order is the order of the sections in the list. */
export const PROVIDERS: SurfaceProvider[] = [actProvider, factsProvider, formProvider, queryProvider];

export const SURFACE_CSS = [actCss, factsCss, failureCss, formCss, queryCss, logsCss].join('\n');

// The Christmas theme (br-jfcl; owner, 17 Dec 2026: "from Dec 1 to Jan 10, same as all other apps we run").
//
// Presentation only. When it is on, the page gets one stylesheet (festive.css beside this file) and
// `data-theme="christmas"` on <html>; every rule in that sheet hangs off that attribute and draws decoration only
// (pseudo-elements, colour, shadows): no gameplay, sim, input, hit area, control layout or control copy changes.
//
// When it is on:
//   ?theme=christmas  on; ?theme=none off; ?theme=auto by the date. The choice is kept for the tab (sessionStorage),
//                     so a phone keeps it from Join to Controller and the host keeps it across its screens.
//   by the date       on from 1 December to 10 January inclusive, by the device's local calendar, every year; off
//                     from 11 January with no redeploy.
//   automation        a browser driven by automation (navigator.webdriver) stays plain unless a query or the tab asks
//                     for the theme, so journeys, captures and fixtures look the same in December.
//
// Pages load this through a guarded dynamic import (`christmas()` below, called from each page's entry with a catch),
// so a missing or failing theme never stops a page.

export type ThemeChoice = 'christmas' | 'none' | 'auto';

/** sessionStorage's two calls; a test passes a Map-backed one. */
export interface TabStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY = 'jj.theme';
const CHOICES: readonly string[] = ['christmas', 'none', 'auto'];
const isChoice = (v: string | null | undefined): v is ThemeChoice => !!v && CHOICES.includes(v);

/** The tab's storage, or null where the browser refuses it (private modes, sandboxed frames). */
function tabStore(): TabStore | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** True from 1 December 00:00 to 10 January 23:59:59 by the local calendar of `now`. */
export function inChristmasWindow(now: Date): boolean {
  const month = now.getMonth();
  return month === 11 || (month === 0 && now.getDate() <= 10);
}

/** This tab's choice: the query's when it names one (and the tab remembers it), else the one the tab remembers. */
export function themeChoice(search = globalThis.location?.search ?? '', store: TabStore | null = tabStore()): ThemeChoice | null {
  const asked = new URLSearchParams(search).get('theme');
  if (isChoice(asked)) {
    try {
      store?.setItem(KEY, asked);
    } catch {
      /* storage full or refused: the choice holds for this page only */
    }
    return asked;
  }
  let kept: string | null = null;
  try {
    kept = store?.getItem(KEY) ?? null;
  } catch {
    kept = null;
  }
  return isChoice(kept) ? kept : null;
}

export interface ChristmasOptions {
  now?: Date;
  search?: string;
  store?: TabStore | null;
  /** Whether automation drives this browser; defaults to navigator.webdriver. */
  automated?: boolean;
}

/** Whether the Christmas theme shows on this page. */
export function christmasOn(o: ChristmasOptions = {}): boolean {
  const choice = themeChoice(o.search, o.store === undefined ? tabStore() : o.store);
  if (choice === 'christmas') return true;
  if (choice === 'none') return false;
  const automated = o.automated ?? Boolean(globalThis.navigator?.webdriver);
  if (automated && choice !== 'auto') return false;
  return inChristmasWindow(o.now ?? new Date());
}

export interface ApplyOptions extends ChristmasOptions {
  doc?: Document;
  /** Loads the stylesheet; a test passes a stub. */
  styles?: () => Promise<unknown>;
}

/** Puts the theme on this document when it is on (stylesheet first, then the attribute). Resolves to whether it did. */
export async function christmas(o: ApplyOptions = {}): Promise<boolean> {
  const doc = o.doc ?? globalThis.document;
  if (!doc || !christmasOn(o)) return false;
  await (o.styles ?? (() => import('./festive.css')))();
  doc.documentElement.dataset.theme = 'christmas';
  return true;
}

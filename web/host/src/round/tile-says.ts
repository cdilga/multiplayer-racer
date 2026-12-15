// br-654o.1.2.3 (owner 2026-12-14: "good UX"; seen in real rooms: four hit calls over one pack, a call cut in half at a
// tile's edge, a place call over a takedown, the first-drive card over the player's own hit): what a TV tile says, where,
// and who gives way. A tile has a few fixed places, each with one job, and nothing is ever drawn over anything else.
// `TILE_SAYS` is the order, loudest first: the per-tile HUD (hud.ts `settle`) walks it top to bottom, keeps each kind's
// box if it is clear of every louder one already kept, and otherwise does what `loses` says. Every call a tile makes goes
// through it: the sim's item, takedown, landing and start callouts (launch-callout.ts hands the grid its callouts as
// data instead of drawing billboards), the race calls, the fork and missed-gate guide, the first-drive card.
//
// The order is what a player needs in the moment. What just happened to my car cannot be asked again and lasts three
// seconds at most, so it never waits. Where to go is needed to act but stays up for seconds and says the same thing in
// its small form, so it shrinks. A place or a lap is also on the pill for the whole race, so its call can wait and, once
// it is old news, go. Coaching is for a quiet moment: it steps down to its caption the instant anything else speaks.

export type SaysKind = 'state' | 'me' | 'way' | 'banner' | 'gap' | 'coach' | 'others';

export interface SaysRow {
  kind: SaysKind;
  /** Where on the tile it lives. */
  place: string;
  /** What it carries. */
  says: string;
  /** What it does when a louder kind's box is in its way. */
  loses: string;
}

/** Loudest first. */
export const TILE_SAYS: readonly SaysRow[] = [
  { kind: 'state', place: 'the middle of the tile', says: 'Wrecked (who by, back in N s), Finished (place and time)', loses: 'never: it is the tile for as long as it lasts' },
  { kind: 'me', place: 'over my own car, the largest words on the tile', says: 'what I just did and what just happened to me: a hit landed, hit by, shielded, takedown, an item used, a landing, the start', loses: 'never hidden: it moves above (or below) the Wrecked or Finished words' },
  { kind: 'way', place: 'the top of the tile: the fork distance between name and place, a way sign at each edge, the missed-gate arrow in the middle', says: 'where to go: the fork ahead, the way back to a missed gate', loses: 'shrinks to its small form (arrow and title); a part still covered is not drawn until it is clear' },
  { kind: 'banner', place: 'under the name row', says: 'my race: final lap, into the lead, a place won or lost', loses: 'waits for its place; dropped once it is 3.5 s old (the pill shows place and lap all race)' },
  { kind: 'gap', place: 'under the place pill', says: 'the gap to the next car', loses: 'not drawn while covered' },
  { kind: 'coach', place: 'a card under the name row in a quiet moment, else a caption at the foot', says: 'the first-drive card', loses: 'becomes the caption at the foot whenever anything louder is up; not drawn if that is covered too' },
  { kind: 'others', place: 'over their cars, small', says: "what other cars in my view did or took", loses: 'stacked clear of every other box and kept inside the tile; not drawn while there is no clear spot' },
];

export type Rect = [left: number, top: number, right: number, bottom: number];

export const overlaps = (a: Rect, b: Rect, pad = 0) => a[0] < b[2] + pad && b[0] < a[2] + pad && a[1] < b[3] + pad && b[1] < a[3] + pad;

export interface Tag {
  id: string;
  /** The point the tag belongs to (a little above its car), tile px. */
  ax: number;
  ay: number;
  /** The tag's drawn size, px. */
  w: number;
  h: number;
  /** How far its car is from the tile's camera, m: the nearest car's tag takes its spot first. */
  d: number;
}

/** Places the small calls over other cars (`others`): each centred above its point, moved up a row at a time (then below
 *  the car) until it is clear of every `blocked` box and every tag already placed, and always whole inside the tile. A tag
 *  keeps the row it had (`was`) while that is still clear, so nothing hops as the cars move. One with no clear spot is
 *  left out (null) rather than drawn over something. Any number of tags. */
export function placeTags(tile: { w: number; h: number; inset: number }, blocked: readonly Rect[], tags: readonly Tag[], was: ReadonlyMap<string, number> = new Map(), gap = 4): Map<string, { x: number; y: number; row: number } | null> {
  const out = new Map<string, { x: number; y: number; row: number } | null>();
  const kept: Rect[] = [];
  const rows = [0, 1, 2, 3, 4, 5, 6, -1, -2, -3];
  for (const t of [...tags].sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1))) {
    const at = (row: number): Rect | null => {
      if (t.w > tile.w - 2 * tile.inset || t.h > tile.h - 2 * tile.inset) return null;
      const x = Math.max(tile.inset, Math.min(tile.w - tile.inset - t.w, t.ax - t.w / 2));
      // Rows count up from just above the point; below the point they start under the car (about three tags down).
      const y0 = row >= 0 ? t.ay - t.h - gap - row * (t.h + gap) : t.ay + 3 * (t.h + gap) + (-row - 1) * (t.h + gap);
      const y = Math.max(tile.inset, Math.min(tile.h - tile.inset - t.h, y0));
      return [x, y, x + t.w, y + t.h];
    };
    const clear = (r: Rect | null): r is Rect => !!r && !blocked.some((b) => overlaps(r, b, gap / 2)) && !kept.some((b) => overlaps(r, b, gap / 2));
    const first = was.get(t.id);
    const order = first === undefined ? rows : [first, ...rows.filter((r) => r !== first)];
    let put: { x: number; y: number; row: number } | null = null;
    for (const row of order) {
      const r = at(row);
      if (clear(r)) {
        kept.push(r);
        put = { x: r[0], y: r[1], row };
        break;
      }
    }
    out.set(t.id, put);
  }
  return out;
}

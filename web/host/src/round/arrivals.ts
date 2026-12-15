// br-654o.4 (owner 2026-12-14: "everyone drops in"): the TV says who just walked in. A seat that appears once a round is
// under way (or between rounds) gets a callout with its number in its colour, its name and what happens to it now: over
// its own new tile in a race's grid, where it covers nobody else's view; at the top of the screen everywhere else (a
// derby's overview, the results, the vote, the flyover, the countdown). The Lobby needs none: the new card is the notice.
// Any number at once, each for SHOWN_MS; nothing is queued or capped.
import { tokenData } from '../../../shared/ui';
import type { RoomView } from '../worker/client';
import { esc, shortName } from './format';

/** How long an arrival stays up. */
export const ARRIVAL_SHOWN_MS = 4500;

export interface Arrivals {
  update(room: RoomView): void;
  /** Every arrival called so far (introspection, R90): the seat's number and name, the room's phase, what it said. */
  shown(): Array<{ number: number; name: string; phase: string; says: string; at: number }>;
}

/** What happens to the newcomer now, in a few words. */
export function arrivalWords(phase: RoomView['phase'], derby: boolean): string {
  if (phase === 'Running' || phase === 'Finalising') return derby ? 'dropping into the bowl' : 'dropping in at the back';
  if (phase === 'Countdown') return 'on the grid';
  return 'racing from the next round';
}

export function mountArrivals(): Arrivals {
  const layer = document.createElement('div');
  layer.className = 'jj-arrivals';
  layer.setAttribute('aria-live', 'polite');
  document.body.append(layer);
  const known = new Set<number>();
  const log: Array<{ number: number; name: string; phase: string; says: string; at: number }> = [];
  let seeded = false;
  let lastRoom: RoomView | null = null;

  /** Puts each callout over its seat's tile when the grid shows one, else in the column at the top of the screen. */
  const place = () => {
    const room = lastRoom;
    const racing = room?.phase === 'Running' || room?.phase === 'Finalising';
    const tiles = racing && room ? room.seats.filter((s) => s.car !== null).sort((a, b) => a.number - b.number) : [];
    let stacked = 0;
    for (const el of layer.querySelectorAll<HTMLElement>('[data-arrival]')) {
      const at = tiles.findIndex((s) => s.number === Number(el.dataset.arrival));
      const tile = at < 0 ? null : document.querySelector<HTMLElement>(`.hud-tile[data-tile="${at + 1}"]:not([hidden])`);
      const r = tile?.getBoundingClientRect();
      // Over the tile only when the whole callout fits inside it (a grid of many small tiles, or a tile still growing
      // into its place, sends it to the top instead: it is never cut short and never spills onto a neighbour's view).
      el.dataset.where = 'tile';
      if (r && r.width > 0 && r.height > 0 && el.offsetWidth <= r.width - 16 && el.offsetHeight <= r.height * 0.5) {
        el.style.left = `${r.left + r.width / 2}px`;
        el.style.top = `${r.top + r.height * 0.36}px`;
      } else {
        el.dataset.where = 'top';
        el.style.left = '50%';
        el.style.top = `calc(11vh + ${stacked} * 12vh)`;
        stacked++;
      }
    }
  };

  const call = (room: RoomView, s: RoomView['seats'][number]) => {
    const derby = room.mode === 'derby';
    const says = arrivalWords(room.phase, derby);
    const name = shortName(s.name || 'Player', 14);
    const n = tokenData.seatColors.length;
    const el = document.createElement('div');
    el.className = 'jj-arrival';
    el.dataset.arrival = String(s.number);
    el.style.setProperty('--b', `var(--id-${s.colourIndex % n})`);
    el.style.setProperty('--on', `var(--id-${s.colourIndex % n}-on)`);
    el.innerHTML = `<span class="ar-no display">#${s.number}</span><span class="ar-words"><b class="display">${esc(name)} is in!</b><small>${esc(says)}</small></span>`;
    layer.append(el);
    log.push({ number: s.number, name, phase: room.phase, says, at: Math.round(performance.now()) });
    window.setTimeout(() => {
      el.remove();
      place();
    }, ARRIVAL_SHOWN_MS);
  };

  return {
    update(room) {
      lastRoom = room;
      for (const s of room.seats) {
        if (known.has(s.seat)) continue;
        known.add(s.seat);
        // The seats already in the room when this page first saw it (a host reload) are not arrivals, and the Lobby's own
        // card is the notice there.
        if (seeded && room.phase !== 'Lobby' && room.phase !== 'Disbanded') call(room, s);
      }
      seeded = true;
      if (layer.childElementCount) place();
    },
    shown: () => log.slice(),
  };
}

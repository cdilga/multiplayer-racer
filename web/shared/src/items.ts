/** P1-W01 wire facts decoded by jj-wasm-input. Inventory positions are FIFO, not selectable slots. */
export type ItemId = 'boomerang' | 'sanga' | 'tinnie' | 'esky' | 'roo-bar' | 'bunger' | 'magpie' | 'thong' | 'pie';
export interface ItemInventory { front: ItemId | null; back: ItemId | null }
export type ItemUseRefusal = 'empty' | 'cooldown' | 'protected' | 'blocked' | 'unavailable' | 'notRacing';
export interface ItemEvent {
  tick: number;
  owner: number;
  life: number;
  effect: number;
  item: ItemId;
  kind: 'Picked' | { Used: { direction: 'Forward' | 'Rear' } } | { Hit: { target: number | null } } | 'Caught' | 'Expired';
}

/** Which way the phone tells a player to fire an item: up (the forward flick or Fire), down (the back flick or Drop), or
 *  either (a self-use item, or one that works both ways). */
export type ItemAim = 'up' | 'down' | 'either';

/** How each item reads on the phone and the TV: name, the one-line how-to (`does`: the same without the control, which
 *  the phone words for the player's own layout with `fireHint`), and (for self-use buffs) how long it runs, ms. `comic`:
 *  the shout when it is used; `hit`: the verb a hit with it is called out with on the TV ("THONGED #3!", "THONGED BY #2"). Durations mirror assets/items/<id>.json. */
export const ITEM_INFO: Record<ItemId, { name: string; how: string; does: string; aim: ItemAim; buffMs?: number; comic: string; hit?: string }> = {
  // br-654o.1: `does` is what a first-timer needs to know the moment they draw it (the phone's chip and toast, the TV's
  // tile): what happens and to whom. The leader draws the light ones (esky, pie, sanga, boomerang), the back of the pack
  // the strong ones (tinnie, thong, magpie, bunger): assets/items/odds.json.
  boomerang: { does: 'knocks back the car ahead', aim: 'up', name: 'Boomerang', how: 'flick up to throw · it aims itself', comic: 'BOOMERANG!', hit: 'BOOMERANGED' },
  sanga: { does: 'speed burst · hits bounce off you', aim: 'either', name: 'Sanga', how: 'flick to eat · speed burst, hits bounce off you', buffMs: 6000, comic: 'TANKED UP!' },
  tinnie: { does: 'long turbo · catch the pack', aim: 'either', name: 'Tinnie', how: 'flick to crack · six seconds of turbo', buffMs: 6000, comic: 'PSSST!' },
  esky: { does: 'drop it · the car behind slams into it', aim: 'down', name: 'Esky', how: 'flick down to drop behind you', comic: 'ESKY DROP!', hit: 'ESKIED' },
  'roo-bar': { does: 'rams hit double, cost you nothing', aim: 'either', name: 'Roo bar', how: 'flick to fit · rams hit double, cost you nothing', buffMs: 10000, comic: 'ROO BAR!' },
  bunger: { does: 'blows up the cars ahead', aim: 'up', name: 'Bunger', how: 'flick up to lob · down to drop · it blasts', comic: 'BUNGER!', hit: 'BLASTED' },
  magpie: { does: 'flies to the leader · spins them', aim: 'either', name: 'Magpie', how: 'flick to let go · it finds the leader', comic: 'SWOOP!', hit: 'SWOOPED' },
  thong: { does: 'homes on the car ahead · slaps it', aim: 'up', name: 'Thong', how: 'flick up to fling · it homes in', comic: 'THWACK!', hit: 'THONGED' },
  pie: { does: 'gravy puddle · spins whoever hits it', aim: 'down', name: 'Servo pie', how: 'flick down to splat · up to lob ahead', comic: 'SPLAT!', hit: 'PIED' },
};

/** br-pz5a.3: how long the TV holds a use's and a hit's callout, ms. */
export const ITEM_USED_SHOWN_MS = 1400;
export const ITEM_HIT_SHOWN_MS = 2200;
/** br-654o.1.2: after a weapon's hit no weapon hits that car for this long (`jj_sim::items::HIT_SHIELD_TICKS`, 3 s). The
 *  phone and the TV say so under the hit's words, and the TV rings the car while it lasts. */
export const HIT_SHIELD_MS = 3000;
export const HIT_SHIELD_TEXT = `shielded for ${HIT_SHIELD_MS / 1000} s`;

/** The TV's callout over a car that used `item`. */
export const usedText = (item: ItemId): string => ITEM_INFO[item].comic;

/** The TV's callouts for a hit: over the thrower ("THONGED #3!") and over the car hit ("THONGED BY #2"). */
export function hitText(item: ItemId, by: string, victim: string): { shooter: string; victim: string } {
  const verb = ITEM_INFO[item].hit ?? 'GOT';
  return { shooter: `${verb} ${victim}!`, victim: `${verb} BY ${by}` };
}

/** br-654o.1.2.1: the TV's callouts for a weapon the hit shield refused: over the thrower and over the shielded car. */
export function shieldedText(by: string, victim: string): { shooter: string; victim: string } {
  return { shooter: `NO HIT · ${victim} SHIELDED`, victim: `SHIELD HELD · ${by}` };
}

/** br-pz5a.3: the one action that fires the held item, in the player's own controls: a flick of the right stick, or the
 *  Buttons layout's Fire (Drop for an item that goes behind). */
export function fireHint(item: ItemId, buttons: boolean): string {
  const aim = ITEM_INFO[item].aim;
  if (buttons) return aim === 'down' ? 'PRESS DROP' : 'PRESS FIRE';
  return aim === 'up' ? 'FLICK ↑' : aim === 'down' ? 'FLICK ↓' : 'FLICK ↑ or ↓';
}

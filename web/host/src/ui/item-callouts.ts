// br-pz5a.3 (owner 2026-12-05: "make it easier to use them and clearer when you do"): every weapon use and every hit, on
// the TV. A use pops the item's shout over the car that used it and puffs from its nose (or tail); a hit pops who hit whom
// with what over both cars ("THONGED #3!" over the thrower, "THONGED BY #2" over the car hit) and bursts in the item's
// colours on the car hit. The callouts are the same billboards as a landing's or a takedown's (launch-callout.ts), so each
// tile that can see a car shows them, its own car's tile first of all. Driven by the sim's ItemUsed and ItemHit events.
import type { LaunchCallouts } from '../render/launch-callout';
import type { ItemFx } from '../render/fx/emit';
import { HIT_SHIELD_MS, HIT_SHIELD_TEXT, ITEM_HIT_SHOWN_MS, ITEM_USED_SHOWN_MS, hitText, shieldedText, usedText, type ItemId } from '../../../shared/src/items';

export interface ItemCalloutTargets {
  callouts: LaunchCallouts;
  /** The effects, when the world has them (`world.vehicles.fx`). */
  fx: () => { item(fx: ItemFx): void } | null | undefined;
  /** The number a car wears (its seat's, or a bot's after the seats'). */
  numberOf: (car: number) => number;
}

/** Reads one sim event; true when it was a weapon's. */
export function itemCallout(e: Record<string, unknown>, t: ItemCalloutTargets): boolean {
  const used = e.ItemUsed as { car: number; item: ItemId; forward: boolean } | undefined;
  if (used) {
    t.callouts.pop(used.car, 'ItemUsed', ITEM_USED_SHOWN_MS, usedText(used.item));
    t.fx()?.item({ kind: 'used', car: used.car, item: used.item, forward: used.forward });
    return true;
  }
  const hit = e.ItemHit as { by: number; victim: number; item: ItemId } | undefined;
  if (hit) {
    const words = hitText(hit.item, `#${t.numberOf(hit.by)}`, `#${t.numberOf(hit.victim)}`);
    t.callouts.pop(hit.by, 'ItemHit', ITEM_HIT_SHOWN_MS, words.shooter);
    // br-654o.1.2: the car hit is shielded for three seconds; its callout says so and stays up as long.
    t.callouts.pop(hit.victim, 'ItemOuch', HIT_SHIELD_MS, words.victim, HIT_SHIELD_TEXT.toUpperCase());
    t.fx()?.item({ kind: 'hit', car: hit.victim, item: hit.item });
    return true;
  }
  // br-654o.1.2.1: a weapon that reached a shielded car and did nothing is explained over both cars.
  const refused = e.ItemShielded as { by: number; victim: number; item: ItemId } | undefined;
  if (refused) {
    const words = shieldedText(`#${t.numberOf(refused.by)}`, `#${t.numberOf(refused.victim)}`);
    t.callouts.pop(refused.by, 'ItemUsed', ITEM_HIT_SHOWN_MS, words.shooter);
    t.callouts.pop(refused.victim, 'ItemUsed', ITEM_HIT_SHOWN_MS, words.victim);
    return true;
  }
  return false;
}

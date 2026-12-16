// br-654o.2 (owner 2026-12-14: "a clear way to have fun in races"): what a race tells a player as it happens, in the
// same words on the TV tile and the phone, in the voice of the weapon callouts.
//
// - The start (br-654o.2.1): the race in one line during the countdown, and what to do at the lights.
// - The final lap (br-654o.2.4), a place won or lost and the lead taken (br-654o.2.5): `SimEvent::FinalLap` and
//   `SimEvent::PlaceChanged` on the TV, `HostCmd::RaceCall` on the phone. The host holds a place call until the place
//   has been held for a second; after a call that seat's next waits four seconds for a place won and eight for a place
//   lost, and the lead taken never waits (`jj-wasm-host` `host/calls.rs`).
// - The gap to the next car, in metres along the course (the room view's and the HUD's `gap`).

/** What a finisher gets on top of its place's points (`jj_session::results::DEFAULT_FINISH_BONUS`; the host runs the
 *  default ruleset). Places score 25, 18, 15, 12, 10, 8, 6, 4, 2, 1 (`POINTS`), so first over the line wins the round. */
export const RACE_FINISH_BONUS = 5;

/** The race in one line: how long it is, how it is won and what else scores. */
export const racePlan = (laps: number): string => `${laps} ${laps === 1 ? 'lap' : 'laps'} · first over the line wins · +${RACE_FINISH_BONUS} pts for finishing`;

/** What to do at the lights (R127 gated start), in the player's own controls: a snap before GO loses the launch. */
export const launchHow = (controls: 'dual' | 'classic' | 'buttons'): string =>
  controls === 'buttons' ? 'Hold Brake · let go on GO!' : `Hold the ${controls === 'dual' ? 'left stick' : 'stick'} back · snap it forward on GO!`;

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th, 21st. */
export function placeWord(n: number): string {
  const t = n % 100;
  return `${n}${t >= 11 && t <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
}

/** How a race call reads: `lead` (the loudest), `final`, `up` (a place won), `down` (a place lost). */
export type RaceCallTone = 'lead' | 'final' | 'up' | 'down';
export interface RaceCallWords {
  tone: RaceCallTone;
  text: string;
  /** The line under it: who was passed, or who got past. */
  sub: string;
  /** A place call's facts: the place called, the place held before, and the other car's number. */
  place?: number;
  was?: number;
  other?: number | null;
}

/** How long a race call stays up on the TV tile and the phone, ms. */
export const RACE_CALL_SHOWN_MS: Record<RaceCallTone, number> = { lead: 2600, final: 2600, up: 2200, down: 2200 };
/** Which call a tile or phone shows first when two are waiting, and which may cut in on one still showing. */
export const RACE_CALL_RANK: Record<RaceCallTone, number> = { lead: 3, final: 2, up: 1, down: 1 };
/** The phone's buzz for each (ms on, off, on …), in the family of the weapon ones. */
export const RACE_CALL_BUZZ: Record<RaceCallTone, number[]> = { lead: [30, 30, 30, 30, 160], final: [60, 40, 60, 40, 120], up: [25, 30, 60], down: [120] };

export const FINAL_LAP_WORDS: RaceCallWords = { tone: 'final', text: 'FINAL LAP!', sub: '' };

/** A place won or lost. `other`: the number the car passed, or that got past, wears (null when no one car explains it).
 *  `you`: the phone's wording ("YOU'RE IN THE LEAD!"); the TV tile's is "INTO THE LEAD!". */
export function placeWords(place: number, was: number, other: number | null, you = false): RaceCallWords {
  const facts = { place, was, other };
  if (place < was) {
    const sub = other === null ? '' : `PASSED #${other}`;
    return place === 1 ? { tone: 'lead', text: you ? 'YOU’RE IN THE LEAD!' : 'INTO THE LEAD!', sub, ...facts } : { tone: 'up', text: `UP TO ${placeWord(place).toUpperCase()}!`, sub, ...facts };
  }
  return { tone: 'down', text: `DOWN TO ${placeWord(place).toUpperCase()}`, sub: other === null ? '' : `#${other} GOT PAST`, ...facts };
}

/** A call is checked against the live place once it has been up this long (the room view and the HUD trail the call by
 *  a beat). */
export const RACE_CALL_CHECK_MS = 600;

/** A place call against the place the seat holds now, so a callout never contradicts the place beside it (seen in a
 *  live room: "INTO THE LEAD!" over a tile that read 2nd; "DOWN TO 3RD" over one that read 5th). The same call while the
 *  place holds; reworded for the place held now when the car has moved further the same way; null once it no longer
 *  holds (the place was lost again, or won back). Not a place call, or no place known: unchanged. */
export function placeCallNow(w: RaceCallWords, position: number | null | undefined, you = false): RaceCallWords | null {
  if (w.place === undefined || w.was === undefined || position === null || position === undefined || position === w.place) return w;
  const sameWay = w.place < w.was ? position < w.was : position > w.was;
  return sameWay ? placeWords(position, w.was, w.other ?? null, you) : null;
}

/** The gap in words: "12 m behind #5" chasing, "8 m ahead of #3" leading. */
export const gapWords = (m: number, number: number, ahead: boolean): string => `${m > 999 ? '999+' : m} m ${ahead ? 'behind' : 'ahead of'} #${number}`;

/** The round's last seconds (br-654o.2.9), once a player has finished (or the race's hard limit is a minute off): "Race
 *  ends in 23 s" for a car still racing, "Results in 23 s" for one that has finished. */
export const endsInWords = (s: number, finished: boolean): string => `${finished ? 'Results' : 'Race ends'} in ${Math.max(0, Math.ceil(s))} s`;

/** br-654o.2.14: a car is home but none a player drove (bots, or an untouched phone's car on the autopilot), so no clock
 *  is running: nobody is counted out behind a bot. The TV tiles of the cars still racing and their phones say so. */
export const CLOCK_WAITS_WORDS = 'No clock until a player finishes';
/** The same where there is no room for the sentence: the TV tile's chip (its row also holds the boost bar, the item
 *  and the Autopilot chip), and a phone held sideways under 800 px wide, where the strip has the tools beside this line
 *  (the long form ran under the Identify button on a 667x375 phone). */
export const CLOCK_WAITS_SHORT = 'No clock yet';

/** The lap pill: "Lap 1/3", and "Final lap" on the last of more than one. */
export const lapWords = (lap: number, total: number): string => (total > 1 && lap === total ? 'Final lap' : `Lap ${lap}/${total}`);
export const isFinalLap = (lap: number | null | undefined, total: number): boolean => total > 1 && lap === total;

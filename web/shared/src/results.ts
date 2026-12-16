// br-654o.2.2, br-654o.2.7 (owner 2026-12-14: "a clear way to have fun in races"): how a round's end reads, in the same
// words on the TV and the phone. A finish ("FINISHED! 1st 2:28.0"), a results row (the place over the line, the points
// and whose points they are) and the seat's award from the round.
//
// The points rule (br-epyj): bots fill the grid and never take a player's points. A player's place is counted among
// every car, as the HUD counted it all race; its points follow its place among the players. A player who ran out of
// time is placed by how far it got, behind every finisher.
import { placeWord } from './race';

/** `jj_protocol::cmd::AwardKind`. */
export type AwardKind =
  | 'Comeback' | 'PhotoFinish' | 'MostHits' | 'Takedowns' | 'BiggestAir' | 'FastestLap' | 'LedMost' | 'PerfectLaunch'
  | 'TopSpeed' | 'MostHit' | 'Wrecks' | 'CleanRun' | 'BiggestHit';

/** `jj_protocol::cmd::Award`: `best` is a title (nobody the seat is judged against did better), else its own number. */
export interface Award { kind: AwardKind; value: number; best: boolean }

/** `jj_protocol::cmd::ResultRow`, as the room view and the phone's `RoomState` carry it. */
export interface ResultRow {
  number: number;
  name: string;
  /** Among every car, bots included (0: not placed). */
  place: number;
  time_ms: number | null;
  points: number;
  /** Among the players: what the points follow (0: not placed). */
  rank: number;
  /** The seat's points in the room with this round counted. */
  total: number;
  award: Award | null;
  /** br-654o.2.13: the host's autopilot drove this seat's car for most of the round (an untouched phone): it is placed
   *  where its car came, with no points, no `rank` and no award, like a bot. */
  autopilot?: boolean;
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** 71050 → "1:11.05" (a lap). */
const lapTime = (ms: number): string => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(2).padStart(5, '0')}`;
/** 62000 → "1:02" (time in the lead). */
const clock = (ms: number): string => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
const tenths = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/** An award's name and its number: `name` reads as a title when the seat was the best at it, else as its own figure. */
export function awardWords(a: Award): { name: string; detail: string } {
  const v = a.value;
  switch (a.kind) {
    case 'Comeback': return { name: a.best ? 'Best comeback' : 'Comeback', detail: `up ${plural(v, 'place')}` };
    case 'PhotoFinish': return { name: 'Photo finish', detail: `${(v / 1000).toFixed(2)} s in it` };
    case 'MostHits': return { name: a.best ? 'Most hits' : 'Hits landed', detail: a.best ? `${v} landed` : String(v) };
    case 'Takedowns': return { name: a.best ? 'Most takedowns' : 'Takedowns', detail: String(v) };
    case 'BiggestAir': return { name: a.best ? 'Biggest air' : 'Air time', detail: tenths(v) };
    case 'FastestLap': return { name: a.best ? 'Fastest lap' : 'Best lap', detail: lapTime(v) };
    case 'LedMost': return { name: a.best ? 'Led the most' : 'Led the race', detail: `${clock(v)} in front` };
    case 'PerfectLaunch': return { name: 'Perfect launch', detail: 'gone on GO' };
    case 'TopSpeed': return { name: a.best ? 'Fastest car' : 'Top speed', detail: `${v} km/h` };
    case 'MostHit': return { name: 'Magnet for trouble', detail: `hit ${plural(v, 'time')}` };
    case 'Wrecks': return { name: 'Crash test dummy', detail: plural(v, 'wreck') };
    case 'CleanRun': return { name: 'Not a scratch', detail: 'no wrecks, no hits' };
    case 'BiggestHit': return { name: a.best ? 'Biggest hit' : 'Best hit', detail: `+${v % 2 ? (v / 2).toFixed(1) : v / 2} pts` };
  }
}

/** An award in one line: "Biggest air · 1.8 s". */
export const awardLine = (a: Award): string => {
  const w = awardWords(a);
  return `${w.name} · ${w.detail}`;
};

/** A finishing time as the TV tile says it (tenths, cut and not rounded, as the tile cuts them): 148050 → "2:28.0". */
export const finishTime = (ms: number): string => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`;

/** The finish, as the TV tile says it: "1st 2:28.0". */
export const finishWords = (place: number, ms: number | null): string => `${place ? placeWord(place) : ''}${ms === null ? '' : ` ${finishTime(ms)}`}`.trim();

/** A row's place in a word: "1st", or "–" for a seat that was not placed. */
export const placeOrDash = (n: number): string => (n ? placeWord(n) : '–');

/** How a row did, for a race: its time, or that it ran out of time. A derby has no times. */
export const timeWords = (r: Pick<ResultRow, 'time_ms' | 'place'>, derby: boolean): string =>
  derby ? '' : r.time_ms === null ? (r.place ? 'out of time' : 'did not start') : finishTime(r.time_ms);

/** Whose points these are, when the place over the line is not the place the points follow (bots between the players):
 *  "2nd of 3 players". Empty when the two agree. */
export const playersLine = (r: Pick<ResultRow, 'place' | 'rank'>, players: number): string =>
  r.rank && r.rank !== r.place ? `${placeWord(r.rank)} of ${plural(players, 'player')}` : '';

/** The points rule in a line, for the TV's results head while bots raced. */
export const BOTS_RULE = 'Points go to players in the order they finished · bots score nothing';

/** br-654o.2.13: the same rule when a seat's car was driven by the autopilot (with bots in the round, and without). */
export const AUTOPILOT_BOTS_RULE = 'Points go to players in the order they finished · bots and autopilot cars score nothing';
export const AUTOPILOT_RULE = 'Points go to the players who drove, in the order they finished · a car on autopilot scores nothing';
/** A seat nobody drove, in its own words: on the TV's board and the phone's card. It says why there are no points and
 *  what to do, and is not a telling-off. */
export const AUTOPILOT_WORDS = { name: 'Autopilot', head: 'Autopilot drove this one', detail: 'nobody steered · no points', todo: 'Push a stick to take over' } as const;

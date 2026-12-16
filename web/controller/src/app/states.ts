// The controller's URL-fragment state opener (P1-C03, R90): `B/j/ABCD#state=no-such-room` renders that §11 screen with
// no network at all, so every state, its wording and its next action can be looked at, captured and driven in a test
// (the POC's frames.html did the same for the mock). It never starts the session: nothing connects, nothing claims.
//   #state=<phase>                      finding, no-such-room, room-ended, preview-expired, connecting, finding-relay,
//                                       no-route, ready-to-join, joining, playing, reconnecting, host-gone, host-paused,
//                                       another-tab, update-needed
//   &seat=<n>                           the seat number for playing/reconnecting (default 12)
//   &round=lobby|countdown|racing|results   the room phase shown while playing (default lobby)
//   &choose=1                          playing in the lobby before vehicle confirmation
//   &ready=1                            this seat is Ready
//   &name=<text>                        the player's name
//   &pause=Host|HostHidden|RenderLost|Fault   why host-paused holds the race (the HUD's PauseReason; default Host)
//   &lap=<n>&lead=1                    racing: the lap of three (default 2; 3 is the final lap), and leading the race
//   &call=final|lead|up|down           racing: a race call's toast (br-654o.2), as the host sends it
//   &vote=1                            results: the vote for the next track is open (br-654o.5: the panel over the sticks)
//   &idle=1                            racing: the idle cue is counting down (br-654o.5: its line on an upright phone)
//   &waits=1                           racing: bots are home and no player is, so no clock runs (br-654o.2.14)
//   &lap=4&autopilot=1                 racing: the car has crossed the line on the autopilot (br-654o.2.13)
//   &round=results&place=<n>&autopilot=1   the results card of a phone nobody touched; without `autopilot`, a
//                                       driven seat's (1st of the players, +30)
import { seatColor } from '../../../shared/ui';
import type { Phase, Session } from './session';
import { FINAL_LAP_WORDS, placeWords } from '../../../shared/src/race';

const PHASES: Phase[] = ['finding', 'no-such-room', 'room-ended', 'preview-expired', 'connecting', 'finding-relay', 'no-route', 'ready-to-join', 'joining', 'playing', 'reconnecting', 'host-gone', 'host-paused', 'another-tab', 'update-needed'];

/** The requested state from the URL fragment, or null when there is none (the normal join path). */
export function fragmentState(hash: string = location.hash): URLSearchParams | null {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const s = p.get('state');
  return s && (PHASES as string[]).includes(s) ? p : null;
}

const hexToRgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** Puts a session into the requested state without connecting it, then asks the view to draw it. */
export function applyState(session: Session, p: URLSearchParams): void {
  const phase = p.get('state') as Phase;
  const seat = Math.max(1, Number.parseInt(p.get('seat') ?? '12', 10) || 12);
  session.persisted = true;
  if (p.get('name')) session.name = p.get('name')!;
  session.phase = phase;
  if (phase === 'playing' || phase === 'reconnecting' || phase === 'host-paused') {
    const c = seatColor(seat);
    session.you = { seat, number: seat, rgb: hexToRgb(c.hex), source: 1 };
    const round = p.get('round') ?? 'lobby';
    session.roomPhase = ({ lobby: 'Lobby', countdown: 'Countdown', racing: 'Racing', results: 'Results' } as Record<string, string>)[round] ?? 'Lobby';
    session.isReady = p.get('ready') === '1';
    // The launch's cooldown, 0 (ready) to 1 (just launched), so the pod's cooling look can be drawn (P1-FL14).
    if (p.has('cool')) session.launchCooldownFixture = Math.min(1, Math.max(0, Number(p.get('cool')) || 0));
    // br-654o.2: the countdown of a three-lap race (the HUD's lap 0 of 3, ten seconds on the clock); racing on lap
    // `lap` of 3 (default 2), 12 m behind #5 (or with `lead=1`, first and 8 m ahead of #5).
    const lap = Math.max(1, Number.parseInt(p.get('lap') ?? '2', 10) || 2);
    const lead = p.get('lead') === '1';
    if (round === 'countdown') {
      session.countdownMs = 10_000;
      session.countdownAt = performance.now();
    }
    session.hud = {
      position: round === 'racing' ? (lap > 3 && p.has('place') ? Math.max(1, Number.parseInt(p.get('place')!, 10) || 4) : lead ? 1 : p.get('call') === 'down' ? 4 : 3) : null,
      lap: round === 'racing' ? [lap, 3] : round === 'countdown' ? [0, 3] : null,
      boost: Number.parseInt(p.get('boost') ?? '0', 10),
      pause: phase === 'host-paused' ? (p.get('pause') ?? 'Host') : null,
      derby: null,
      missed: p.has('missed') ? Number(p.get('missed')) & 255 : null,
      gap: round === 'racing' && lap <= 3 ? { m: lead ? 8 : 12, number: 5, ahead: !lead } : null,
      // br-654o.2.9: `ends=<s>` is the finish window's countdown (with `lap=4`, on a car that has finished).
      endsInS: round === 'racing' && p.has('ends') ? Math.max(0, Number(p.get('ends')) || 0) : null,
      waitsForPlayer: round === 'racing' && p.get('waits') === '1',
    };
    // br-654o.2.13: the finish as the host says it, and a results row, for a driven seat and for one the autopilot drove.
    const auto = p.get('autopilot') === '1';
    const place = Math.max(1, Number.parseInt(p.get('place') ?? '4', 10) || 4);
    if (round === 'racing' && lap > 3) session.finish = { place, timeMs: 204_600, autopilot: auto };
    if (round === 'results' && p.has('place')) {
      session.results = [
        { number: seat, name: session.name || 'You', place, time_ms: 204_600, points: auto ? 0 : 30, rank: auto ? 0 : 1, total: auto ? 12 : 42, award: auto ? null : { kind: 'BiggestAir', value: 1840, best: true }, autopilot: auto },
        { number: seat + 1, name: 'Dusty', place: place + 1, time_ms: 212_000, points: auto ? 30 : 23, rank: auto ? 1 : 2, total: 53, award: null, autopilot: false },
      ];
    }
  }
  // br-654o.5: nine seconds left of the idle cue (G03), as the host sends it to a phone nobody is steering.
  if (p.get('idle') === '1') { session.idleCueMs = 9000; session.idleCueAt = performance.now(); }
  // br-654o.5: the vote between rounds, open with 12 s left and three votes in.
  if (p.get('vote') === '1') session.between = { voteLeftMs: 12_000, votes: [1, 2, 0], mine: null, decided: null, flyoverLeftMs: null, at: performance.now() };
  session.onChange();
  // br-654o.2.4/.2.5: a race call as the host sends it, once the driving screen is up.
  const call = p.get('call');
  const words = call === 'final' ? FINAL_LAP_WORDS : call === 'lead' ? placeWords(1, 2, 5, true) : call === 'up' ? placeWords(3, 4, 5, true) : call === 'down' ? placeWords(4, 3, 7, true) : null;
  if (words) setTimeout(() => session.onRaceCall(words), 400);
}

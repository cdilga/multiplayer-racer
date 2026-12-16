// br-654o.2.2 (owner 2026-12-14: "a clear way to have fun in races"): the phone at the end of a round. A player glances
// down from the TV for two seconds: across the line the card says FINISHED! with the place and the time as the TV tile
// does, then counts down to the results; on the results it says the place, the points won (and whose points they are
// when bots raced), the seat's award from the round and what happens next, in words. It takes no touches: the sticks,
// Ready and the tools stay live under and around it. While the vote is open the vote panel carries the same facts in a
// line (`resultLine`), since the two share the middle of the screen.
//
// br-654o.2.13: a phone nobody touched. The host's autopilot drove its car, so the round scored nothing: the card says
// that it was the autopilot's round and what to do about it, in place of a cheer or OUT OF TIME.
import { placeWord } from '../../../shared/src/race';
import { AUTOPILOT_WORDS, awardWords, finishTime, playersLine, type ResultRow } from '../../../shared/src/results';
import type { Session } from './session';

const NEXT = { rematch: 'Rematch', new: 'New track', surprise: 'Surprise me' } as const;

/** This seat's row in the results, if it has one. */
export const myRow = (session: Session): ResultRow | undefined =>
  session.roomPhase === 'Results' && session.you ? session.results?.find((r) => r.number === session.you!.number) : undefined;

/** Whether the car has crossed the line in a race still running (the HUD's lap runs past the total once it has). */
const finishedRacing = (session: Session): boolean =>
  session.roomPhase === 'Racing' && !session.hud?.derby && !!session.hud?.lap && session.hud.lap[0] > session.hud.lap[1];

/** The results in a line, for the vote panel's head: "1st · +30 pts · Biggest air". */
export function resultLine(session: Session): string {
  const me = myRow(session);
  if (!me) return '';
  if (me.autopilot) return [me.place ? placeWord(me.place) : '', `${AUTOPILOT_WORDS.head}: no points`].filter(Boolean).join(' · ');
  return [me.place ? placeWord(me.place) : '', `+${me.points} pts`, me.award ? awardWords(me.award).name : ''].filter(Boolean).join(' · ');
}

/** What happens next, in words: the vote and when it opens, its result, and Ready. */
function nextWords(session: Session): string {
  const b = session.between;
  // br-654o.4: the next round starts by itself with everyone in the room in it: Ready only skips the wait. A newcomer
  // who walked in on the results (no row of their own) is told they are in it.
  const ready = newcomer(session) ? 'you’re in the next round, nothing to press' : session.isReady ? 'you’re ready' : 'it starts by itself · READY skips the wait';
  if (b?.decided) return `Next: ${NEXT[b.decided]} · ${ready}`;
  if (session.voteOpensAt !== null) {
    const s = Math.ceil((session.voteOpensAt - performance.now()) / 1000);
    if (s > 0) return `Vote for the next track here in ${s} s`;
  }
  return `Next round soon · ${ready}`;
}

/** br-654o.4: joined through the Join card this visit and has no row in these results: they walked in between rounds. */
export const newcomer = (session: Session): boolean => session.claimedAt !== null && session.roomPhase === 'Results' && !myRow(session);

/** Whether the end card is up (the round banner and the decided vote line stand down for it). */
export function endCardShows(session: Session): boolean {
  if (finishedRacing(session)) return true;
  const b = session.between;
  // The vote panel has the middle of the screen while the vote is open, and the TV's flyover is the show after it.
  return session.roomPhase === 'Results' && !!session.results && !!session.you && b?.voteLeftMs == null && b?.flyoverLeftMs == null;
}

let buzzed = '';
let tick = 0;

export function endCard(app: HTMLElement, session: Session, colours: { seat: string; on: string }, vibration: boolean): void {
  const screen = app.querySelector('.screen.play');
  if (!screen) return;
  let card = screen.querySelector<HTMLElement>('[data-end-card]');
  const state = finishedRacing(session) ? 'finished' : endCardShows(session) ? 'results' : '';
  if (!state) {
    card?.remove();
    return;
  }
  if (!card) {
    card = document.createElement('div');
    card.dataset.endCard = '';
    card.className = 'end-card';
    card.setAttribute('role', 'status');
    screen.append(card);
  }
  card.style.setProperty('--seat', colours.seat);
  card.style.setProperty('--seat-on', colours.on);
  const me = myRow(session);
  const fin = session.finish;
  // The place as the HUD counted it all race (among every car), and the time once the host has said it.
  const place = state === 'finished' ? (fin?.place ?? session.hud?.position ?? 0) : (me?.place ?? 0);
  const ms = state === 'finished' ? (fin?.timeMs ?? null) : (me?.time_ms ?? null);
  const derby = state === 'results' && !!session.hud?.derby;
  // The autopilot's round: said as the car crosses the line and again on the results.
  const auto = state === 'finished' ? !!fin?.autopilot : !!me?.autopilot;
  const head = auto ? AUTOPILOT_WORDS.head : state === 'finished' ? 'Finished!' : !me ? (newcomer(session) ? 'You’re in!' : 'Round complete') : me.place === 1 ? 'You won!' : me.rank === 1 ? 'Top player!' : derby || ms !== null ? 'Round over' : 'Out of time';
  const time = ms !== null ? finishTime(ms) : '';
  const players = session.results?.filter((r) => r.rank > 0).length ?? 0;
  const whose = state === 'results' && me ? playersLine(me, players) : '';
  const points = state === 'results' && me && !auto ? `+${me.points}` : '';
  const total = state === 'results' && me && me.total !== me.points ? `${me.total} total` : '';
  const award = auto ? { name: 'No points this round', detail: AUTOPILOT_WORDS.todo } : state === 'results' && me?.award ? awardWords(me.award) : null;
  const ends = session.hud?.endsInS ?? null;
  const next = state === 'finished' ? (ends !== null ? `Results in ${Math.max(0, Math.ceil(ends))} s · watch the TV` : 'Waiting for the others · watch the TV') : nextWords(session);
  // Built once per state; after that only the words change, so nothing flickers while the seconds count down.
  if (card.dataset.state !== state) {
    card.dataset.state = state;
    card.innerHTML =
      '<span class="ec-head display" data-ec="head"></span>' +
      '<div class="ec-main"><b class="ec-place display" data-ec="place"></b><span class="ec-time" data-ec="time"></span></div>' +
      '<div class="ec-pts" data-ec-row="pts"><b class="display" data-ec="points"></b><span class="ec-unit">pts</span><span class="ec-total" data-ec="total"></span><small data-ec="whose"></small></div>' +
      '<div class="ec-award" data-ec-row="award"><b class="display" data-ec="award"></b><span data-ec="award-detail"></span></div>' +
      '<p class="ec-next" data-ec="next"></p>';
  }
  const put = (k: string, t: string) => {
    const e = card!.querySelector<HTMLElement>(`[data-ec="${k}"]`)!;
    if (e.textContent !== t) e.textContent = t;
    e.hidden = t === '';
  };
  put('head', head);
  put('place', place ? placeWord(place) : state === 'results' && me ? '–' : '');
  put('time', time);
  put('points', points);
  put('total', total);
  put('whose', whose);
  put('award', award?.name ?? '');
  put('award-detail', award?.detail ?? '');
  put('next', next);
  card.querySelector<HTMLElement>('[data-ec-row=pts]')!.hidden = points === '';
  const awardRow = card.querySelector<HTMLElement>('[data-ec-row=award]')!;
  awardRow.hidden = !award;
  awardRow.toggleAttribute('data-best', !auto && !!me?.award?.best);
  card.toggleAttribute('data-autopilot', auto);
  card.setAttribute('aria-label', [head, place ? placeWord(place) : '', time, points && `${points} points`, whose, award && `${award.name}: ${award.detail}`, next].filter(Boolean).join('. '));
  // One buzz as the card goes up for the finish, and one for the results.
  const key = `${state}:${session.you?.number}:${me?.points ?? ''}`;
  if (buzzed !== key) {
    buzzed = key;
    // The finish's fanfare is for a car its player drove home.
    if (vibration) navigator.vibrate?.(auto ? [40] : state === 'finished' ? [70, 50, 70, 50, 220] : [40, 40, 120]);
  }
  // The seconds in "Results in N s" and "the vote opens in N s" count down between the host's messages.
  if (!tick) {
    tick = window.setTimeout(() => {
      tick = 0;
      endCard(app, session, colours, vibration);
    }, 500);
  }
}

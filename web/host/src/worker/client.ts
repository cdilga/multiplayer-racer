// The host main thread's side of the sim worker (P1-S02): starts it, forwards inputs and lifecycle, hands each
// snapshot to the renderer and returns its buffer to the pool when the renderer is done, and composes the pause
// reasons the host UI shows (a worker fault included).
import type { ResultRow } from '../../../shared/src/results';
import type { ItemInventory } from '../../../shared/src/items';
import {
  pauseReasons,
  type FromWorker,
  type InitOptions,
  type InputStat,
  type NetStamp,
  type PauseReason,
  type SimInput,
  type ToWorker,
} from './messages';

export interface Snapshot {
  tick: number;
  view: DataView;
  buf: ArrayBuffer;
}

export class SimClient {
  readonly worker: Worker;
  private fault: string | null = null;
  private mask = 0;
  private statsWaiters = new Map<number, (m: { sources: InputStat[]; net: NetStamp[] }) => void>();
  private tuningWaiters = new Map<number, (json: string) => void>();
  private nextStats = 1;
  /** Milliseconds left on the resume countdown when it last changed second (0: none). */
  countdownMs = 0;
  /** Called with each snapshot; the renderer must call `release(snapshot)` when done with it. */
  onSnapshot: (s: Snapshot) => void = (s) => this.release(s);
  /** Encoded `SimToMain` events and outbound controller bytes, in order (`lines`: as text, from a describing worker). */
  onMessages: (list: Uint8Array[], lines?: string[]) => void = () => {};
  /** The latest room view (P1-G01) and its listener. */
  room: RoomView | null = null;
  onRoom: (room: RoomView) => void = () => {};
  private roomWatchers = new Set<(room: RoomView) => void>();
  /** Another room listener beside `onRoom` (car paint, audio...); returns the unsubscribe. */
  watchRoom(f: (room: RoomView) => void): () => void {
    this.roomWatchers.add(f);
    return () => this.roomWatchers.delete(f);
  }
  /** Sim events (seats joining, cameras, identify flashes...). */
  onEvents: (events: SimEventJson[]) => void = () => {};
  private eventWatchers = new Set<(events: SimEventJson[]) => void>();
  /** Another events listener beside `onEvents` (round preparation...), so neither replaces the other; returns the unsubscribe. */
  watchEvents(f: (events: SimEventJson[]) => void): () => void {
    this.eventWatchers.add(f);
    return () => this.eventWatchers.delete(f);
  }
  /** Bytes for one controller endpoint (the network bridge sends them on that peer's channel). */
  onOutbound: (endpoint: string, channel: 'state' | 'cmd', bytes: Uint8Array) => void = () => {};
  onPause: (reasons: PauseReason[], countdownMs: number) => void = () => {};
  onFault: (message: string) => void = () => {};
  /** Messages only the test chunk's worker sends (web/host/src/testing/). */
  onOther: (msg: { kind: string } & Record<string, unknown>) => void = () => {};

  /** `worker`: the shipped sim worker unless given one (the test chunk passes its own). */
  constructor(worker?: Worker) {
    this.worker = worker ?? new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
    this.worker.onerror = (e) => this.receive({ kind: 'fault', message: e.message });
  }

  send(msg: ToWorker | ({ kind: string } & Record<string, unknown>), transfer: Transferable[] = []): void {
    this.worker.postMessage(msg, transfer);
  }

  private receive(msg: FromWorker | ({ kind: string } & Record<string, unknown>)): void {
    const m = msg as FromWorker;
    switch (m.kind) {
      case 'snapshot':
        this.onSnapshot({ tick: m.tick, view: new DataView(m.buf, 0, m.bytes), buf: m.buf });
        return;
      case 'messages':
        this.onMessages(m.list, m.lines);
        return;
      case 'outbound':
        this.onOutbound(m.endpoint, m.channel, m.bytes);
        return;
      case 'events':
        {
          const events = JSON.parse(m.json) as SimEventJson[];
          this.onEvents(events);
          for (const f of this.eventWatchers) f(events);
        }
        return;
      case 'room':
        this.room = JSON.parse(m.json) as RoomView;
        this.onRoom(this.room);
        for (const f of this.roomWatchers) f(this.room);
        return;
      case 'pause':
        this.mask = m.mask;
        this.countdownMs = m.countdownMs;
        this.onPause(this.pauseReasons(), m.countdownMs);
        return;
      case 'fault':
        this.fault = m.message;
        this.onFault(m.message);
        return;
      case 'inputStats':
        this.statsWaiters.get(m.id)?.(m);
        this.statsWaiters.delete(m.id);
        return;
      case 'tuning':
        this.tuningWaiters.get(m.id)?.(m.json);
        this.tuningWaiters.delete(m.id);
        return;
      case 'ready':
        return;
      default:
        this.onOther(msg as { kind: string } & Record<string, unknown>);
    }
  }

  /** Starts the sim on a map (canonical bytes, or `jj.map.v1` JSON) with a seed. Resolves when the worker is ready.
   *  `extra`: init options only the test chunk's worker reads. */
  start(opts: InitOptions, extra: Record<string, unknown> = {}): Promise<void> {
    return new Promise((resolve) => {
      const prev = this.worker.onmessage;
      this.worker.onmessage = (e: MessageEvent<FromWorker>) => {
        if (e.data.kind === 'ready') {
          this.worker.onmessage = prev;
          resolve();
        } else this.receive(e.data);
      };
      this.send({ ...extra, kind: 'init', ...opts });
    });
  }

  input(input: SimInput): void {
    this.send({ kind: 'input', input });
  }

  /** Visibility and renderer health; the host wires `visibilitychange` and context loss to this. */
  lifecycle(visible: boolean, renderOk = true): void {
    this.send({ kind: 'lifecycle', visible, renderOk });
  }

  /** Follows the page's visibility (hidden → the `host-hidden` pause). */
  followVisibility(doc: Document = document): void {
    doc.addEventListener('visibilitychange', () => this.lifecycle(doc.visibilityState === 'visible'));
  }

  /** Gives a snapshot's buffer back to the worker's pool. */
  release(s: Snapshot): void {
    this.send({ kind: 'return', buf: s.buf }, [s.buf]);
  }

  /** Each local source's host-applied input age so far (P1-C05; the receipt row and the input drawer read it). */
  inputStats(): Promise<InputStat[]> {
    return this.stats().then((m) => m.sources);
  }

  /** Each controller state batch's stamps through the host: off the channel, into the worker, applied (P1-FL17). */
  netStamps(): Promise<NetStamp[]> {
    return this.stats().then((m) => m.net);
  }

  private stats(): Promise<{ sources: InputStat[]; net: NetStamp[] }> {
    const id = this.nextStats++;
    return new Promise((resolve) => {
      this.statsWaiters.set(id, resolve);
      this.send({ kind: 'inputStats', id });
    });
  }

  /** The vehicle tuning as the sim holds it now, and the last refusal (the owner tuning menu, br-2sdu.1). */
  tuning(): Promise<{ tuning: Record<string, unknown>; error: string | null; vehicle?: string; vehicles?: string[] }> {
    const id = this.nextStats++;
    return new Promise((resolve) => {
      this.tuningWaiters.set(id, (json) => resolve(JSON.parse(json)));
      this.send({ kind: 'tuning', id });
    });
  }

  /** The pause reasons the host shows, plus `fault` if the worker broke. */
  pauseReasons(): PauseReason[] {
    const reasons = pauseReasons(this.mask);
    if (this.fault && !reasons.includes('fault')) reasons.push('fault');
    return reasons;
  }
}

/** One `SimEvent` as serde JSON: `{"CameraSet":{"seat":3,"car":2,"camera":"FirstPerson"}}`. */
export type SimEventJson = Record<string, Record<string, unknown>>;

/** The worker's room view (`Host::room_json`, P1-G01). */
/** br-qw28: the next track, as voted between rounds. */
export type NextTrack = 'rematch' | 'new' | 'surprise';

export interface RoomView {
  phase: 'Lobby' | 'Preparing' | 'Countdown' | 'Running' | 'Finalising' | 'Intermission' | 'Disbanded';
  remainingMs: number | null;
  round: number | null;
  /** The race's laps while one runs, else the next race's. */
  laps: number;
  /** Council review round 3: no laps were chosen (Auto), the track's length class decides; and the next race's laps once
   *  its track is ready (null until then). */
  lapsAuto?: boolean;
  nextLaps?: number | null;
  /** Once the first car finishes: ms until the finish window closes the race (null before, and once it is over). */
  raceEndsInMs?: number | null;
  /** br-654o.2.14: a car is home but none a player drove, so no finish window is open: the first player home opens it. */
  raceWaitsForPlayer?: boolean;
  catchUp?: boolean;
  /** P1-G06: this round's mode, the next round's (the lobby's choice), the host's derby and intermission lengths (ms), and
   *  a derby round's game time left (ms; null outside a derby). */
  mode?: 'race' | 'derby';
  nextMode?: 'race' | 'derby';
  derbyMs?: number;
  intermissionMs?: number;
  derbyLeftMs?: number | null;
  /** br-qw28: between rounds: the results hold, the vote (tallies, the leader, the host's pick, the result) and the flyover. */
  between?: {
    active: boolean;
    resultsLeftMs: number | null;
    voteOpen: boolean;
    voteLeftMs: number | null;
    votes: { rematch: number; new: number; surprise: number };
    bySeat: Record<string, NextTrack>;
    leading: NextTrack;
    hostChoice: NextTrack | null;
    decided: NextTrack | null;
    flyoverLeftMs: number | null;
    flyoverMs: number;
    resultsMs: number;
    voteMs: number;
  };
  freeDrive: boolean;
  /** The roster's vehicle ids in the host's table order: a snapshot car's vehicle (flags bits 16-31) indexes this (R123). */
  vehicles?: string[];
  /** Round preparation (P1-M08a, the R90 readout): main prepares maps, the pending job and its seed, whether a map is waiting for the next Countdown, stale `MapReady`s dropped, and the last validator verdict. */
  preparation?: { external: boolean; pending: { id: number; seed: number } | null; prepared: boolean; staleDropped: number; verdict: string; /** br-m1xe: the round on now's seed and recipe, and the kept track chosen for the next. */ current?: number | null; currentRecipe?: string | null; favourite?: { seed: number; recipe: string } | null };
  armed: boolean;
  seats: Array<{ /** P1-S10: the seat's derby standing while a derby round is on. */ derby?: { points: number; rank: number; /** br-bhkz.2: health zones in percent (front, back, left doors, right doors, weakest wheel; 255 none) and the latest scoring hit. */ health?: number[]; hit?: { seq: number; points: number; what: number } } | null; seat: number; number: number; name: string; rgb: [number, number, number]; colourIndex: number; ready: boolean; /** The car picked in the controller's lobby (a roster id) and whether its picker is still open. */ vehicle?: string | null; choosing?: boolean; presence: string; local: boolean; /** P1-C14: the host pad, wheel or key cluster (its source id) that holds this seat; null for a joined controller. */ localSource?: number | null; /** The transport endpoint (not for host pads). */ endpoint?: string | null; car: number | null; laps: number | null; position: number | null; finished: boolean; /** R119: ms this seat's pad has been unplugged (null while plugged); the seat is held, nothing expires it. */ unpluggedMs?: number | null; /** br-m1xe: this round's lap times (ms). */ lapMs?: number[]; /** R125: the seat's learner assist, 0 Off, 1 Some, 2 Lots (an L-plate shows on its tile while it is not 0). */ assist?: number; /** The seat's first-drive prompt (C06), while one is showing. */ prompt?: { step: number; of: number; done: string[] } | null; /** P1-C10: practising in its own world (`car` is then its practice car), and its round car if it has one (on the autopilot meanwhile). */ practice?: boolean; roundCar?: number | null; /** P1-W01: the seat's held items (front is what a flick uses). */ inventory?: ItemInventory | null; /** The autopilot holds this seat's car (idle, menu open, dropped out). */ autopilot?: boolean }>;
  results: ResultRow[] | null;
  /** br-8h3u.14: the host's bots (any number): each one's skill (0 Easy, 1 Normal, 2 Hard), learner level (0 Off, 1 Some,
   *  2 Lots: an L-plater) and race position (null outside a round); and the last race's bot rows (no points). Council review
   *  round 3: a bot is addressed by its `id`; `slot` is its car among this round's bot cars (null if not racing now), and
   *  `botCars` lists this round's bot cars in slot order, a bot removed mid-round included. A results row's `index` is a slot. */
  bots?: number;
  botList?: Array<{ id: number; skill: number; assist: number; position: number | null; slot?: number | null; /** br-654o.4.2: the number its car wears this round, or would on the next grid. */ number?: number | null }>;
  botCars?: Array<{ id: number; /** The bot's car this round (br-bhkz.2: a wreck's `wreckBy` names a car). */ car?: number; /** br-654o.4.2: the number the car wears, fixed when the grid was built. */ number?: number | null; position: number | null }>;
  botResults?: Array<{ index: number; /** The number its car wore (br-654o.4.2). */ number?: number; place: number; timeMs: number | null }>;
  standings: Array<{ seat: number; place: number; points: number; wins: number }>;
}

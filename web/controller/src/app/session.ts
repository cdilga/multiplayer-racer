// The controller's session (P1-C02 sending, P1-C03 join/claim/resume): one endpoint, one WebRTC link (N05), the
// `jj-wasm-input` facade (N06) for StateBatches and Actions, and the §11 controller states. UI-free: the view renders
// `Session.phase` and calls the methods; tests drive it through `window.__jjController`.
//
// Identity (§5.5): the endpoint id and secret live in localStorage, namespaced by realm and room, so a reload or a
// tab that comes back gets the same seat (`Hello{resume: secret}`); rooms reported ended/not-found are pruned. Storage
// that throws still plays, with `persisted = false` for the honest note.
import { underBase } from '../../../shared/src/base';
import type { ItemEvent, ItemInventory, ItemUseRefusal } from '../../../shared/src/items';
import { ApiError, ControllerLink, type LinkState, type TransportOptions } from '../../../shared/transport';
import init, * as wasm from '../pkg/jj_wasm_input.js';
import { LAUNCH_SHOWN_MS, type LaunchOutcome } from '../../../shared/src/launch';
import { TAKEDOWN_SHOWN_MS } from '../../../shared/src/takedown';
import { FINAL_LAP_WORDS, placeWords, type RaceCallWords } from '../../../shared/src/race';
import type { ResultRow } from '../../../shared/src/results';
import { stickEventAt } from './sticks';

export type Phase =
  | 'finding'
  | 'no-such-room'
  | 'room-ended'
  | 'preview-expired'
  | 'connecting'
  | 'finding-relay'
  | 'no-route'
  | 'ready-to-join'
  | 'joining'
  | 'playing'
  | 'reconnecting'
  | 'host-gone'
  | 'host-paused'
  | 'another-tab'
  | 'update-needed';

export interface You {
  seat: number;
  number: number;
  rgb: [number, number, number];
  source: number;
}

export interface Hud {
  position: number | null;
  lap: [number, number] | null;
  boost: number;
  pause: string | null;
  /** P1-S10/G06: this seat's derby standing while a derby round is on (raw points × 2, rank, whole seconds left), and
   *  br-bhkz.2: its car's health zones (percent: front, back, left doors, right doors, weakest wheel; 255 none) and its
   *  latest scoring hit (its count, points × 2 so far, and what it was: shared/src/derby.ts). */
  derby: { half_points: number; rank: number; left_s: number; health: number[]; hit_seq: number; hit_half_points: number; hit_what: number } | null;
  /** br-8h3u.18: the car missed a gate; the way back to it (1/256ths of a turn clockwise from straight ahead). */
  missed: number | null;
  /** br-654o.2.5: how far the next car is, in metres along the course: the car ahead (by the number it wears), or for
   *  the leader the car behind (`ahead` false). */
  gap: { m: number; number: number; ahead: boolean } | null;
  /** br-654o.2.9: whole seconds until the round ends, once a player's finish has opened the finish window or the
   *  race's hard limit is a minute off (null before). */
  endsInS: number | null;
  /** br-654o.2.14: a car is home but none a player drove (bots, an untouched phone's car), so no clock is running: the
   *  first player home starts it. */
  waitsForPlayer: boolean;
}

interface Stored {
  endpointId: string;
  secret: string;
  requestId: number;
  seated: boolean;
}

/** `jj-wasm-input`'s neutralise reasons (Rust consts, not exported to JS). */
const WHY_HIDDEN = 1;
const WHY_DISCONNECTED = 2;

/** The send loop's period: the scheduler decides what's due (60 Hz on change, 20 Hz refresh, prompt neutral). */
const POLL_MS = 8;
/** Sent batches kept for the latency stages (a diagnostic window, not a gameplay count). */
const LATENCY_KEPT = 4096;
/** Reconnecting for this long without the room answering `available` means the host has gone (§11). */
const HOST_GONE_MS = 120_000;
/** With the relay unavailable and the link still down this long, the card says the network can't reach the host. */
const RELAY_GIVE_UP_MS = 8_000;

let wasmReady: Promise<unknown> | null = null;
export function loadInput(): Promise<unknown> {
  wasmReady ??= init();
  return wasmReady;
}

function storage(): Storage | null {
  try {
    const s = window.localStorage;
    s.setItem('jj.probe', '1');
    s.removeItem('jj.probe');
    return s;
  } catch {
    return null;
  }
}

/** Phases that end a hub's connection for every source on it. */
const FATAL: ReadonlySet<Phase> = new Set<Phase>(['no-such-room', 'room-ended', 'preview-expired', 'no-route', 'host-gone', 'another-tab', 'update-needed']);

/** A state batch is a 7-byte header then 13-byte records, each starting with its source's u16 (jj-protocol `state`). */
const BATCH_HEADER = 7;
const RECORD_LEN = 13;

export interface Stick {
  x: number;
  y: number;
  touch: boolean;
}

/** br-qw28: the next track, as voted between rounds. */
export type NextTrack = 'rematch' | 'new' | 'surprise';
const toNext = (w: string | null): NextTrack | null => (w === 'Rematch' ? 'rematch' : w === 'NewTrack' ? 'new' : w === 'Surprise' ? 'surprise' : null);

export class Session {
  phase: Phase = 'finding';
  code = '';
  realm = 'dev';
  build = 'dev';
  you: You | null = null;
  hud: Hud | null = null;
  roomPhase: string | null = null;
  /** P1-C10: this seat is practising in its own world (the host says so; Join the race ends it). */
  practising = false;
  /** The round loop as the host reports it (P1-G01): this seat's Ready, the countdown or intermission timer, results. */
  isReady = false;
  countdownMs: number | null = null;
  countdownAt = 0;
  /** The host removed this player (P1-G07): the join card says so until they join again. */
  removed = false;
  /** br-654o.4: when this visit's player pressed Join (this page's clock); null for a seat that came back by itself (a
   *  reload, a resume). The newcomer's first lines ("You're in…") go by it. */
  claimedAt: number | null = null;
  /** The room's phase when that Join was seated, as the host said it with the seat (its first RoomState carrying `you`
   *  after the Join), and when that arrived: 'Racing' is a newcomer dropped into a running round. Never what this page
   *  knew at the tap: a phone with no seat hears the room's phase once, in reply to its Hello, so a quick tap beats it
   *  (null: CI runs 30713 and 30731) and a Join card left open outlives it (opened in the Lobby, pressed mid-race). */
  seatedIn: string | null = null;
  seatedAt: number | null = null;
  /** G03's idle cue: when it arrived (null once the player steers) and the autopilot's delay after it. */
  idleCueAt: number | null = null;
  idleCueMs = 0;
  /** R127 gated start: how this seat's launch went, shown for LAUNCH_SHOWN_MS (the TV pops the same over the car). */
  launchOutcome: { outcome: LaunchOutcome; at: number } | null = null;
  /** R134 (P1-FL19): when this phone's car last took another down (its boost filled), for the banner. */
  takedownAt: number | null = null;
  /** br-qw28: between rounds, the vote (time left when it arrived, the tally, mine, the result) and the TV's flyover. */
  between: { voteLeftMs: number | null; votes: [number, number, number]; mine: NextTrack | null; decided: NextTrack | null; flyoverLeftMs: number | null; at: number } | null = null;
  takedowns = 0;
  results: ResultRow[] | null = null;
  /** br-654o.2.2: this seat's car crossed the line: its place among every car and its time, as the TV tile says them. */
  finish: { place: number; timeMs: number; /** br-654o.2.13: the host's autopilot drove most of the race. */ autopilot: boolean } | null = null;
  /** br-654o.2.2: when the vote for the next track opens (this page's clock), while the results hold. */
  voteOpensAt: number | null = null;
  persisted = true;
  /** The hub's per-source identity (C08): a source is its own endpoint, so it has its own stored seat and tab fence. */
  slot = '';
  name = '';
  private rawLink: ControllerLink | null = null;
  /** The WebRTC link: a hub source rides its carrier's (one connection, many seats: C08). */
  get link(): ControllerLink | null {
    return this.parent ? this.parent.link : this.rawLink;
  }
  /** A hub source: the session whose connection carries this source's commands (wrapped `ForSource`) and input. */
  private parent: Session | null = null;
  private via = 0;
  /** Sources riding this session's connection, by source handle (any number). */
  private readonly kids = new Map<number, Session>();
  /** One endpoint for all the sources riding this connection, so their records share batches (fair batching, R80). */
  private shared: wasm.WasmEndpoint | null = null;
  /** The connection said Hello (sources attach and claim after it). */
  helloed = false;
  /** Counters for tests and the debug readout. */
  /** `dropped`: commands sent while the cmd channel wasn't open, which never left the phone (br-b2sv). */
  stats = { batches: 0, stateBytes: 0, actions: 0, cmds: 0, records: 0, dropped: 0 };
  onChange: () => void = () => {};
  /** A text note from the host page (br-1s9h: the TV took its picture for this phone's feedback). Not gameplay. */
  onText: (text: string) => void = () => {};
  onIdentify: () => void = () => {};
  /** Every stick sample (the tutorial listens). */
  onSticks: (drive: Stick, action: Stick) => void = () => {};
  /** A discrete action fired (wheelie, OI!, cone): the tutorial listens. */
  onAction: (kind: number) => void = () => {};
  inventory: ItemInventory = { front: null, back: null };
  itemUseRefusal: ItemUseRefusal | null = null;
  lastItemEvent: ItemEvent | null = null;
  /** Every reliable event is delivered to W05's presentation; lastItemEvent is only the current probe fact. */
  onItemEvent: (event: ItemEvent) => void = () => {};
  /** The seat's car was hit (`HostCmd::Rumble`). */
  onRumble: (ms: number) => void = () => {};
  /** br-654o.2: a race call from the host (the final lap, a place won or lost, the lead): the view toasts it and buzzes.
   *  `raceCalls` keeps the newest 50 for the probe. */
  onRaceCall: (words: RaceCallWords) => void = () => {};
  raceCalls: RaceCallWords[] = [];

  private endpoint: wasm.WasmEndpoint | null = null;
  /** The host's last `InputProfile` (owner tuning menu): whether the endpoint accepted it, and when it arrived. */
  private inputProfileApplied: boolean | null = null;
  private inputProfileAt: number | null = null;
  private srcIdx = -1;
  private stored: Stored | null = null;
  private store = storage();
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  private lostAt = 0;
  private relayTimer: ReturnType<typeof setInterval> | undefined;
  private relayGaveUpAt = 0;
  /** Cuts the wait for `/version` short when the network comes back. */
  private wakeVersion: (() => void) | undefined;
  private drive: Stick = { x: 0, y: 0, touch: false };
  private action: Stick = { x: 0, y: 0, touch: false };
  private tabs: BroadcastChannel | null = null;
  private readonly tabId = Math.random().toString(36).slice(2);

  constructor(private readonly opts: TransportOptions = {}) {}

  private set(p: Phase): void {
    if (this.phase === p) return;
    this.phase = p;
    this.onChange();
    if (FATAL.has(p)) for (const k of [...this.kids.values()]) k.set(p);
  }

  private key(): string {
    return `jj.ctl.${this.realm}.${this.code}${this.slot ? `.${this.slot}` : ''}`;
  }

  private save(): void {
    if (!this.stored) return;
    try {
      this.store?.setItem(this.key(), JSON.stringify(this.stored));
    } catch {
      this.persisted = false;
    }
  }

  private forget(): void {
    try {
      this.store?.removeItem(this.key());
    } catch {
      // Nothing kept.
    }
  }

  /** Joins the room by code: identity from storage (or new), then connect. Opening a URL never claims a seat. */
  async start(code: string): Promise<void> {
    this.code = code.toUpperCase();
    this.set('finding');
    await loadInput();
    window.addEventListener('online', this.onOnline);
    window.addEventListener('pageshow', this.onOnline);
    // The realm names this seat's stored identity: a page reloaded before its network is back waits for it rather than
    // looking under the default realm and claiming a new seat.
    for (let wait = 500; ; wait = Math.min(wait * 2, 5_000)) {
      let r: Response;
      try {
        r = await fetch(underBase('version'), { cache: 'no-store' });
      } catch {
        this.set('connecting');
        await new Promise<void>((resolve) => {
          const t = setTimeout(() => this.wakeVersion?.(), wait);
          this.wakeVersion = () => {
            clearTimeout(t);
            this.wakeVersion = undefined;
            resolve();
          };
        });
        continue;
      }
      try {
        const v = (await r.json()) as { build: string; realm: string };
        this.realm = v.realm;
        this.build = v.build;
      } catch {
        // Defaults stand; the server will say what it needs.
      }
      break;
    }
    this.persisted = this.store !== null;
    try {
      this.carChoice = this.store?.getItem(`jj.car.${this.realm}`) ?? '';
    } catch {
      this.carChoice = '';
    }
    try {
      const raw = this.store?.getItem(this.key());
      if (raw) this.stored = JSON.parse(raw) as Stored;
    } catch {
      this.stored = null;
    }
    this.name = this.loadName();
    this.claimTab();
    const link = new ControllerLink(
      {
        onState: (s) => this.onLink(s),
        onOpen: () => this.hello(),
        onMessage: (ch, data) => this.onMessage(ch, data),
        onText: (text) => this.onText(text),
      },
      this.opts,
      this.stored ? { endpointId: this.stored.endpointId, secret: this.stored.secret } : undefined,
    );
    this.rawLink = link;
    this.stored ??= { endpointId: link.endpointId, secret: link.secret, requestId: 1 + Math.floor(Math.random() * 1e9), seated: false };
    this.save();
    document.addEventListener('visibilitychange', this.onVisibility);
    try {
      // A dead network says nothing about the room: keep trying (shown as connecting) until the server answers.
      await link.joinRetrying(this.code, () => {
        if (this.rawLink === link) this.set(this.you ? 'reconnecting' : 'connecting');
      });
    } catch (e) {
      const msg = (e as Error).message;
      if (msg === 'stopped' || this.rawLink !== link) return;
      if (msg === 'room-ended') return this.ended();
      if (e instanceof ApiError && (e.status === 410 || e.reason === 'preview-expired')) return this.set('preview-expired');
      if (msg === 'room-not-found') {
        if (this.stored.seated) this.set('host-gone');
        else this.set('no-such-room');
        this.forget();
        return;
      }
      this.set('no-route');
    }
    this.pollTimer = setInterval(() => this.poll(), POLL_MS);
    this.watchRelay();
  }

  /** §11 "Finding a relay…" while the link asks for a relay credential, and "Can't reach the host" once it has none to try and
   *  the link still isn't up (the relay said no: 503). A link that connects after all carries straight on. */
  private watchRelay(): void {
    clearInterval(this.relayTimer);
    this.relayGaveUpAt = 0;
    this.relayTimer = setInterval(() => {
      const link = this.link;
      if (!link || this.you || this.phase === 'ready-to-join' || this.phase === 'joining' || this.phase === 'playing') return;
      const r = (link.inspect().relayFallback ?? {}) as { state?: string };
      if (r.state === 'finding') this.set('finding-relay');
      else if (r.state === 'unavailable' && link.state !== 'connected') {
        this.relayGaveUpAt ||= Date.now();
        if (Date.now() - this.relayGaveUpAt > RELAY_GIVE_UP_MS) this.set('no-route');
      }
    }, 400);
  }

  private onLink(s: LinkState): void {
    for (const k of [...this.kids.values()]) k.onLink(s);
    if (s === 'connecting' && !this.you) this.set('connecting');
    else if (s === 'restarting' || s === 'rebuilding') {
      this.lostAt ||= Date.now();
      if (this.you) this.set('reconnecting');
      if (this.endpoint && this.srcIdx >= 0) this.endpoint.neutralise(this.srcIdx, WHY_DISCONNECTED);
      if (!this.parent && s === 'restarting') this.helloed = false;
    } else if (s === 'ended') this.ended();
    if (s === 'connected') this.lostAt = 0;
    if (this.lostAt && Date.now() - this.lostAt > HOST_GONE_MS) this.set('host-gone');
  }

  private ended(): void {
    const kids = [...this.kids.values()];
    this.forget();
    this.stop();
    this.set('room-ended');
    for (const k of kids) k.ended();
  }

  private send(ch: 'state' | 'cmd', bytes: Uint8Array): void {
    if (this.parent) {
      // A hub source's commands travel wrapped with its source; its input rides the carrier's shared batches.
      if (ch === 'state') return;
      const wrapped = wasm.encodeForSource(this.via, bytes);
      if (wrapped.length) this.parent.send('cmd', wrapped);
      this.stats.cmds += 1;
      return;
    }
    const c = this.link?.channels?.[ch];
    if (!c || c.readyState !== 'open') {
      if (ch === 'cmd') this.stats.dropped += 1;
      return;
    }
    c.send(bytes as Uint8Array<ArrayBuffer>);
    if (ch === 'cmd') this.stats.cmds += 1;
  }

  /** A text note to the host page on the reliable channel (br-1s9h); false when the link isn't up. The sim never sees it. */
  sendText(text: string): boolean {
    const c = this.link?.channels?.cmd;
    if (!c || c.readyState !== 'open') return false;
    c.send(text);
    return true;
  }

  /** Every (re)connection starts with Hello; a seated controller gets its seat back, a new one waits for Join. */
  private hello(): void {
    if (!this.stored) return;
    this.send('cmd', wasm.encodeHello(this.build, this.stored.endpointId, this.stored.secret));
    this.helloed = true;
    if (this.stored.seated) {
      // Hello{resume} brings the seat back; Welcome confirms it.
      this.set(this.you ? 'reconnecting' : 'joining');
    } else this.set('ready-to-join');
    for (const k of [...this.kids.values()]) k.afterHello();
  }

  /** A hub source's own phase once its carrier's connection has said Hello. */
  private afterHello(): void {
    if (this.stored?.seated) this.set(this.you ? 'reconnecting' : 'joining');
    else this.set('ready-to-join');
  }

  /**
   * Makes this session one source of `parent`'s connection (the hub, C08): the parent's endpoint identity and link carry
   * it, its commands go wrapped `ForSource{source}`, and its seat is its own (claim, identify, ready, leave, dropout).
   * The parent must have started (`start`) so its identity is known; the source keeps its own `seated` memory per room.
   */
  attach(parent: Session, source: number): void {
    this.parent = parent;
    this.via = source;
    this.slot = `src${source}`;
    this.code = parent.code;
    this.realm = parent.realm;
    this.build = parent.build;
    this.persisted = this.store !== null;
    let mine: Partial<Stored> = {};
    try {
      const raw = this.store?.getItem(this.key());
      if (raw) mine = JSON.parse(raw) as Partial<Stored>;
    } catch {
      mine = {};
    }
    this.stored = {
      endpointId: parent.stored?.endpointId ?? '',
      secret: parent.stored?.secret ?? '',
      requestId: mine.requestId ?? 1 + Math.floor(Math.random() * 1e9),
      seated: mine.seated ?? false,
    };
    this.save();
    // The source picks its own car (council review 2026-11-15: it inherited the carrier's, or none): `Sources` sends it.
    this.carChoice = '';
    parent.kids.set(source, this);
    if (parent.helloed) this.afterHello();
    else this.set('connecting');
  }

  /** The endpoint every attached source samples into (created on the first use). */
  private sharedEndpoint(): wasm.WasmEndpoint {
    this.shared ??= new wasm.WasmEndpoint();
    return this.shared;
  }

  /** P1-C10: Practice (`on`) or Join the race (`!on`). The host answers with `Practice{on}`; meanwhile the phone shows it. */
  practice(on: boolean): void {
    this.practising = on;
    this.send('cmd', wasm.encodePractice(on));
    this.onChange();
  }

  /** P1-C10, the join screen while a round runs: Practice first, then the claim, so the seat it gets practises and never
   *  drops into the round first. */
  claimPractising(name: string): void {
    if (!this.stored) return;
    this.practising = true;
    this.send('cmd', wasm.encodePractice(true));
    this.claim(name);
  }

  /** Join the race: Claim with a stable request id (a lost reply retried gives one seat). */
  claim(name: string): void {
    if (!this.stored) return;
    this.removed = false;
    this.claimedAt = performance.now();
    this.seatedIn = this.seatedAt = null;
    this.name = name;
    // A hub source's name ("Davo's pad") is not this device's name: only the page's own player remembers its name.
    if (!this.parent) this.saveName(name);
    this.set('joining');
    this.send('cmd', wasm.encodeClaim(this.stored.requestId, name));
  }

  private onMessage(ch: 'state' | 'cmd', data: ArrayBuffer): void {
    const bytes = new Uint8Array(data);
    if (ch === 'state') {
      const j = wasm.decodeHud(bytes);
      if (!j) return;
      const h = (JSON.parse(j) as { hud: { position: number | null; lap: [number, number] | null; boost: number; pause: string | null; derby?: Hud['derby']; missed?: number | null; gap?: Hud['gap']; ends_in_s?: number | null; waits_for_player?: boolean } }).hud;
      this.hud = { position: h.position, lap: h.lap, boost: h.boost, pause: h.pause, derby: h.derby ?? null, missed: h.missed ?? null, gap: h.gap ?? null, endsInS: h.ends_in_s ?? null, waitsForPlayer: !!h.waits_for_player };
      // Every reason the host holds the race shows on the phone (council review 2026-11-15: only a hidden host tab
      // did, so a menu pause left players jabbing live-looking sticks at a frozen car). The card stays up through the
      // host's resume countdown (no HUD rides it) and clears with the first HUD of the running race.
      // A lost TV picture (RenderLost) is brief and the phone stays usable meanwhile (Identify from Settings still reaches
      // the seat: c06-identify-menu), so it keeps the playing screen.
      if (h.pause && h.pause !== 'RenderLost' && this.you) this.set('host-paused');
      else if (this.phase === 'host-paused') this.set('playing');
      this.onChange();
      return;
    }
    const j = wasm.decodeHostCmd(bytes);
    if (!j) return;
    const cmd = JSON.parse(j) as Record<string, unknown> | string;
    // A reply for one source of this connection goes to that source's session; the rest are this session's own.
    if (typeof cmd === 'object' && 'ForSource' in cmd) {
      const f = cmd.ForSource as { source: number; cmd: Record<string, unknown> | string };
      this.kids.get(f.source)?.handleCmd(f.cmd);
      return;
    }
    this.handleCmd(cmd);
  }

  private handleCmd(cmd: Record<string, unknown> | string): void {
    if (cmd === 'Ended') return this.ended();
    if (cmd === 'Removed') {
      // P1-G07: the host removed this player. The seat is gone; joining again is a new claim.
      this.removed = true;
      this.you = null;
      if (this.stored) this.stored.seated = false;
      this.save();
      this.set('ready-to-join');
      this.onChange();
      return;
    }
    if (typeof cmd !== 'object') return;
    if ('Practice' in cmd) {
      this.practising = (cmd.Practice as { on: boolean }).on;
      this.onChange();
      return;
    }
    if ('Inventory' in cmd) {
      this.inventory = cmd.Inventory as ItemInventory;
      this.onChange();
      return;
    }
    if ('RaceCall' in cmd) {
      const c = cmd.RaceCall as 'FinalLap' | { Place: { place: number; was: number; other: number | null } };
      const words = c === 'FinalLap' ? FINAL_LAP_WORDS : placeWords(c.Place.place, c.Place.was, c.Place.other, true);
      this.raceCalls.push(words);
      if (this.raceCalls.length > 50) this.raceCalls.shift();
      this.onRaceCall(words);
      return;
    }
    if ('ItemEvent' in cmd) {
      this.lastItemEvent = cmd.ItemEvent as ItemEvent;
      this.onItemEvent(this.lastItemEvent);
      this.onChange();
      return;
    }
    if ('ActionResult' in cmd) {
      const { outcome } = cmd.ActionResult as { outcome: string | { Rejected?: { reason: string | { Item?: { reason: ItemUseRefusal } } }; Applied?: { tick: number } } };
      if (typeof outcome === 'object' && outcome.Rejected && typeof outcome.Rejected.reason === 'object' && outcome.Rejected.reason.Item) {
        this.itemUseRefusal = outcome.Rejected.reason.Item.reason;
      } else if (typeof outcome === 'object' && outcome.Applied) this.itemUseRefusal = null;
      this.onChange();
      return;
    }
    if ('InputProfile' in cmd) {
      // The owner tuning menu changed the input thresholds (br-2sdu.2): every source of this connection reads them from
      // its next sample. Endpoint-wide, so it reaches the hub's shared endpoint as well as this session's own.
      const json = JSON.stringify(cmd.InputProfile);
      this.inputProfileApplied = (this.endpoint?.setInputProfile(json) ?? true) && (this.shared?.setInputProfile(json) ?? true);
      this.inputProfileAt = performance.now();
      this.onChange();
      return;
    }
    if ('Welcome' in cmd) {
      const w = cmd.Welcome as { seat: number; number: number; colour: { rgb: [number, number, number] }; source: number };
      this.you = { seat: w.seat, number: w.number, rgb: w.colour.rgb, source: w.source };
      this.stored!.seated = true;
      this.save();
      if (this.parent) {
        // A hub source samples into its carrier's shared endpoint, added once (a re-welcome keeps its place).
        this.endpoint = this.parent.sharedEndpoint();
        if (this.srcIdx < 0) this.srcIdx = this.endpoint.addSource(w.source);
      } else {
        this.endpoint?.free();
        this.endpoint = new wasm.WasmEndpoint();
        this.inputProfileApplied = null; // a new endpoint reads the shipped thresholds until the host sends a tuned profile
        this.srcIdx = this.endpoint.addSource(w.source);
      }
      this.endpoint.setClassic(this.srcIdx, this.classicLayout);
      this.set('playing');
      if (this.carChoice) this.send('cmd', wasm.encodePick(this.carChoice, this.pickOpen));
      if (this.camDistance !== 'host') this.sendCameraDistance();
      if (this.assistLevel !== 'off') this.sendAssist();
      this.onChange();
    } else if ('ClaimRejected' in cmd) {
      const r = (cmd.ClaimRejected as { reason: string }).reason;
      if (r === 'Build') {
        this.set('update-needed');
        if (!sessionStorage.getItem('jj.reloaded')) {
          sessionStorage.setItem('jj.reloaded', '1');
          location.reload();
        }
      } else if (r === 'Ended') this.ended();
      else this.set('ready-to-join');
    } else if ('Between' in cmd) {
      const b = cmd.Between as { vote_left_ms: number | null; votes: [number, number, number]; mine: string | null; decided: string | null; flyover_left_ms: number | null; results_left_ms: number | null };
      this.voteOpensAt = b.results_left_ms != null && b.vote_left_ms == null && b.decided == null ? performance.now() + b.results_left_ms : null;
      const open = b.vote_left_ms != null || b.flyover_left_ms != null || b.decided != null;
      this.between = open
        ? { voteLeftMs: b.vote_left_ms, votes: b.votes, mine: toNext(b.mine), decided: toNext(b.decided), flyoverLeftMs: b.flyover_left_ms, at: performance.now() }
        : null;
      this.onChange();
    } else if ('Finished' in cmd) {
      const f = cmd.Finished as { place: number; time_ms: number; autopilot?: boolean };
      this.finish = { place: f.place, timeMs: f.time_ms, autopilot: !!f.autopilot };
      this.onChange();
    } else if ('Rumble' in cmd) {
      this.onRumble((cmd.Rumble as { ms: number }).ms);
    } else if ('Takedown' in cmd) {
      this.takedownAt = performance.now();
      this.takedowns += 1;
      this.onChange();
      setTimeout(() => this.onChange(), TAKEDOWN_SHOWN_MS + 50);
    } else if ('StartLaunch' in cmd) {
      this.launchOutcome = { outcome: (cmd.StartLaunch as { outcome: LaunchOutcome }).outcome, at: performance.now() };
      this.onChange();
      // Repaint when it expires so the banner returns to the round's own line.
      setTimeout(() => this.onChange(), LAUNCH_SHOWN_MS + 50);
    } else if ('IdleCue' in cmd) {
      // G03: no deliberate input while racing; the autopilot takes over unless the player steers.
      this.idleCueAt = performance.now();
      this.idleCueMs = (cmd.IdleCue as { autopilot_in_ms: number }).autopilot_in_ms;
      this.onChange();
    } else if ('RoomState' in cmd) {
      const rs = cmd.RoomState as {
        phase: string;
        you: { ready: boolean } | null;
        countdown_ms: number | null;
        results: ResultRow[] | null;
      };
      this.roomPhase = rs.phase;
      if (rs.you && this.claimedAt !== null && this.seatedAt === null) {
        this.seatedIn = rs.phase;
        this.seatedAt = performance.now();
      }
      if (rs.phase === 'Countdown' || rs.phase === 'Lobby') this.finish = null;
      if (rs.phase !== 'Results') this.voteOpensAt = null;
      if (rs.phase !== 'Racing') this.idleCueAt = null;
      // Practice is for while a round runs: the next countdown (or the Lobby) ends it on the host too.
      if (rs.phase === 'Countdown' || rs.phase === 'Lobby') this.practising = false;
      this.isReady = rs.you?.ready ?? false;
      this.countdownMs = rs.countdown_ms;
      this.countdownAt = performance.now();
      this.results = rs.results;
      this.onChange();
    }
  }

  /** Stick input at input-event rate (shaped −1..1; y down is positive, as the screen). */
  setSticks(drive: Stick, action: Stick): void {
    this.drive = { ...drive };
    this.action = { ...action };
    // Sample and send now rather than at the next poll (P1-FL17): the scheduler still paces sends, the poll still covers
    // refreshes and gated changes.
    if (this.endpoint && this.srcIdx >= 0) {
      this.sample();
      this.flush(this.endpoint, false);
    }
    this.onSticks(drive, action);
    if (this.idleCueAt !== null && Math.max(Math.hypot(drive.x, drive.y), Math.hypot(action.x, action.y)) > 0.3) {
      // Deliberate input: the host hands the car back (if the autopilot had it), so the cue goes.
      this.idleCueAt = null;
      this.onChange();
    }
    this.sample();
  }

  /** Sent state batches with the touch each carries (P1-FL17): the controller's stages of thumb-to-screen latency. */
  latency: Array<{ seq: number; sentAt: number; touchAt: number | null }> = [];
  private lastStampedTouch = 0;

  private lastDetectedAction: { kind: number; preloadMs: number; at: number; atSourceSeq: number } | null = null;

  private sample(): void {
    if (!this.endpoint || this.srcIdx < 0) return;
    const q = (v: number) => wasm.quantise(v);
    // The wire's drive Y is up-positive (throttle); the screen's is down-positive.
    const actions = this.endpoint.sample(
      this.srcIdx,
      q(this.drive.x),
      q(-this.drive.y),
      q(this.action.x),
      q(-this.action.y),
      this.drive.touch,
      this.action.touch,
      performance.now(),
    );
    for (const a of actions) {
      this.lastDetectedAction = { kind: a.kindTag, preloadMs: a.preloadMs, at: performance.now(), atSourceSeq: a.atSourceSeq };
      const r = this.you;
      this.send('cmd', wasm.encodeAction(a.id, r?.source ?? 0, a.kindTag, a.preloadMs, 0, 0, a.atSourceSeq));
      this.stats.actions += 1;
      this.onAction(a.kindTag);
      a.free();
    }
  }

  private poll(): void {
    // The link can retry for ever without changing state (a host that vanished): the liveness check runs here too.
    if (this.lostAt && this.phase === 'reconnecting' && Date.now() - this.lostAt > HOST_GONE_MS) this.set('host-gone');
    if (this.endpoint && this.srcIdx >= 0) this.sample();
    this.flush(this.endpoint, false);
    this.flush(this.shared, true);
  }

  /** Sends what the scheduler says is due; a hub's batches are counted to the sources whose records are in them. */
  private flush(endpoint: wasm.WasmEndpoint | null, hub: boolean): void {
    const flush = endpoint?.poll(performance.now());
    if (!flush) return;
    for (let i = 0; i < flush.batchCount; i++) {
      const b = flush.batch(i);
      this.send('state', b);
      // P1-FL17: the batch's wrapping seq (header bytes 2-3), when it left, and the newest touch it carries.
      const sentAt = performance.timeOrigin + performance.now();
      this.latency.push({ seq: b[2]! | (b[3]! << 8), sentAt, touchAt: stickEventAt > this.lastStampedTouch ? stickEventAt : null });
      this.lastStampedTouch = Math.max(this.lastStampedTouch, stickEventAt);
      if (this.latency.length > LATENCY_KEPT) this.latency.splice(0, this.latency.length - LATENCY_KEPT);
      this.stats.batches += 1;
      this.stats.stateBytes += b.byteLength;
      if (!hub) continue;
      for (let at = BATCH_HEADER; at + RECORD_LEN <= b.byteLength; at += RECORD_LEN) {
        const k = this.kids.get(b[at]! | (b[at + 1]! << 8));
        if (k) {
          k.stats.stateBytes += RECORD_LEN;
          k.stats.records += 1;
        }
      }
      for (const k of this.kids.values()) k.stats.batches += 1;
    }
    flush.free();
  }

  identify(): void {
    this.send('cmd', wasm.encodeIdentify());
    this.onIdentify();
  }

  setCamera(firstPerson: boolean): void {
    this.send('cmd', wasm.encodeSetCamera(firstPerson));
  }

  recover(): void {
    this.send('cmd', wasm.encodeRecover());
  }

  /** A menu (Help) opened or closed: the host's autopilot drives while it's open (G03). */
  menu(open: boolean): void {
    this.send('cmd', wasm.encodeMenu(open));
  }

  /** A source that went away (an unplugged pad, C08): neutral at once, and the host's autopilot takes the seat; `false` brings it back. */
  unavailable(on: boolean): void {
    if (!this.endpoint || this.srcIdx < 0) return;
    if (on) this.endpoint.neutralise(this.srcIdx, WHY_DISCONNECTED);
    else this.endpoint.resume(this.srcIdx);
  }

  /** The lobby's car pick goes to the host: a roster id, and whether the picker is still open (the TV says "Choosing car…"). */
  pick(vehicle: string, open: boolean): void {
    this.pickOpen = open;
    this.carChoice = vehicle;
    this.send('cmd', wasm.encodePick(vehicle, open));
  }

  /** A new name for this seat (`SetName`): a hub source follows its carrier's name ("Davo's pad"). */
  setName(name: string): void {
    this.name = name;
    this.send('cmd', wasm.encodeSetName(name));
  }

  /** br-qw28: my vote for the next track (a later one replaces it). */
  vote(choice: NextTrack): void {
    if (this.between) this.between.mine = choice;
    this.send('cmd', wasm.encodeVote(choice === 'new' ? 1 : choice === 'surprise' ? 2 : 0));
    this.onChange();
  }

  /** br-qw28: any press skips the TV's flyover of the next track. */
  skipFlyover(): void {
    this.send('cmd', wasm.encodeReady(true));
  }

  /** The first-drive prompts are wanted (the card opened, or a newcomer joined a race) or over (skipped, finished). */
  tutorial(on: boolean): void {
    this.send('cmd', wasm.encodeTutorial(on));
  }

  /** Sit out (the settings sheet, C07): the seat steps out of the next round and the car is parked. */
  sitOut(): void {
    this.send('cmd', wasm.encodeSitOut());
  }

  /** The old one-stick layout is a personal setting (C07): every record then says so and the host reads the sticks that way. */
  private classicLayout = false;
  get classic(): boolean {
    return this.classicLayout;
  }
  set classic(on: boolean) {
    this.classicLayout = on;
    if (this.endpoint && this.srcIdx >= 0) this.endpoint.setClassic(this.srcIdx, on);
  }

  /** A state opener's fixed cooldown (#state=…&cool=0.6); null on a real connection. */
  launchCooldownFixture: number | null = null;

  /** How much of the wheelie launch's cooldown is left, 0 (ready) to 1 (just launched): the ring on the left stick's knob. */
  launchCooldown(): number {
    if (this.launchCooldownFixture !== null) return this.launchCooldownFixture;
    if (!this.endpoint || this.srcIdx < 0 || this.classicLayout) return 0;
    return this.endpoint.launchCooldown(this.srcIdx, performance.now());
  }

  /** The player's camera-distance preference (C07). There is no wire message for it yet: the value is kept for the host. */
  private camDistance: 'near' | 'host' | 'far' = 'host';
  get cameraDistance(): 'near' | 'host' | 'far' {
    return this.camDistance;
  }
  /** Changing it tells the host at once (`SetCameraDistance`); a (re)welcome sends it again. */
  set cameraDistance(d: 'near' | 'host' | 'far') {
    if (d === this.camDistance) return;
    this.camDistance = d;
    if (this.you) this.sendCameraDistance();
  }
  private sendCameraDistance(): void {
    this.send('cmd', wasm.encodeSetCameraDistance(this.camDistance === 'near' ? 1 : this.camDistance === 'far' ? 2 : 0));
  }
  /** The player's learner assist (R125): Off, Some or Lots. Changing it tells the host at once (`SetAssist`); a (re)welcome sends it again. */
  private assistLevel: 'off' | 'some' | 'lots' = 'off';
  get assist(): 'off' | 'some' | 'lots' {
    return this.assistLevel;
  }
  set assist(a: 'off' | 'some' | 'lots') {
    if (a === this.assistLevel) return;
    this.assistLevel = a;
    if (this.you) this.sendAssist();
  }
  private sendAssist(): void {
    this.send('cmd', wasm.encodeSetAssist(this.assistLevel === 'some' ? 1 : this.assistLevel === 'lots' ? 2 : 0));
  }
  /** The car the player picked in the lobby (an id from roster.json); a per-device preference, not on the wire yet. */
  carChoice = '';
  private pickOpen = false;

  ready(on: boolean): void {
    this.send('cmd', wasm.encodeReady(on));
  }

  leave(): void {
    this.send('cmd', wasm.encodeLeave());
    this.forget();
    this.stop();
    this.you = null;
    this.set('room-ended');
  }

  /** The network came back (or a bfcache page was shown): retry a waiting join now rather than at the end of its backoff. */
  private onOnline = (): void => {
    this.wakeVersion?.();
    if (!this.parent) this.link?.resume();
  };

  private onVisibility = (): void => {
    for (const k of [...this.kids.values()]) k.onVisibility();
    if (this.endpoint && this.srcIdx >= 0) {
      if (document.visibilityState === 'hidden') this.endpoint.neutralise(this.srcIdx, WHY_HIDDEN);
      else this.endpoint.resume(this.srcIdx);
    }
    // The connection is the carrier's (R119): a laptop that carries only pads and keys, with no touch seat of its own,
    // retries it the moment its page is shown again too. A source riding a carrier leaves that to the carrier.
    if (!this.parent && document.visibilityState !== 'hidden') this.link?.resume();
  };

  /** One tab per seat (§11): a newer tab for the same room fences this one; "Use this one" takes it back. */
  private claimTab(): void {
    try {
      this.tabs?.close();
      this.tabs = new BroadcastChannel(`jj.tab.${this.realm}.${this.code}${this.slot ? `.${this.slot}` : ''}`);
      this.tabs.onmessage = (e: MessageEvent<{ tab: string }>) => {
        if (e.data.tab === this.tabId || this.phase === 'another-tab') return;
        this.stop();
        this.set('another-tab');
      };
      this.tabs.postMessage({ tab: this.tabId });
    } catch {
      // No BroadcastChannel: the host's resume fencing still holds.
    }
  }

  /** "Use this one": take the seat back in this tab. */
  async takeOver(): Promise<void> {
    this.you = null;
    await this.start(this.code);
  }

  stop(): void {
    if (this.parent) {
      // A hub source leaves its carrier; the connection stays up for the others.
      if (this.parent.kids.get(this.via) === this) this.parent.kids.delete(this.via);
      this.parent = null;
      return;
    }
    clearInterval(this.pollTimer);
    clearInterval(this.relayTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('online', this.onOnline);
    window.removeEventListener('pageshow', this.onOnline);
    this.rawLink?.end();
    this.rawLink = null;
  }

  private loadName(): string {
    try {
      return this.store?.getItem(`jj.name.${this.realm}`) ?? '';
    } catch {
      return '';
    }
  }

  private saveName(name: string): void {
    try {
      this.store?.setItem(`jj.name.${this.realm}`, name);
    } catch {
      this.persisted = false;
    }
  }

  inspect(): Record<string, unknown> {
    return {
      phase: this.phase,
      code: this.code,
      you: this.you,
      hud: this.hud,
      inventory: { ...this.inventory },
      itemUseRefusal: this.itemUseRefusal,
      lastItemEvent: this.lastItemEvent,
      raceCalls: this.raceCalls.slice(),
      roomPhase: this.roomPhase,
      seatedIn: this.seatedIn,
      practising: this.practising,
      ready: this.isReady,
      countdownMs: this.countdownMs,
      results: this.results,
      finish: this.finish,
      persisted: this.persisted,
      cameraDistance: this.cameraDistance,
      assist: this.assist,
      carChoice: this.carChoice,
      sticks: { drive: { ...this.drive }, action: { ...this.action } },
      stats: { ...this.stats },
      link: this.link?.inspect() ?? null,
      source: this.parent ? this.via : null,
      kids: [...this.kids.keys()],
      inputProfile: this.endpoint
        ? { tuned: this.inputProfileApplied !== null, accepted: this.inputProfileApplied, at: this.inputProfileAt, profile: JSON.parse(this.endpoint.inputProfileJson()) as unknown }
        : null,
      inputAgeMs: this.endpoint && this.srcIdx >= 0 ? this.endpoint.sampleAgeMs(this.srcIdx, performance.now()) : null,
      launchOutcome: this.launchOutcome?.outcome ?? null,
      takedowns: this.takedowns,
      launch: { preloading: this.endpoint && this.srcIdx >= 0 ? this.endpoint.wheeliePreload(this.srcIdx) : false, cooldown: this.launchCooldown(), lastDetectedAction: this.lastDetectedAction },
      drive: this.endpoint && this.srcIdx >= 0 ? { steer: this.endpoint.driveSteer(this.srcIdx), throttle: this.endpoint.driveThrottle(this.srcIdx), brake: this.endpoint.driveBrake(this.srcIdx) } : null,
    };
  }
}

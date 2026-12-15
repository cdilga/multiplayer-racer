// The sim worker's loop (P1-S02), shared by the shipped worker (sim.worker.ts) and the test chunk's
// (../testing/testing.worker.ts), which runs the `testing` build of jj-wasm-host and plugs its extra messages in.
// - The worker owns the 120 Hz clock: a short timer loop hands `performance.now()` to the sim, which steps whole ticks
//   from its own accumulator. Rendering never changes the simulation.
// - Snapshots go out in pooled transferable buffers. With no free buffer it skips the publish: physics never blocks,
//   and events (sent separately) are never dropped.
// - A panic or unrecoverable WASM error is the `fault` pause reason: the loop stops and main is told.
// Worker-scope code, typechecked by ./tsconfig.json once scripts/build-host-wasm.sh has built the pkg.
import { JournalTap, type TapSim } from '../clips/tap';
import { PAUSE_BITS, type FromWorker, type InitOptions, type InputStat, type NetStamp, type SimInput, type ToWorker } from './messages';

/** How many recent input ages a local source keeps. */
const AGES_KEPT = 2048;
/** The latest controller batch stamps kept for the latency stages (a diagnostic window, not a gameplay count). */
const NET_STAMPS_KEPT = 4096;
/** Now on the clock main and the worker share (their `performance.now()` origins differ). */
const shared = () => performance.timeOrigin + performance.now();

/** The sim object both jj-wasm-host builds export (the testing build's has more methods). */
export interface Sim {
  handle(msg: Uint8Array): void;
  advance(nowMs: number): number;
  next_message(): Uint8Array | undefined;
  snapshot_size(): number;
  write_snapshot(buf: Uint8Array): number;
  tick(): number;
  pause_mask(): number;
  countdown_ms(): number;
  state_hash(): string;
  room_json(): string;
  /** The vehicle tuning for the owner tuning menu: `{ tuning, error }` (br-2sdu.1). */
  tuning_json(): string;
  /** What the journal gained since the last call (bug clips, P1-F07): JSON. */
  journal_poll(hash: boolean): string;
}

/** The module a jj-wasm-host build's wasm-bindgen output exports. */
export interface WasmHost<S extends Sim> {
  default(): Promise<unknown>;
  HostSim: new (init: Uint8Array) => S;
  canonical_map(json: string): Uint8Array;
  encode_init(mapBytes: Uint8Array, seed: number): Uint8Array;
  encode_vehicles(listJson: string): Uint8Array;
  encode_lifecycle(visible: boolean, renderOk: boolean): Uint8Array;
  encode_local_source(source: number, dx: number, dy: number, ax: number, ay: number, buttons: number, seq: number): Uint8Array;
  encode_net_bytes(endpoint: string, state: boolean, bytes: Uint8Array): Uint8Array;
  encode_peer_gone(endpoint: string): Uint8Array;
  encode_ui(command: number, ui: string, on: boolean): Uint8Array;
  encode_map_ready(preparation: number, mapBytes: Uint8Array): Uint8Array;
  /** The controller message in a drained `SimToMain`, if it is one (routed to the transport by main). */
  outbound_of(message: Uint8Array): { endpoint: string; state: boolean; bytes: Uint8Array; free(): void } | undefined;
  /** A drained `Events` batch as JSON, for main. */
  events_json(message: Uint8Array): string | undefined;
}

/** What the test chunk's worker adds. */
export interface Extension<S extends Sim> {
  /** Encodes an input the shipped worker doesn't know (test-side controller frames). */
  encode?(input: unknown): Uint8Array | undefined;
  /** Describes drained messages as text, when `describe` is on. */
  describe?(bytes: Uint8Array): string[];
  /** Runs once the sim exists, with the whole init message (test options included). */
  init?(worker: SimWorker<S>, init: Record<string, unknown>): void;
  /** Handles a message the shipped worker doesn't know; returns whether it did. */
  message?(worker: SimWorker<S>, msg: { kind: string } & Record<string, unknown>): boolean;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;
const LOOP_MS = 2;
/** While paused (and no resume countdown runs) nothing steps, so the loop only drains joins and menu input. */
const PAUSED_LOOP_MS = 25;

export class SimWorker<S extends Sim> {
  sim: S | null = null;
  faulted = false;
  describe = false;
  published = 0;
  skipped = 0;
  lastTick = 0;
  private started = false;
  /** The journal stream for bug clips (P1-F07): main keeps every piece, so a clip survives a fault. */
  tap = new JournalTap();
  private pool: ArrayBuffer[] = [];
  private uiCommand = 1;
  private lastPause = '';
  /** Paused with no resume countdown: the loop slows to `PAUSED_LOOP_MS`. */
  private idle = false;
  /** Local sources' latest unapplied sample time, and their recent host-applied input ages (P1-C05). */
  private pending = new Map<number, number>();
  private ages = new Map<number, number[]>();
  /** Controller state batches received since the last tick boundary, then their stamps once applied (P1-FL17). */
  private netPending: Array<Omit<NetStamp, 'appliedAt' | 'tick'>> = [];
  private net: NetStamp[] = [];
  /** Per local source: samples and encoded bytes (the `LocalSource` message each sample becomes, P1-C05.2). */
  private wire = new Map<number, { samples: number; bytes: number }>();

  constructor(
    readonly wasm: WasmHost<S>,
    readonly ext: Extension<S> = {},
  ) {
    scope.onmessage = (e: MessageEvent<ToWorker | ({ kind: string } & Record<string, unknown>)>) => void this.receive(e.data);
  }

  post(msg: FromWorker | ({ kind: string } & Record<string, unknown>), transfer: Transferable[] = []): void {
    scope.postMessage(msg, transfer);
  }

  encode(input: SimInput): Uint8Array {
    const w = this.wasm;
    switch (input.type) {
      case 'local': {
        const [dx, dy, ax, ay] = input.axes;
        return w.encode_local_source(input.source, dx, dy, ax, ay, input.buttons ?? 0, input.seq ?? 0);
      }
      case 'net':
        return w.encode_net_bytes(input.endpoint, input.channel === 'state', input.bytes);
      case 'net-gone':
        return w.encode_peer_gone(input.endpoint);
      case 'ui':
        return w.encode_ui(this.uiCommand++, input.ui, input.on ?? false);
      case 'map-ready':
        return w.encode_map_ready(input.preparation, input.bytes);
      default: {
        const bytes = this.ext.encode?.(input);
        if (!bytes) throw new Error(`unknown input type ${(input as { type: string }).type}`);
        return bytes;
      }
    }
  }

  fault(e: unknown): void {
    this.faulted = true;
    this.post({ kind: 'fault', message: e instanceof Error ? `${e.name}: ${e.message}` : String(e) });
    this.post({ kind: 'pause', mask: PAUSE_BITS.fault, countdownMs: 0 });
  }

  /** Runs `f` against the sim; a throw (a Rust panic surfaces as a RuntimeError) is a fault. */
  guard(f: (s: S) => void): void {
    if (!this.sim || this.faulted) return;
    try {
      f(this.sim);
    } catch (e) {
      this.fault(e);
    }
  }

  private lastRoom = '';
  private lastRoomAt = 0;
  /** The room view for main (lobby, countdown, results), sent when it changes, at most ~7 times a second (P1-G01). */
  private postRoom(s: S): void {
    const now = performance.now();
    if (now - this.lastRoomAt < 150) return;
    const room = s.room_json();
    if (room === this.lastRoom) return;
    this.lastRoom = room;
    this.lastRoomAt = now;
    this.post({ kind: 'room', json: room });
  }

  /** Streams what the journal gained to main when the sim has moved enough (a few bytes most of the time). Never throws. */
  pump(opts: { force?: boolean; hash?: boolean } = {}): void {
    if (!this.sim || this.faulted) return;
    const m = this.tap.poll(this.sim as unknown as TapSim, opts);
    if (m) this.post(m as unknown as { kind: string } & Record<string, unknown>);
  }

  private drain(s: S): void {
    this.postRoom(s);
    const list: Uint8Array[] = [];
    for (let m = s.next_message(); m !== undefined; m = s.next_message()) {
      // Controller-bound bytes go straight to main's transport; everything else in order as messages.
      const o = this.wasm.outbound_of(m);
      if (o) {
        const bytes = o.bytes;
        this.post({ kind: 'outbound', endpoint: o.endpoint, channel: o.state ? 'state' : 'cmd', bytes }, [bytes.buffer as ArrayBuffer]);
        o.free();
        if (!this.describe) continue;
      }
      const ev = this.wasm.events_json(m);
      if (ev) this.post({ kind: 'events', json: ev });
      list.push(m);
    }
    if (!list.length) return;
    const lines = this.describe && this.ext.describe ? list.flatMap((m) => this.ext.describe!(m)) : undefined;
    this.post({ kind: 'messages', list, lines }, list.map((b) => b.buffer as ArrayBuffer));
  }

  private publish(s: S): void {
    const need = s.snapshot_size();
    if (this.pool.length === 0) {
      this.skipped++;
      return;
    }
    let i = this.pool.findIndex((b) => b.byteLength >= need);
    if (i < 0) {
      // Every free buffer is too small (more cars or debris than before): grow one, keep the pool size.
      this.pool.shift();
      this.pool.push(new ArrayBuffer(need * 2));
      i = this.pool.length - 1;
    }
    const buf = this.pool.splice(i, 1)[0]!;
    const bytes = s.write_snapshot(new Uint8Array(buf));
    this.published++;
    this.post({ kind: 'snapshot', buf, bytes, tick: s.tick() }, [buf]);
  }

  /** Tells main when the pause mask or the countdown's whole second changes: no snapshots flow while paused. */
  private pauseState(s: S): void {
    const mask = s.pause_mask();
    const countdownMs = s.countdown_ms();
    this.idle = mask !== 0 && countdownMs === 0;
    const key = `${mask}:${Math.ceil(countdownMs / 1000)}`;
    if (key === this.lastPause) return;
    this.lastPause = key;
    this.post({ kind: 'pause', mask, countdownMs });
  }

  /** Forgets the recorded input ages (a held, test-stepped sim applies samples at the test's pace, not the host's). */
  clearInputAges(): void {
    this.ages.clear();
  }

  /** The tick boundary just applied every pending local sample: record how old each was. */
  private applied(firstTick: number): void {
    const now = shared();
    for (const n of this.netPending) this.net.push({ ...n, appliedAt: now, tick: firstTick });
    this.netPending.length = 0;
    if (this.net.length > NET_STAMPS_KEPT) this.net.splice(0, this.net.length - NET_STAMPS_KEPT);
    if (this.pending.size === 0) return;
    for (const [source, at] of this.pending) {
      const list = this.ages.get(source) ?? [];
      list.push(now - at);
      if (list.length > AGES_KEPT) list.shift();
      this.ages.set(source, list);
    }
    this.pending.clear();
  }

  private inputStats(): InputStat[] {
    return [...this.ages].map(([source, list]) => {
      const sorted = [...list].sort((a, b) => a - b);
      const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
      const w = this.wire.get(source);
      return { source, samples: list.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), lastMs: list.at(-1) ?? 0, sent: w?.samples ?? 0, bytesPerSample: w ? w.bytes / w.samples : 0 };
    });
  }

  /** After the sim moved outside the clock (the test surface's step): drain and publish now, so main sees it. */
  flush(stepped: boolean): void {
    this.guard((s) => {
      const before = this.lastTick;
      this.lastTick = s.tick();
      this.drain(s);
      this.pauseState(s);
      if (stepped) {
        this.applied(before + 1);
        this.publish(s);
      }
    });
    this.pump();
  }

  private loop(): void {
    this.guard((s) => {
      const stepped = s.advance(performance.now());
      this.lastTick = s.tick();
      const before = this.lastTick - stepped;
      this.drain(s);
      this.pauseState(s);
      if (stepped > 0) {
        this.applied(before + 1);
        this.publish(s);
      }
    });
    this.pump();
    if (!this.faulted) setTimeout(() => this.loop(), this.idle ? PAUSED_LOOP_MS : LOOP_MS);
  }

  private async receive(msg: ToWorker | ({ kind: string } & Record<string, unknown>)): Promise<void> {
    switch (msg.kind) {
      case 'init': {
        const init = msg as { kind: 'init' } & InitOptions & Record<string, unknown>;
        await this.wasm.default();
        try {
          const map = init.mapBytes ?? this.wasm.canonical_map(init.mapJson ?? '');
          this.sim = new this.wasm.HostSim(this.wasm.encode_init(map, init.seed));
          if (init.vehicles?.length) this.sim.handle(this.wasm.encode_vehicles(JSON.stringify(init.vehicles)));
          this.tap = new JournalTap((init as { clipEveryTicks?: number }).clipEveryTicks ?? 12, (init as { clipHashEvery?: number }).clipHashEvery ?? 600);
          this.ext.init?.(this, init);
        } catch (err) {
          this.fault(err);
          return;
        }
        const size = Math.max(64 * 1024, this.sim.snapshot_size() * 2);
        for (let k = 0; k < (init.poolSize ?? 3); k++) this.pool.push(new ArrayBuffer(size));
        this.post({ kind: 'ready' });
        if (!this.started) {
          this.started = true;
          this.loop();
        }
        return;
      }
      case 'input': {
        const { input } = msg as { input: SimInput };
        if (input.type === 'local' && input.sampledAt !== undefined) this.pending.set(input.source, input.sampledAt);
        // Main's answer to a preparation always gets a room view back, even one that reads as the last one sent did.
        // Main learns that a preparation failed for good from the view (procgen/prepare.ts), and after a Retry on a fast
        // host both attempts fail between two views and leave the room exactly as it was: the "No track this time"
        // screen went on Retry and never came back (CI 30535, m08a on an eris slot; a starved host hid it).
        if (input.type === 'map-ready') this.lastRoom = '';
        // A controller's state batch: its wrapping seq is bytes 2-3 of the batch header (jj-protocol state.rs).
        if (input.type === 'net' && input.channel === 'state' && input.arrivedAt !== undefined && input.bytes.length >= 4) {
          this.netPending.push({ endpoint: input.endpoint, seq: input.bytes[2]! | (input.bytes[3]! << 8), arrivedAt: input.arrivedAt, receivedAt: shared() });
        }
        this.guard((s) => {
          const bytes = this.encode(input);
          if (input.type === 'local') {
            const w = this.wire.get(input.source) ?? { samples: 0, bytes: 0 };
            w.samples += 1;
            w.bytes += bytes.length;
            this.wire.set(input.source, w);
          }
          s.handle(bytes);
        });
        return;
      }
      case 'inputStats':
        this.post({ kind: 'inputStats', id: (msg as { id: number }).id, sources: this.inputStats(), net: this.net.slice() });
        return;
      case 'tuning':
        this.post({ kind: 'tuning', id: (msg as { id: number }).id, json: this.sim?.tuning_json() ?? '{}' });
        return;
      case 'lifecycle': {
        const { visible, renderOk } = msg as { visible: boolean; renderOk: boolean };
        this.guard((s) => s.handle(this.wasm.encode_lifecycle(visible, renderOk)));
        return;
      }
      case 'journalPoll': {
        // A clip is being saved: the journal up to now, with a state hash, then the ack (main waits for it).
        const { id, hash } = msg as unknown as { id: number; hash: boolean };
        this.pump({ force: true, hash });
        this.post({ kind: 'journalAck', id });
        return;
      }
      case 'tapStats':
        this.post({ kind: 'tapStats', id: (msg as unknown as { id: number }).id, stats: this.tap.stats });
        return;
      case 'return':
        this.pool.push((msg as { buf: ArrayBuffer }).buf);
        return;
      default:
        this.ext.message?.(this, msg);
    }
  }
}

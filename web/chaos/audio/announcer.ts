// The announcer: the shared Stevo voice, rendered to ./voice (lines.tsv is the script). One line at a
// time; while one plays, only the most important newcomer waits.
import type { Mix } from '../../host/src/audio/mix';

const clips = import.meta.glob('./voice/*.ogg', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
/** The same kind of call is at least this far apart, ms. */
const AGAIN = 9000;
const STALE = 2500;

export class Announcer {
  private buffers = new Map<string, AudioBuffer[]>();
  private last = new Map<string, number>();
  private turn = new Map<string, number>();
  private busy = false;
  private waiting: { moment: string; priority: number; at: number } | null = null;
  private quietSince = 0;
  readonly said: string[] = [];

  constructor(private mix: Mix) {}

  async load() {
    const loads = await Promise.allSettled(Object.entries(clips).map(async ([path, url]) => {
      const moment = path.slice(path.lastIndexOf('/') + 1).replace(/-\d+\.ogg$/, '');
      const buffer = await this.mix.ctx!.decodeAudioData(await (await fetch(url)).arrayBuffer());
      const list = this.buffers.get(moment) ?? [];
      list.push(buffer);
      this.buffers.set(moment, list);
    }));
    const failed = loads.filter(load => load.status === 'rejected').length;
    if (failed) console.warn(`announcer: ${failed} lines did not load`);
  }

  call(moment: string, priority: number) {
    const now = performance.now();
    const list = this.buffers.get(moment);
    if (!list || !this.mix.live || now - (this.last.get(moment) ?? -Infinity) < AGAIN) return;
    if (this.busy) {
      if (priority > (this.waiting?.priority ?? 0)) this.waiting = { moment, priority, at: now };
      return;
    }
    // Small things only get called when it has been quiet for a while.
    if (priority < 6 && now - this.quietSince < 1800) return;
    const turn = this.turn.get(moment) ?? Math.floor(Math.random() * list.length);
    this.turn.set(moment, turn + 1);
    this.last.set(moment, now);
    this.busy = true;
    this.said.push(moment);
    if (this.said.length > 100) this.said.shift();
    const source = this.mix.ctx!.createBufferSource();
    source.buffer = list[turn % list.length]!;
    source.connect(this.mix.bus('voice')!);
    const duck = this.mix.duck();
    source.addEventListener('ended', () => {
      this.mix.unduck(duck);
      this.busy = false;
      this.quietSince = performance.now();
      const next = this.waiting;
      this.waiting = null;
      if (next && this.quietSince - next.at < STALE) this.call(next.moment, Math.max(4, next.priority));
    });
    source.start();
  }
}

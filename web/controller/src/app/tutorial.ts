// Tutorial-lite (P1-C06), ported from the POC phone mock's coach (art/ui/poc/phone/phone.js, POC1-20, R101): a big
// central card in the Lobby (there's no warm-up drive, R110), one step at a time, each ticking off when the player does
// the gesture: steer, brake/reverse, boost, OI!, cone, wheelie. Skip is one tap and remembered for this player;
// Help shows it again. It only coaches: it never pauses anyone, blocks Ready or holds a race.
import { controlsPage } from '../../../shared/ui';
import clusterMap from '../../../host/src/input/clusters.json';
import wheelMap from '../../../host/src/input/wheels.json';
import type { ButtonInput, Controls } from './prefs-data';
import type { Stick } from './session';

/** What the Controls page reads (P1-C14): the host's key clusters and wheel profiles, so the page never drifts from the mapping. */
export let controlsData = {
  clusters: clusterMap.clusters as Parameters<typeof controlsPage>[0]['clusters'],
  wheels: (wheelMap.profiles as Array<{ label: string; buttons: Record<string, number> }>).map((p) => ({ label: p.label, buttons: p.buttons })),
};
/** Test seam: swap the data and the page follows. */
export const setControlsData = (d: typeof controlsData): void => {
  controlsData = d;
};

type Goals = Record<string, boolean>;
interface Step {
  title: string;
  text: string;
  goals: Array<[string, string]>;
  /** Buttons layout: the inputs the step needs a button for. */
  input?: ButtonInput[];
  /** The stick the step asks for: it lights up while the step shows (owner playtest 2026-12-19: the card hid the stick). */
  zone?: 'drive' | 'action';
  stick?: (kind: 'drive' | 'action', v: Stick, g: Goals) => void;
  action?: (kind: number, g: Goals) => void;
}

/** `jj-wasm-input` action kinds (KIND_*). */
const WHEELIE = 0;
const OI = 1;
const CONE = 2;

/** The default layout (R116): the right stick steers and flicks; the left stick drives and launches (the boost). */
export const STEPS: Step[] = [
  { title: 'Steer', text: 'Push the right stick right, then left.', zone: 'action', goals: [['right', 'Right'], ['left', 'Left']], stick: (k, v, g) => {
    if (k === 'action' && v.x > 0.7) g.right = true;
    if (k === 'action' && v.x < -0.7) g.left = true;
  } },
  { title: 'Go and stop', text: 'Push the left stick up to drive, then pull it back to brake.', zone: 'drive', goals: [['go', 'Go'], ['stop', 'Brake']], stick: (k, v, g) => {
    if (k === 'drive' && v.y < -0.7) g.go = true;
    if (k === 'drive' && g.go && v.y > 0.7) g.stop = true;
  } },
  { title: 'Launch', text: 'From a stop, pull the left stick all the way back, hold a moment, then snap it forward to launch. Nail it on GO for a flying start.', zone: 'drive', goals: [['launch', 'Launch']], action: (a, g) => {
    if (a === WHEELIE) g.launch = true;
  } },
  { title: 'OI!', text: 'Flick the right stick up: your headlights flash and everyone hears it.', zone: 'action', goals: [['oi', 'OI!']], action: (a, g) => {
    if (a === OI) g.oi = true;
  } },
  { title: 'Cone', text: 'Flick the right stick down to drop a cone behind you.', zone: 'action', goals: [['cone', 'Cone']], action: (a, g) => {
    if (a === CONE) g.cone = true;
  } },
];

/** The old one-stick layout (a personal setting): the left stick steers, the right stick's sectors boost and fire. */
export const STEPS_CLASSIC: Step[] = [
  { title: 'Steer', text: 'Push the left stick right, then left.', zone: 'drive', goals: [['right', 'Right'], ['left', 'Left']], stick: (k, v, g) => {
    if (k === 'drive' && v.x > 0.7) g.right = true;
    if (k === 'drive' && v.x < -0.7) g.left = true;
  } },
  { title: 'Go and stop', text: 'Push the left stick up to drive, then pull it back to brake and reverse.', zone: 'drive', goals: [['go', 'Go'], ['stop', 'Brake']], stick: (k, v, g) => {
    if (k === 'drive' && v.y < -0.7) g.go = true;
    if (k === 'drive' && g.go && v.y > 0.7) g.stop = true;
  } },
  { title: 'Boost', text: 'Hold the right stick to the right.', zone: 'action', goals: [['boost', 'Boost']], stick: (k, v, g) => {
    if (k === 'action' && v.x > 0.7) g.boost = true;
  } },
  { title: 'OI!', text: 'Flick the right stick up: your headlights flash and everyone hears it.', zone: 'action', goals: [['oi', 'OI!']], action: (a, g) => {
    if (a === OI) g.oi = true;
  } },
  { title: 'Cone', text: 'Flick the right stick down to drop a cone behind you.', zone: 'action', goals: [['cone', 'Cone']], action: (a, g) => {
    if (a === CONE) g.cone = true;
  } },
  { title: 'Wheelie', text: 'Pull the left stick all the way back, hold until the ring fills, then let go.', zone: 'drive', goals: [['wheelie', 'Wheelie']], action: (a, g) => {
    if (a === WHEELIE) g.wheelie = true;
  } },
];

/** The Buttons layout (R130): the steer stick steers, the buttons drive, boost and fire (the one-stick layout's inputs, so
 *  the same goals). A step for an input the player gave no button is left out. */
export const STEPS_BUTTONS: Step[] = [
  { title: 'Steer', text: 'Push the steer stick right, then left.', zone: 'drive', goals: [['right', 'Right'], ['left', 'Left']], stick: (k, v, g) => {
    if (k === 'drive' && v.x > 0.7) g.right = true;
    if (k === 'drive' && v.x < -0.7) g.left = true;
  } },
  { title: 'Go and stop', text: 'Hold Gas to drive, then hold Brake to stop and reverse.', input: ['gas', 'brake'], goals: [['go', 'Go'], ['stop', 'Brake']], stick: (k, v, g) => {
    if (k === 'drive' && v.y < -0.7) g.go = true;
    if (k === 'drive' && g.go && v.y > 0.7) g.stop = true;
  } },
  { title: 'Boost', text: 'Hold Boost.', input: ['boost'], goals: [['boost', 'Boost']], stick: (k, v, g) => {
    if (k === 'action' && v.x > 0.7) g.boost = true;
  } },
  { title: 'OI!', text: 'Tap Fire: your headlights flash and everyone hears it.', input: ['fire'], goals: [['oi', 'OI!']], action: (a, g) => {
    if (a === OI) g.oi = true;
  } },
  { title: 'Cone', text: 'Tap Drop to leave a cone behind you.', input: ['drop'], goals: [['cone', 'Cone']], action: (a, g) => {
    if (a === CONE) g.cone = true;
  } },
  { title: 'Launch', text: 'From a stop, hold Brake until the ring fills, then let go.', input: ['brake'], goals: [['wheelie', 'Launch']], action: (a, g) => {
    if (a === WHEELIE) g.wheelie = true;
  } },
];

const KEY = 'jj.tutorial';

function remembered(): boolean {
  try {
    return localStorage.getItem(KEY) === 'done';
  } catch {
    return false;
  }
}

function remember(): void {
  try {
    localStorage.setItem(KEY, 'done');
  } catch {
    // Storage denied: it simply shows again next visit.
  }
}

export class Tutorial {
  step = 0;
  goals: Goals = {};
  done: number[] = [];
  card: HTMLElement | null = null;
  private advancing = false;

  /** Whether a newcomer should see it (not skipped or finished before). */
  static wanted(): boolean {
    return !remembered();
  }

  /** `onOpen(open)` fires when the card opens or closes: it's the controller's menu (G03's `Menu{open}`). */
  constructor(
    private readonly area: HTMLElement,
    private readonly onOpen: (open: boolean) => void = () => {},
    /** The menu's Identify entry (R99): the same flash as the tools row's button. */
    private readonly onIdentify: () => void = () => {},
    /** Prompts are wanted (`true`: the card opened or repeats) or over (`false`: skipped or finished): the host's tile follows. */
    private readonly onWanted: (on: boolean) => void = () => {},
    /** The player's layout (two sticks, the old one-stick or Buttons): the card teaches that one. */
    private readonly layout: () => Controls = () => 'dual',
    /** R125: offer learner help after teaching the controls; the player chooses their level in Settings. */
    private readonly onDrivingHelp: () => void = () => {},
  ) {}

  /** The Buttons layout's inputs that have a button: a step needing one the player left off isn't shown. */
  buttons: () => readonly ButtonInput[] = () => [];
  /** P1-C10: whether Help offers Practice (a round is racing), and what choosing it does. */
  practiceOffer: () => boolean = () => false;
  onPractice: () => void = () => {};

  private get steps(): Step[] {
    const c = this.layout();
    if (c === 'buttons') {
      const have = this.buttons();
      return STEPS_BUTTONS.filter((s) => !s.input || s.input.every((k) => have.includes(k)));
    }
    return c === 'classic' ? STEPS_CLASSIC : STEPS;
  }

  show(from = 0): void {
    this.step = from;
    this.goals = {};
    this.controls = false;
    const was = this.open;
    this.card?.remove();
    this.card = document.createElement('div');
    this.card.className = 'panel coach';
    this.card.dataset.overlay = 'coach';
    this.area.classList.add('coaching');
    this.area.append(this.card);
    this.render();
    if (!was) this.onOpen(true);
    this.onWanted(true);
  }

  /** Closes the card. `interrupted`: the race is starting, so it got out of the way; that is neither a skip nor a finish,
   *  so it is not remembered and the host's prompts carry on over the car. */
  close(finished: boolean, interrupted = false): void {
    const was = this.open;
    this.card?.remove();
    this.card = null;
    this.area.classList.remove('coaching');
    delete this.area.dataset.coachZone;
    if (!interrupted) {
      remember();
      this.onWanted(false);
    }
    if (was) this.onOpen(false);
    void finished;
  }

  get open(): boolean {
    return this.card !== null;
  }

  /** Help's Controls page (P1-C14): one card per source kind, one tap from the steps and one tap back. */
  private controls = false;

  private render(won = false): void {
    if (!this.card) return;
    const identify = `<button class="btn quiet-ink" data-act="menu-identify" aria-label="Identify: flash my number on the TV">Identify</button>`;
    if (this.controls || this.step >= this.steps.length) delete this.area.dataset.coachZone;
    if (this.controls) {
      this.card.dataset.page = 'controls';
      this.card.innerHTML = `<div class="coach-top"><span class="tag"><span>Controls</span></span><button class="btn quiet-ink" data-act="back">Back to Help</button></div><div class="coach-controls">${controlsPage(controlsData, { compact: true })}</div>`;
      this.card.querySelector('[data-act=back]')!.addEventListener('click', () => {
        this.controls = false;
        this.render();
      });
      return;
    }
    delete this.card.dataset.page;
    // P1-C10: while a round races, Help offers the player's own practice course (the card closes; it isn't a skip).
    const controlsBtn = `${this.practiceOffer() ? '<button class="btn quiet-ink" data-act="practice" aria-label="Practice: drive my own course while the race goes on">Practice</button>' : ''}<button class="btn quiet-ink" data-act="controls" aria-label="Controls: every kind of controller">Controls</button>`;
    const wirePractice = () =>
      this.card?.querySelector('[data-act=practice]')?.addEventListener('click', () => {
        this.close(false, true);
        this.onPractice();
      });
    const openControls = () => {
      this.controls = true;
      this.render();
    };
    if (this.step >= this.steps.length) {
      this.card.innerHTML = `<div class="coach-top"><span class="tag"><span>Help</span></span><span>${controlsBtn}${identify}</span></div><h2 class="display italic">You're ready</h2><p>You're in Pro mode: it's all you. Want a hand? L-plater mode brakes for bends and steadies the car.</p><div class="coach-actions"><button class="btn brush" data-act="driving-help">L-plater mode</button><button class="btn primary" data-act="done">Let's race</button></div>`;
      this.card.querySelector('[data-act=driving-help]')!.addEventListener('click', () => {
        this.close(true);
        this.onDrivingHelp();
      });
      this.card.querySelector('[data-act=done]')!.addEventListener('click', () => this.close(true));
      this.card.querySelector('[data-act=menu-identify]')!.addEventListener('click', () => this.onIdentify());
      this.card.querySelector('[data-act=controls]')!.addEventListener('click', openControls);
      wirePractice();
      return;
    }
    const st = this.steps[this.step]!;
    if (st.zone) this.area.dataset.coachZone = st.zone;
    else delete this.area.dataset.coachZone;
    const goals = st.goals.map(([k, label]) => `<span class="goal${this.goals[k] || won ? ' on' : ''}">${this.goals[k] || won ? '✓ ' : ''}${label}</span>`).join('');
    const dots = this.steps.map((_, i) => `<i class="${i < this.step ? 'done' : i === this.step ? 'on' : ''}"></i>`).join('');
    this.card.innerHTML = `<div class="coach-top"><span class="tag"><span>Step ${this.step + 1} of ${this.steps.length}</span></span><span>${controlsBtn}${identify}<button class="btn quiet-ink" data-act="skip" aria-label="Skip tutorial">Skip</button></span></div>
      <h2 class="display italic">${st.title}</h2><p>${st.text}</p><div class="goals">${goals}</div>
      ${won ? '<span class="goodstrip"><span>Nice! On to the next one</span></span>' : `<div class="dots">${dots}</div>`}`;
    this.card.querySelector('[data-act=skip]')!.addEventListener('click', () => this.close(false));
    this.card.querySelector('[data-act=controls]')!.addEventListener('click', openControls);
    this.card.querySelector('[data-act=menu-identify]')!.addEventListener('click', () => this.onIdentify());
    wirePractice();
  }

  private check(): void {
    const st = this.steps[this.step];
    if (!st || this.advancing) return;
    if (!st.goals.every(([k]) => this.goals[k])) return this.render();
    this.advancing = true;
    this.done.push(this.step);
    this.render(true);
    setTimeout(() => {
      this.advancing = false;
      this.step += 1;
      this.goals = {};
      this.render();
    }, 700);
  }

  stick(kind: 'drive' | 'action', v: Stick): void {
    const st = this.steps[this.step];
    if (!this.card || !st?.stick) return;
    const before = JSON.stringify(this.goals);
    st.stick(kind, v, this.goals);
    if (JSON.stringify(this.goals) !== before) this.check();
  }

  action(kind: number): void {
    const st = this.steps[this.step];
    if (!this.card || !st?.action) return;
    const before = JSON.stringify(this.goals);
    st.action(kind, this.goals);
    if (JSON.stringify(this.goals) !== before) this.check();
  }

  inspect(): Record<string, unknown> {
    return { open: this.open, page: this.controls ? 'controls' : 'steps', step: this.step, done: [...this.done], goals: { ...this.goals } };
  }
}

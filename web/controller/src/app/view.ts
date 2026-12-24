// The controller's screens (P1-C02/C03): one card per §11 state with its next useful action, the join card (name +
// Join the race), and the driving screen (strip with your number in your colour, tools, two sticks, HUD). Class names
// follow the POC phone mock (art/ui/poc/phone/) so its accepted styling ports on top (C02.style / C03.style).
// Copy says "room", never "game" (R112).
import { HIT_SHIELD_TEXT, ITEM_INFO, fireHint, type ItemEvent, type ItemId } from '../../../shared/src/items';
import { DERBY_HIT_SHOWN_MS, DERBY_TIP_SHORT, carDiagram, derbyHitText, healthTone } from '../../../shared/src/derby';
import { LAUNCH_SHOWN_MS, LAUNCH_TEXT } from '../../../shared/src/launch';
import { TAKEDOWN_SHOWN_MS, TAKEDOWN_TEXT } from '../../../shared/src/takedown';
import { endCard, endCardShows, resultLine, newcomer } from './endcard';
import { CLOCK_WAITS_SHORT, CLOCK_WAITS_WORDS, RACE_CALL_BUZZ, RACE_CALL_CHECK_MS, RACE_CALL_RANK, RACE_CALL_SHOWN_MS, endsInWords, gapWords, isFinalLap, lapWords, launchHow, placeCallNow, racePlan, type RaceCallTone, type RaceCallWords } from '../../../shared/src/race';
import { MISSED_GATE_HINT, MISSED_GATE_TEXT, missedGateDegrees } from '../../../shared/src/missed-gate';
import { applySeatPattern, icon, paintKit, seatColor } from '../../../shared/ui';
import { mountSound } from './sound';
import { attachStick, stickZone, type StickHandle } from './sticks';
import { buttonsArea } from './buttons';
import { BUTTON_INPUTS, type ControllerPreferences } from './prefs-data';
import type { Phase, Session } from './session';
import { Tutorial } from './tutorial';
import { practiceBar, practiceOfferHtml, practiceOffered } from '../help/practice';
import './settings.css';
import './layout-short.css';
import { watchBadge } from '../sources/badge';
import { ausName } from './ausname';
import { DEADZONES, SENSITIVITIES, Tilt, applyTilt } from './tilt';
import { Preferences, SettingsSheet, shapeSticks } from './settings';
import { mountPhoneFeedback } from './feedback';
import { CarSheet, rosterOf } from './carsheet';
import { A2HS_TEXT, FullscreenControl } from './fullscreen';

/** One §11 card (art/ui/poc/phone/phone.js `CARDS`, accepted 2026-10-07): an icon (or the spinner), the title, the line under it, and
 *  the next useful actions, the first of them the primary one. Copy says "room", never "game" (R112). */
interface Card {
  spin?: boolean;
  icon?: string;
  tone?: 'warn' | 'ok';
  title: string;
  body: string;
  /** [action, label, 'quiet' for the plain button; the first of the rest is the primary one] */
  actions?: Array<[act: string, label: string, kind?: 'quiet']>;
}
const place = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
const CARDS: Partial<Record<Phase, (s: Session) => Card>> = {
  finding: (s) => ({ spin: true, title: `Finding room ${s.code}…`, body: 'Hang on, looking for the TV.', actions: [['cancel', 'Cancel']] }),
  'no-such-room': (s) => ({ icon: 'triangle-alert', title: `No room with code ${s.code}`, body: 'Check the code on the TV, or scan the QR again.', actions: [['edit', 'Edit the code'], ['scan', 'Scan again']] }),
  'room-ended': (s) => {
    const mine = s.you ? s.results?.find((r) => r.number === s.you?.number) : undefined;
    return { icon: 'flag', title: 'That room has ended', body: mine?.place ? `Cheers for playing! You finished ${place(mine.place)}.` : 'Cheers for playing!', actions: [['edit', 'Join another room']] };
  },
  'preview-expired': () => ({ icon: 'timer', title: 'This test build has expired', body: 'Preview builds last a day. The preview index has the newest one.', actions: [['index', 'Open the preview index']] }),
  connecting: () => ({ spin: true, title: 'Connecting…', body: 'Linking your controller to the TV.' }),
  'finding-relay': () => ({ spin: true, title: 'Finding a relay…', body: 'Your network is fussy. Still trying on its own.' }),
  'no-route': () => ({ icon: 'wifi-off', title: 'Can’t reach the host from this network', body: 'Try the host’s Wi-Fi, then tap Retry.', actions: [['retry', 'Retry'], ['feedback', 'Send feedback', 'quiet']] }),
  joining: () => ({ spin: true, title: 'Joining…', body: 'Saving you a number.' }),
  reconnecting: (s) => ({ spin: true, title: `Reconnecting as #${s.you?.number ?? ''}…`, body: 'Your car is on autopilot until you’re back.' }),
  'host-gone': () => ({ icon: 'triangle-alert', tone: 'warn', title: 'The host seems to have gone', body: 'Ask them for a new code. We’ll keep trying quietly.', actions: [['edit', 'Enter a new code', 'quiet']] }),
  // Why the host is holding the race (the HUD's `PauseReason`, §5.4). Council review 2026-11-15: every reason gets a card,
  // not only a hidden host tab.
  'host-paused': (s) =>
    s.hud?.pause === 'RenderLost' ? { icon: 'pause', title: 'The TV is getting its picture back', body: 'Hang on, the race carries on in a moment.' }
    : s.hud?.pause === 'Fault' ? { icon: 'triangle-alert', tone: 'warn', title: 'The TV hit a snag', body: 'This race can’t carry on. The host can start a new room.' }
    : { icon: 'pause', title: 'Paused by the host', body: s.hud?.pause === 'HostHidden' ? 'The room is hidden on the TV. Back when it’s showing again.' : 'Hang tight, the race carries on when they’re done.' },
  'another-tab': () => ({ icon: 'smartphone', title: 'Playing in another tab', body: 'You can only drive from one tab at a time.', actions: [['takeover', 'Use this one']] }),
  'update-needed': () => ({ spin: true, title: 'Updating…', body: 'A newer build is out. Reloading once.' }),
};

/** The icon placeholders in a string of markup become the kit's icon elements (they carry their own mask URL). */
function dress(root: ParentNode): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-ico]')) {
    el.replaceWith(icon(el.dataset.ico!));
  }
}

/** The strip's tools (accepted mock: Identify with its label, the rest icon-only; every one keeps its spoken name). */
const TOOLS = `<div class="tools" data-box="tools"><button class="btn primary" data-act="ready" aria-label="Ready: start the race when everyone is">Ready</button><button class="btn identify" data-act="identify" aria-label="Identify: flash my number on the TV"><i data-ico="locate-fixed"></i>Identify</button><button class="btn quiet icon" data-act="camera" aria-label="Camera: chase or in the car"><i data-ico="video"></i></button><button class="btn quiet icon" data-act="recover" aria-label="Recover: put my car back on the road"><i data-ico="rotate-ccw"></i></button><button class="btn quiet icon" data-act="help" aria-label="Help: the controls tutorial"><i data-ico="circle-help"></i></button><button class="btn quiet icon" data-act="fullscreen" aria-label="Full screen" aria-pressed="false"><i data-ico="maximize"></i></button><button class="btn quiet icon" data-act="settings" aria-label="Settings: your controls"><i data-ico="settings"></i></button><button class="btn quiet icon" data-act="leave" aria-label="Leave the room"><i data-ico="log-out"></i></button></div>`;

/** Indicators, not buttons (br-dim.10): flat wells the action stick lights, never focusable or tappable. */
const POD = `<div class="pod" data-box="pod" role="group" aria-label="The launch: pull the left stick back, then snap it forward"><div class="pod-boost" data-ind="launch" role="img" aria-label="Launch: pull the left stick back, then snap it forward"><span class="pod-label display">Launch <b class="dir" aria-hidden="true">↓↑</b></span><div class="meter"><i data-hud="launch" style="--v:100%"></i></div></div><div class="pod-car" data-box="car" hidden><span class="pod-car-name display" data-car-pick></span><button class="btn" data-act="car" aria-label="Choose car"></button><span class="pod-car-count tnum" data-car-at></span></div><div class="pod-derby" data-hud="derby" role="status" hidden><div class="derby-fig" data-derby-car></div><div class="derby-say"><span class="derby-hit display" data-derby-hit hidden></span><span class="derby-tip" data-derby-tip hidden>${DERBY_TIP_SHORT}</span><span class="derby-wheels tnum" data-derby-wheels></span></div></div></div>`;

/** Text colour on a seat colour (the kit's table, by luminance). */
const seatOn = (rgb: [number, number, number]) => ((0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255 > 0.55 ? '#15203A' : '#FFF4DE');
const hex = (rgb: [number, number, number]) => `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Mounts the controller; returns this phone's preferences (the test hook sets Driving help through them, as Settings does). */
export function mountController(app: HTMLElement, session: Session, prefillName: () => string): () => Preferences {
  const sound = mountSound();
  let sticks: { drive: StickHandle; action: StickHandle } | null = null;
  let tutorial: Tutorial | null = null;
  let tutorialOffered = false;
  // Orientation is the first choice; coaching starts once it is settled, without opening a hidden menu. While a round
  // runs "Turn sideways" is one line with nothing to press (br-654o.4, controller.css), so it settles nothing and Help
  // answers over it: gated on it, Help did nothing for an upright phone that joined mid-round, all round, every round.
  const showTutorial = (from = 0) => {
    const lineOnly = session.roomPhase === 'Racing' || session.roomPhase === 'Countdown';
    if (lineOnly || !app.querySelector('[data-overlay=rotate]')) tutorial?.show(from);
  };
  let firstPerson = false;
  let shown: string | null = null;
  let prefs: Preferences | null = null;
  let sheet: SettingsSheet | null = null;
  let cars: CarSheet | null = null;
  // R90 offline play fixtures show the confirmed controller; &choose=1 explicitly opens the initial vehicle step.
  const fixture = new URLSearchParams(location.hash.slice(1));
  let chosenSeat: number | null = (fixture.get('state') === 'playing' || fixture.get('state') === 'host-paused') && fixture.get('choose') !== '1'
    ? Math.max(1, Number.parseInt(fixture.get('seat') ?? '12', 10) || 12) : null;
  let rehosting = false;
  const fs = new FullscreenControl();
  let fsNote = false;
  const tilt = new Tilt({ deadzoneDeg: DEADZONES.medium, fullLockDeg: SENSITIVITIES.normal });
  /** Applies the saved tilt settings to the sensor. */
  const syncTilt = () => {
    const v = prefsNow().value;
    tilt.settings = { deadzoneDeg: DEADZONES[v.tiltDeadzone], fullLockDeg: SENSITIVITIES[v.tiltSensitivity] };
    tilt.neutral = v.tiltNeutral;
  };
  let stopBadge: (() => void) | null = null;
  /** The wheelie launch's cooldown (the boost, R116) as a ring on the left stick's knob and a readiness bar in the pod. */
  let ringTimer: ReturnType<typeof setInterval> | undefined;
  const paintLaunch = () => {
    const left = session.launchCooldown();
    const ring = app.querySelector<HTMLElement>('.zone.drive .preload');
    if (ring) {
      ring.style.setProperty('--p', `${Math.round(left * 100)}%`);
      ring.classList.toggle('cool', left > 0);
    }
    const bar = app.querySelector<HTMLElement>('[data-hud=launch]');
    bar?.style.setProperty('--v', `${Math.round((1 - left) * 100)}%`); // readiness: full and lit when the launch is ready, refilling while it cools (P1-FL14)
    bar?.closest('.pod-boost')?.toggleAttribute('data-cooling', left > 0);
  };
  const prefsNow = () => {
    prefs ??= new Preferences(session.realm);
    session.cameraDistance = prefs.value.cameraDistance;
    session.assist = prefs.value.assist;
    // The Buttons layout (R130) sends the one-stick layout's sticks, so the host reads it with those semantics.
    session.classic = prefs.value.controls !== 'dual';
    return prefs;
  };
  const feedback = mountPhoneFeedback(session, () => prefsNow().value);
  /** What the driving screen was built for: the controls, the Buttons arrangement and the stick placement (a change in
   *  Settings rebuilds it when the sheet closes). */
  const layoutKey = (v: ControllerPreferences) => JSON.stringify([v.controls, v.controls === 'buttons' ? v.buttons : null, v.layout]);
  let builtLayout = '';

  const render = () => {
    // The join card is redrawn when a round starts or stops racing (P1-C10: it offers Practice first while one runs).
    // Council round 3 (finding 9): a host pause lays its card OVER the driving screen instead of replacing it, so thumbs held
    // through the pause keep their sticks (their pointers stay captured by zones still in the page) and drive again the
    // moment the race resumes. Only a Fault, which ends the race, swaps the screen for its card.
    const pausedPlay = session.phase === 'host-paused' && !!session.you && session.hud?.pause !== 'Fault';
    const key = session.phase === 'playing' || pausedPlay ? `play:${session.you?.number}` : session.phase === 'ready-to-join' ? `${session.phase}:${session.code}:${session.roomPhase === 'Racing'}` : session.phase === 'host-paused' ? `${session.phase}:${session.code}:${session.hud?.pause}` : `${session.phase}:${session.code}`;
    if (key === shown) return void updateHud();
    shown = key;
    sticks?.drive.release();
    sticks?.action.release();
    sticks = null;
    if (session.phase === 'ready-to-join') return joinCard();
    if (key.startsWith('play:')) return playScreen();
    const c = CARDS[session.phase]?.(session) ?? { title: session.phase, body: '' };
    const head = c.spin ? '<div class="spin" aria-hidden="true"></div>' : c.icon ? `<div class="state-icon ${c.tone ?? ''}"><i data-ico="${c.icon}"></i></div>` : '';
    const acts = (c.actions ?? []).map(([act, label, kind], i) => `<button class="btn brush${i === 0 && act !== 'cancel' && kind !== 'quiet' ? ' primary big' : ''}" data-act="${act}">${esc(label)}</button>`).join('');
    app.innerHTML = `<section class="screen card-screen" data-state="${session.phase}"><div class="panel state-card card">${head}<h1 class="display italic">${esc(c.title)}</h1>${c.body ? `<p>${esc(c.body)}</p>` : ''}${acts ? `<div class="acts">${acts}</div>` : ''}</div></section>`;
    dress(app);
    paintKit(app);
    const landing = (q = '') => location.assign(new URL(`../${q}`, location.href).href);
    app.querySelector('[data-act=edit]')?.addEventListener('click', () => landing());
    app.querySelector('[data-act=cancel]')?.addEventListener('click', () => landing());
    app.querySelector('[data-act=scan]')?.addEventListener('click', () => landing('?scan=1'));
    app.querySelector('[data-act=index]')?.addEventListener('click', () => location.assign(new URL('/', location.href).href));
    app.querySelector('[data-act=retry]')?.addEventListener('click', () => location.reload());
    app.querySelector<HTMLElement>('[data-act=feedback]')?.addEventListener('click', (e) => void sendFeedback(e.currentTarget as HTMLElement));
    app.querySelector('[data-act=takeover]')?.addEventListener('click', () => void session.takeOver());
  };

  const joinCard = () => {
    // A redraw (the round started or ended meanwhile) keeps the name being typed.
    const typed = app.querySelector<HTMLInputElement>('form.join-card #name')?.value;
    app.innerHTML = `<section class="screen card-screen" data-state="ready-to-join"><form class="panel state-card join-card card"><div class="state-icon ok"><i data-ico="users"></i></div>${session.removed ? '<h1 class="display italic" data-note="removed">The host removed you</h1><p>Join again whenever you like: you will be a new player, with a new number.</p>' : `<h1 class="display italic">You’re in ${esc(session.code)}</h1><p>Pick a name, then join the race.</p>`}<button type="button" class="btn brush big touch-add" data-act="touch-add">Add a touch player</button><div class="field name-field"><input id="name" name="name" aria-label="Your name" maxlength="64" autocomplete="nickname" autocapitalize="words" spellcheck="false" value="${esc(typed ?? (session.name || prefillName()))}"><button type="button" class="btn icon" data-act="dice" aria-label="New random name"><i data-ico="dices"></i></button><button type="button" class="btn" data-act="aussie" aria-label="Make my name Australian">Aussie</button></div><p class="aussie-note" data-note="aussie" role="status" hidden></p><button class="btn brush primary big" type="submit">${session.removed ? 'Join again' : 'Join the race'}</button>${practiceOfferHtml(session)}${session.persisted ? '' : '<p class="note">This browser won\'t remember you, so a reload may lose your seat.</p>'}</form></section>`;
    dress(app);
    paintKit(app);
    app.querySelector('[data-act=dice]')!.addEventListener('click', () => {
      app.querySelector<HTMLInputElement>('#name')!.value = prefillName();
      app.querySelector<HTMLElement>('[data-note=aussie]')!.hidden = true;
    });
    // The Australian name button: only on a tap, and one tap of Undo puts back what was typed.
    const nameEl = app.querySelector<HTMLInputElement>('#name')!;
    // Council review 2026-11-15: on a page whose pads and keys already have seats (body[data-hub-only], sources.ts) the card folds
    // to this one button; it opens the name and Join for a touch player of this screen.
    app.querySelector('[data-act=touch-add]')!.addEventListener('click', () => {
      app.querySelector('form.join-card')!.toggleAttribute('data-open', true);
      nameEl.focus();
    });
    const aussieBtn = app.querySelector<HTMLButtonElement>('[data-act=aussie]')!;
    const aussieNote = app.querySelector<HTMLElement>('[data-note=aussie]')!;
    aussieBtn.addEventListener('click', async () => {
      const typed = nameEl.value;
      aussieBtn.disabled = true;
      const r = await ausName(typed);
      aussieBtn.disabled = false;
      aussieNote.hidden = false;
      if (r.how === 'none' || r.how === 'same') {
        aussieNote.textContent = r.how === 'same' ? 'That already sounds Australian.' : "No Australian version of that one, so it's left as typed.";
        return;
      }
      nameEl.value = r.name;
      aussieNote.innerHTML = `<span><b>${esc(r.name)}</b> instead of ${esc(typed.trim())}.</span> <button type="button" class="btn quiet" data-act="aussie-undo">Undo</button>`;
      aussieNote.querySelector('[data-act=aussie-undo]')!.addEventListener('click', () => {
        nameEl.value = typed;
        aussieNote.hidden = true;
        nameEl.focus();
      });
    });
    app.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = app.querySelector<HTMLInputElement>('#name')!.value.trim().normalize('NFC') || prefillName();
      void requestPlayMode(prefsNow().value.keepAwake);
      dropInDrove = false;
      session.claim(name);
    });
    // P1-C10: Practise first (only while a round runs): the seat practises on its own course, and joins when it chooses.
    app.querySelector('[data-act=practise-first]')?.addEventListener('click', () => {
      const name = app.querySelector<HTMLInputElement>('#name')!.value.trim().normalize('NFC') || prefillName();
      void requestPlayMode(prefsNow().value.keepAwake);
      session.claimPractising(name);
    });
  };

  const playScreen = () => {
    // Rebuilding on orientation must release the old card's Menu state before deferring a new one.
    tutorial?.close(false, true);
    const you = session.you!;
    const colour = hex(you.rgb);
    app.innerHTML = `<section class="screen play" data-state="playing" style="--seat:${colour};--seat-on:${seatColor(you.number).on}">
      <div class="strip" data-box="strip"><div class="who"><span class="seatno badge">#${you.number}</span><span class="nm">${esc(session.name)}</span></div><div class="race"><span class="conn" data-hud="conn" role="status"></span><span class="pos display" data-hud="pos"></span><span class="lap tnum" data-hud="lap"></span><span class="gap tnum" data-hud="gap" hidden></span><span class="item display" data-hud="item" role="status" hidden></span><span class="item buff display" data-hud="buff" role="status" hidden></span></div>
</div>
    </section>`;
    // The pod (boost, utilities) sits between the sticks in landscape and in a row above them in portrait (POC1-18);
    // the tools ride in the strip in landscape and get their own row under it in portrait, so the name keeps its room.
    const screenEl = app.querySelector<HTMLElement>('.screen')!;
    const identity = screenEl.querySelector<HTMLElement>('.seatno')!;
    identity.style.setProperty('--on', seatColor(you.number).on);
    applySeatPattern(identity, you.number);
    const land = matchMedia('(orientation: landscape)').matches;
    const toolsHolder = document.createElement('div');
    toolsHolder.innerHTML = TOOLS;
    dress(toolsHolder);
    // P1-FL14: a press shows the moment a thumb lands, on every browser (iOS paints :active only with a touch listener).
    toolsHolder.firstElementChild!.addEventListener('pointerdown', (e) => {
      const btn = (e.target as Element).closest<HTMLButtonElement>('.btn');
      if (!btn || btn.disabled) return;
      btn.classList.add('pressed');
      const up = () => btn.classList.remove('pressed');
      addEventListener('pointerup', up, { once: true });
      addEventListener('pointercancel', up, { once: true });
    });
    if (land) screenEl.querySelector('.strip')!.append(toolsHolder.firstElementChild!);
    else screenEl.append(toolsHolder.firstElementChild!);
    const p = prefsNow();
    builtLayout = layoutKey(p.value);
    const buttonsLayout = p.value.controls === 'buttons';
    const area = document.createElement('div');
    area.className = `sticks${land ? ' with-pod' : ''}${buttonsLayout ? ' buttons' : ''}`;
    const pod = document.createElement('div');
    pod.innerHTML = POD;
    // R130's Buttons layout: a steer stick and the pad (built and wired below, once `push` exists).
    const dz = buttonsLayout ? null : stickZone('drive');
    const az = buttonsLayout ? null : stickZone('action');
    dz?.querySelector('.knob')?.append(icon('zap'));
    if (!land) screenEl.append(pod.firstElementChild!);
    else if (dz && az) area.append(dz, pod.firstElementChild!, az);
    if (dz && az && !land) area.append(dz, az);
    screenEl.append(area);
    // R101: landscape first. Upright, the controller asks once a visit to turn sideways; it still works upright.
    if (!land && !uprightOk) {
      area.insertAdjacentHTML(
        'beforeend',
        `<div class="rotate-card panel" data-overlay="rotate"><b class="display italic">Turn sideways</b><p>The sticks get the whole width, and your thumbs sit where they rest.</p><button class="btn" data-act="upright">Play upright anyway</button></div>`,
      );
      area.querySelector('[data-act=upright]')!.addEventListener('click', (e) => {
        uprightOk = true;
        (e.target as HTMLElement).closest('.rotate-card')?.remove();
        updateHud();
      });
    }
    // Tutorial-lite (P1-C06): newcomers get it in the Lobby; Help shows it again. It only coaches.
    tutorial = new Tutorial(area, (open) => session.menu(open), () => session.identify(), (on) => session.tutorial(on), () => prefsNow().value.controls, () => openSettings(screenEl));
    tutorial.buttons = () => BUTTON_INPUTS.filter((k) => prefsNow().value.buttons.slots[k] !== null);
    // P1-C10: while a round races, Help offers Practice on the player's own course.
    tutorial.practiceOffer = () => practiceOffered(session);
    tutorial.onPractice = () => session.practice(true);
    if (session.roomPhase === 'Lobby' && chosenSeat === session.you?.number) {
      tutorialOffered = !app.querySelector('[data-overlay=rotate]');
      if (tutorialOffered && Tutorial.wanted()) tutorial.show();
    }
    session.onAction = (kind) => tutorial?.action(kind);
    session.onSticks = (d, a) => {
      tutorial?.stick('drive', d);
      tutorial?.stick('action', a);
      // br-654o.4: the newcomer's first push of a stick in a running round ends the "you're in" line.
      if (session.claimedAt !== null && !dropInDrove && session.roomPhase === 'Racing' && Math.max(Math.hypot(d.x, d.y), Math.hypot(a.x, a.y)) > 0.3) {
        dropInDrove = true;
        updateHud();
      }
    };
    const steering = () => prefsNow().value.steering;
    // Tilt (C07.2, opt-in) replaces only the DRIVE steer axis; everything else is the sticks'. The Buttons layout's composed
    // sticks are the one-stick layout's, shaped and tilted as those are.
    const push = () => {
      if (!sticks) return;
      const controls = prefsNow().value.controls === 'dual' ? 'dual' : 'classic';
      const [sd, sa] = shapeSticks(sticks.drive.value, sticks.action.value, steering(), controls);
      const [d, a] = applyTilt(sd, sa, sheet?.open ? null : tilt.steer, controls === 'classic');
      session.setSticks(d, a);
    };
    tilt.onChange = push;
    syncTilt();
    // An Android phone (or a returning visit) turns the sensor on again without a tap; iOS needs the tap in Settings.
    if (p.value.tilt && tilt.state === 'off') void tilt.enable();
    const buzz = () => prefsNow().value.vibration;
    if (dz && az) {
      sticks = { drive: attachStick(dz, push, p.value.layout === 'fixed', buzz), action: attachStick(az, push, p.value.layout === 'fixed', buzz) };
    } else {
      const b = buttonsArea(area, p.value.buttons, push, p.value.layout === 'fixed', buzz);
      sticks = { drive: b.drive, action: b.action };
      // FL14's brushed look on the pad's buttons (the kit paints each slab and keeps it painted through resizes).
      paintKit(area);
      // In landscape the pod sits between the stick and the pad, whichever side each is on.
      const second = [...area.children].filter((e) => e.matches('[data-box=pad], [data-box=zone-steer]'))[1];
      if (land && second) area.insertBefore(pod.firstElementChild!, second);
    }
    sheet = null;
    cars = null;
    p.subscribe((v) => {
      session.cameraDistance = v.cameraDistance;
      session.assist = v.assist;
      session.classic = v.controls !== 'dual';
      syncTilt();
    });
    app.querySelector('[data-act=fullscreen]')!.addEventListener('click', () => {
      if (fs.mode === 'api') return void fs.toggle();
      fsNote = !fsNote;
      updateFullscreen();
    });
    app.querySelector('[data-act=help]')!.addEventListener('click', () => showTutorial());
    app.querySelector('[data-act=settings]')!.addEventListener('click', () => openSettings(screenEl));
    app.querySelector('[data-act=car]')!.addEventListener('click', () => openCars(screenEl));
    app.querySelector('[data-act=identify]')!.addEventListener('click', () => session.identify());
    app.querySelector('[data-act=ready]')!.addEventListener('click', () => session.ready(!session.isReady));
    app.querySelector('[data-act=camera]')!.addEventListener('click', () => session.setCamera((firstPerson = !firstPerson)));
    app.querySelector('[data-act=recover]')!.addEventListener('click', () => session.recover());
    app.querySelector('[data-act=leave]')!.addEventListener('click', () => {
      // Personal confirmation while driving (master §10.6a).
      if (confirmLeave()) session.leave();
    });
    clearInterval(ringTimer);
    ringTimer = setInterval(paintLaunch, 100);
    stopBadge?.();
    stopBadge = watchBadge(session, app.querySelector<HTMLElement>('[data-hud=conn]')!);
    updateHud();
  };

  /** Send feedback (br-1s9h): the shared sheet; when the inbox can't be reached the button says so for a moment. */
  const sendFeedback = async (btn: HTMLElement | null) => {
    if (await feedback.open()) return;
    if (!btn?.isConnected) return;
    const label = btn.textContent;
    btn.textContent = 'Feedback can’t be reached just now';
    setTimeout(() => btn.isConnected && (btn.textContent = label), 3000);
  };

  /** Settings (C07): neutral first, then `Menu{open:true}` (the host's autopilot drives); closing is neutral, then `Menu{open:false}`. */
  const openSettings = (host: HTMLElement) => {
    // Owner playtest 2026-12-19: Settings did nothing while the tutorial card was up. It steps aside (not a skip: Help
    // and the next visit still offer it) and Settings opens.
    if (tutorial?.open) tutorial.close(false, true);
    if (sheet?.open || !session.you) return;
    const you = session.you;
    sheet = new SettingsSheet(host, {
      prefs: prefsNow(),
      you: { number: you.number, colour: hex(you.rgb), name: session.name },
      onOpen: () => {
        sticks?.drive.release();
        sticks?.action.release();
        session.menu(true);
      },
      onClose: () => {
        sticks?.drive.release();
        sticks?.action.release();
        session.menu(false);
        sheet = null;
        // A new layout (Sticks or Buttons, the Buttons arrangement, the stick placement) rebuilds the driving screen.
        if (layoutKey(prefsNow().value) !== builtLayout && session.phase === 'playing') {
          shown = '';
          render();
        }
      },
      tilt,
      onSitOut: () => session.sitOut(),
      onLeave: () => session.leave(),
      onIdentify: () => session.identify(),
      onFeedback: () => void sendFeedback(sheet?.el.querySelector<HTMLElement>('[data-act=feedback]') ?? null),
      fullscreen: fs,
    });
  };

  /** The roster the picker offers (the state opener's `#roster=N` stands extra cars in). */
  const lobbyRoster = () => rosterOf(Number(new URLSearchParams(location.hash.replace(/^#/, '')).get('roster') ?? 0) || 0);
  const savedCar = () => {
    try {
      return localStorage.getItem(`jj.car.${session.realm}`) ?? '';
    } catch {
      return ''; // No storage: the pick lasts for this visit.
    }
  };

  /** The visible lobby vehicle step: remembered preselection, explicit confirmation, then Ready. */
  const openCars = (host: HTMLElement) => {
    if (cars?.open || sheet?.open || tutorial?.open || !session.you) return;
    const key = `jj.car.${session.realm}`;
    const roster = lobbyRoster();
    const saved = savedCar();
    const current = () => roster.find((r) => r.id === (session.carChoice || saved)) ?? roster[0]!;
    session.pick(current().id, true); // the picker is open: the TV says so
    cars = new CarSheet(host, {
      roster,
      start: Math.max(0, roster.findIndex((r) => r.id === current().id)),
      colour: hex(session.you.rgb),
      onLeave: (button) => { if (confirmLeave(button)) session.leave(); },
      onPick: (car) => {
        session.pick(car.id, true);
        try {
          localStorage.setItem(key, car.id);
        } catch {
          // Kept for now only.
        }
      },
      onClose: () => {
        cars = null;
        chosenSeat = session.you?.number ?? null;
        session.pick(current().id, false);
        try { localStorage.setItem(key, current().id); } catch { /* This visit only. */ }
        updateHud();
      },
    });
  };

  const updateHud = () => {
    // The round (P1-G01): Ready in the Lobby only; a banner for the countdown and the round's results.
    const readyBtn = app.querySelector<HTMLButtonElement>('[data-act=ready]');
    if (readyBtn) {
      readyBtn.hidden = session.roomPhase !== 'Lobby' && session.roomPhase !== 'Results';
      // WebKit cancels a native click if its text node is replaced between down and up.
      // HUD refreshes must keep the unchanged label alive while the player is pressing it.
      const label = session.isReady ? 'Ready ✓' : 'Ready';
      if (readyBtn.textContent !== label) readyBtn.textContent = label;
      readyBtn.setAttribute('aria-pressed', String(session.isReady));
      readyBtn.disabled = session.roomPhase === 'Lobby' && chosenSeat !== session.you?.number;
    }
    const playEl = app.querySelector<HTMLElement>('.screen.play');
    if (playEl && playEl.dataset.room !== (session.roomPhase ?? '')) playEl.dataset.room = session.roomPhase ?? '';
    roundBanner(app, session, prefsNow().value.controls);
    votePanel(app, session);
    // br-654o.2.2: the finish and the results, large (the place, the time, the points, the award, what's next).
    if (session.you) endCard(app, session, { seat: hex(session.you.rgb), on: seatOn(session.you.rgb) }, prefsNow().value.vibration);
    practiceBar(app, session);
    // The race is starting: the tutorial (the controller's menu, G03) gets out of the way, or the car would start on
    // the autopilot. Help shows it again.
    if (tutorial?.open && session.roomPhase === 'Countdown') tutorial.close(false, true);
    // A newcomer who joined a race in progress has no card (it would hand the car to the autopilot): the host's prompts on
    // their tile teach the controls while they drive.
    if (tutorial && !tutorialOffered && (session.roomPhase === 'Racing' || session.roomPhase === 'Countdown')) {
      tutorialOffered = true;
      if (Tutorial.wanted()) session.tutorial(true);
    }
    // br-qw28: cars can still be changed during the flyover before the countdown.
    const flying = session.between?.flyoverLeftMs != null;
    if (sheet?.open && session.roomPhase === 'Countdown' && !flying) sheet.close();
    if (cars?.open && session.roomPhase === 'Countdown' && !flying) cars.close();
    // br-bwju.9: in the Lobby the car is a pick, shown by name with a worded Change car and where it sits in the roster
    // ("Car 2 of 12"), in the pod between the sticks rather than as one more icon in the tool row.
    const carBox = app.querySelector<HTMLElement>('[data-box=car]');
    if (carBox) {
      carBox.hidden = session.roomPhase !== 'Lobby' && !flying;
      const roster = lobbyRoster();
      const at = Math.max(0, roster.findIndex((r) => r.id === (session.carChoice || savedCar())));
      const words = chosenSeat === session.you?.number ? 'Change car' : 'Choose car';
      const carBtn = carBox.querySelector<HTMLButtonElement>('[data-act=car]')!;
      if (carBtn.getAttribute('aria-label') !== words || !carBtn.querySelector('.lbl')) {
        carBtn.replaceChildren(icon('car'), Object.assign(document.createElement('span'), { className: 'lbl', textContent: words }));
        carBtn.setAttribute('aria-label', words);
      }
      carBox.querySelector('[data-car-pick]')!.textContent = roster[at]!.name;
      const count = carBox.querySelector<HTMLElement>('[data-car-at]')!;
      count.textContent = `Car ${at + 1} of ${roster.length}`;
      count.hidden = roster.length < 2;
    }
    if (!rehosting && session.roomPhase === 'Lobby' && chosenSeat !== session.you?.number && !cars?.open && !sheet?.open) {
      const host = app.querySelector<HTMLElement>('.screen.play');
      if (host) openCars(host);
    }
    // The Lobby state can arrive just after the play screen: offer the tutorial once then.
    if (tutorial && !tutorialOffered && session.roomPhase === 'Lobby' && chosenSeat === session.you?.number && !cars?.open && !app.querySelector('[data-overlay=rotate]')) {
      tutorialOffered = true;
      if (Tutorial.wanted() && !tutorial.open) tutorial.show();
    }
    const h = session.hud;
    const set = (k: string, t: string) => {
      const e = app.querySelector<HTMLElement>(`[data-hud=${k}]`);
      if (e) e.textContent = t;
    };
    const posEl = app.querySelector<HTMLElement>('[data-hud=pos]');
    // P1-G06: in a derby the place is the seat's rank by raw points, and the lap line its points and the time left.
    const rank = h?.derby ? h.derby.rank : h?.position;
    if (posEl) posEl.innerHTML = rank ? `${rank}<sup>${place(rank).slice(String(rank).length)}</sup>` : '';
    if (h?.derby) {
      const pts = h.derby.half_points % 2 ? (h.derby.half_points / 2).toFixed(1) : String(h.derby.half_points / 2);
      set('lap', `${pts} pts · ${Math.floor(h.derby.left_s / 60)}:${String(h.derby.left_s % 60).padStart(2, '0')}`);
    } else set('lap', h?.lap ? (h.lap[0] > h.lap[1] ? 'Finished' : h.lap[0] === 0 ? `${h.lap[1]} ${h.lap[1] === 1 ? 'lap' : 'laps'}` : lapWords(h.lap[0], h.lap[1])) : '');
    // br-654o.2.4: the lap line reads as the last lap; br-654o.2.5: the gap to the next car under it.
    app.querySelector<HTMLElement>('[data-hud=lap]')?.toggleAttribute('data-final', !h?.derby && !!h?.lap && isFinalLap(h.lap[0], h.lap[1]));
    const gapEl = app.querySelector<HTMLElement>('[data-hud=gap]');
    if (gapEl) {
      const g = !h?.derby && session.roomPhase === 'Racing' ? (h?.gap ?? null) : null;
      // br-654o.2.9: once a car has finished, the line counts the round down instead (a finished car waits for results).
      const ends = !h?.derby && session.roomPhase === 'Racing' ? (h?.endsInS ?? null) : null;
      // br-654o.2.14: bots (or an untouched phone's car) are home and no player is: the line says no clock is running,
      // for a few seconds when that starts and whenever there is no gap to say; the gap comes back after it.
      const racing = !!h?.lap && h.lap[0] <= h.lap[1];
      const waits = ends === null && !h?.derby && session.roomPhase === 'Racing' && !!h?.waitsForPlayer && racing;
      if (!waits) clockWaitsSince = null;
      else clockWaitsSince ??= performance.now();
      const sayWaits = waits && (!g || performance.now() - clockWaitsSince! < CLOCK_WAITS_SHOWN_MS);
      gapEl.hidden = !g && ends === null && !sayWaits;
      gapEl.toggleAttribute('data-ending', ends !== null);
      gapEl.toggleAttribute('data-waits', sayWaits);
      gapEl.textContent = ends !== null ? endsInWords(ends, !!h?.lap && h.lap[0] > h.lap[1]) : sayWaits ? (matchMedia('(orientation: landscape) and (max-width: 800px)').matches ? CLOCK_WAITS_SHORT : CLOCK_WAITS_WORDS) : g ? gapWords(g.m, g.number, g.ahead) : '';
    }
    checkRaceToast();
    paintItem();
    paintBuff();
    paintDerby();
    paintLaunch();
    app.querySelector('.screen')?.toggleAttribute('data-paused', session.phase === 'host-paused');
    paintPause();
    updateFullscreen();
  };

  /** The host's pause card over the driving screen (council round 3, finding 9). It covers the whole screen, so no fresh
   *  touch reaches a stick or a tool while the race is held; a thumb already down keeps its stick under the card. */
  const paintPause = () => {
    const screen = app.querySelector<HTMLElement>('.screen.play');
    let card = screen?.querySelector<HTMLElement>('[data-overlay=paused]') ?? null;
    if (!screen || session.phase !== 'host-paused') return void card?.remove();
    const c = CARDS['host-paused']!(session);
    const words = `${c.title}|${c.body}`;
    if (card?.dataset.words === words) return;
    if (!card) {
      card = document.createElement('div');
      card.className = 'pause-over';
      card.dataset.overlay = 'paused';
      card.dataset.state = 'host-paused';
      card.setAttribute('role', 'alert');
      // A long press on the card must not open the phone's menus.
      card.addEventListener('contextmenu', (e) => e.preventDefault());
      screen.append(card);
    }
    card.dataset.words = words;
    card.innerHTML = `<div class="panel state-card card"><div class="state-icon ${c.tone ?? ''}"><i data-ico="${c.icon ?? 'pause'}"></i></div><h1 class="display italic">${esc(c.title)}</h1>${c.body ? `<p>${esc(c.body)}</p>` : ''}</div>`;
    dress(card);
    paintKit(card);
  };

  /** The held item (P1-W04/W05): what a flick of the right stick (or Fire) uses, and whether another is queued behind it.
   *  br-pz5a.3 (owner 2026-12-05: "make it easier to use them and clearer when you do"): the chip says the one action that
   *  fires it in the player's own controls, and the control itself is armed: the right stick's zone carries the item and
   *  its arrow, the Buttons layout's Fire (or Drop) button is lit with the item's name. A new front item pops. */
  let lastFront: ItemId | null = null;
  const paintItem = () => {
    const el = app.querySelector<HTMLElement>('[data-hud=item]');
    if (!el) return;
    const { front, back } = session.inventory;
    const buttons = prefsNow().value.controls === 'buttons';
    // Painted once per change (a rebuilt driving screen has a fresh chip with no key, so it paints again).
    const key = `${front}:${back}:${buttons}`;
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    const fresh = !!front && front !== lastFront;
    lastFront = front;
    el.hidden = !front;
    paintArmed(front);
    if (!front) return;
    const { name: what, does } = ITEM_INFO[front];
    const hint = fireHint(front, buttons);
    el.dataset.item = front;
    el.setAttribute('aria-label', `${what}: ${hint}, ${does}${back ? ', one more held' : ''}`);
    el.innerHTML = `<span class="item-name">${esc(what)}</span>${back ? ' <b>+1</b>' : ''} <span class="item-go">${esc(hint)}</span><small>${esc(does)}</small>`;
    if (fresh) {
      el.classList.remove('pop');
      void el.offsetWidth;
      el.classList.add('pop');
    }
  };

  /** The control that fires the held item, armed with it (br-pz5a.3): the right stick's zone shows the item and its arrow;
   *  in the Buttons layout the Fire button (Drop for an item that goes behind) wears the item's name and is lit. */
  const paintArmed = (front: ItemId | null) => {
    const zone = app.querySelector<HTMLElement>('.zone.action');
    if (zone) {
      let tag = zone.querySelector<HTMLElement>('[data-armed]');
      if (!front) tag?.remove();
      else {
        if (!tag) {
          tag = document.createElement('span');
          tag.className = 'armed-tag display';
          tag.dataset.armed = '';
          tag.setAttribute('aria-hidden', 'true');
          zone.append(tag);
        }
        const aim = ITEM_INFO[front].aim;
        tag.dataset.armed = front;
        tag.dataset.aim = aim;
        tag.innerHTML = `${aim === 'down' ? '' : '<b class="up">↑</b>'}<span>${esc(ITEM_INFO[front].name)}</span>${aim === 'up' ? '' : '<b class="down">↓</b>'}`;
      }
      zone.toggleAttribute('data-armed', !!front);
    }
    for (const k of ['fire', 'drop'] as const) {
      const btn = app.querySelector<HTMLElement>(`.padbtn[data-input=${k}]`);
      if (!btn) continue;
      const aim = front ? ITEM_INFO[front].aim : null;
      const armed = !!front && (aim === 'either' || (aim === 'up') === (k === 'fire'));
      btn.toggleAttribute('data-armed', armed);
      const label = btn.querySelector<HTMLElement>('.display');
      if (label) label.innerHTML = armed ? `${k === 'fire' ? 'Fire' : 'Drop'}<small class="armed-name">${esc(ITEM_INFO[front!].name)}</small>` : k === 'fire' ? 'Fire' : 'Drop';
    }
  };

  /** br-pz5a.3: a big comic shout over the driving screen for an item fact (picked, used, landed a hit, got hit), with
   *  its buzz, so a player never wonders whether they fired or what hit them. */
  const ITEM_TOAST_MS = 1600;
  type ToastTone = 'got' | 'used' | 'hit' | 'ouch' | RaceCallTone;
  /** br-654o.2: one toast at a time. A landed hit and a hit taken outrank a draw, a use and a place; the lead outranks
   *  everything. A quieter toast never covers a louder one still up: it waits (the newest one waiting) and shows when the
   *  louder one ends, unless it has gone stale by then. */
  const TOAST_RANK: Record<ToastTone, number> = { got: 1, used: 1, hit: 2, ouch: 2, ...RACE_CALL_RANK };
  const TOAST_STALE_MS = 3500;
  let toastUp: { rank: number; until: number; at: number; call: RaceCallWords | null } | null = null;
  let toastWaiting: { text: string; tone: ToastTone; buzz: number[]; sub: string; ms: number; at: number; call: RaceCallWords | null } | null = null;
  const itemToast = (text: string, tone: ToastTone, buzz: number[], sub = '', ms = ITEM_TOAST_MS, call: RaceCallWords | null = null) => {
    const screen = app.querySelector<HTMLElement>('.screen.play');
    if (!screen) return;
    const now = performance.now();
    if (toastUp && now < toastUp.until && TOAST_RANK[tone] < toastUp.rank) {
      toastWaiting = { text, tone, buzz, sub, ms, at: now, call };
      return;
    }
    let t = screen.querySelector<HTMLElement>('[data-hud=item-toast]');
    if (!t) {
      t = document.createElement('div');
      t.className = 'item-toast display';
      t.dataset.hud = 'item-toast';
      t.setAttribute('role', 'status');
      screen.append(t);
    }
    t.textContent = text;
    // br-654o.1: a draw says what the item does under its name (a race's box is a mystery until it is taken).
    if (sub) {
      const small = document.createElement('small');
      small.textContent = sub;
      t.append(small);
    }
    t.dataset.tone = tone;
    t.hidden = false;
    t.classList.remove('pop');
    void t.offsetWidth;
    t.classList.add('pop');
    const shown = performance.now();
    t.dataset.at = String(shown);
    toastUp = { rank: TOAST_RANK[tone], until: shown + ms, at: shown, call };
    setTimeout(() => {
      if (t && t.dataset.at === String(shown)) endToast();
    }, ms);
    if (prefsNow().value.vibration) navigator.vibrate?.(buzz);
  };
  /** Takes the toast down and puts up the one that waited behind it, if it is still news (a place call that waited is
   *  checked against the place held now). */
  const endToast = () => {
    const t = app.querySelector<HTMLElement>('[data-hud=item-toast]');
    if (t) t.hidden = true;
    toastUp = null;
    const w = toastWaiting;
    toastWaiting = null;
    if (!w || performance.now() - w.at >= TOAST_STALE_MS) return;
    const live = w.call ? placeCallNow(w.call, session.hud?.position, true) : null;
    if (w.call && !live) return;
    if (live) itemToast(live.text, live.tone, RACE_CALL_BUZZ[live.tone], live.sub, RACE_CALL_SHOWN_MS[live.tone], live);
    else itemToast(w.text, w.tone, w.buzz, w.sub, w.ms);
  };
  // br-654o.2.4/.2.5: the final lap, a place won or lost and the lead, in the weapon toasts' voice, each with its buzz.
  session.onRaceCall = (w) => itemToast(w.text, w.tone, RACE_CALL_BUZZ[w.tone], w.sub, RACE_CALL_SHOWN_MS[w.tone], w);
  /** A place call's toast is held to the place the HUD shows: reworded if the car has moved on the same way, taken down
   *  if the place no longer holds (so the toast never contradicts the place in the strip). */
  const checkRaceToast = () => {
    const up = toastUp;
    const now = performance.now();
    if (!up?.call || now >= up.until || now - up.at <= RACE_CALL_CHECK_MS) return;
    const live = placeCallNow(up.call, session.hud?.position, true);
    if (!live) return endToast();
    if (live.text === up.call.text) return;
    up.call = live;
    const t = app.querySelector<HTMLElement>('[data-hud=item-toast]');
    if (!t) return;
    t.dataset.tone = live.tone;
    t.textContent = live.text;
    if (live.sub) t.append(Object.assign(document.createElement('small'), { textContent: live.sub }));
  };

  /** What the phone shows for each item fact (br-pz5a.3). The event's owner is the seat whose item it is; a hit names the
   *  seat it hit, so the victim's phone sees the thrower's hit and says what got it. */
  const itemFact = (e: ItemEvent) => {
    const info = ITEM_INFO[e.item];
    const mine = e.owner === session.you?.seat;
    if (e.kind === 'Picked' && mine) {
      itemToast(`${info.name.toUpperCase()}! ${fireHint(e.item, prefsNow().value.controls === 'buttons')}`, 'got', [15, 30, 15], info.does);
    } else if (typeof e.kind === 'object' && 'Used' in e.kind && mine) {
      itemToast(info.buffMs ? info.comic : `${info.comic} ${info.name.toUpperCase()} AWAY`, 'used', [30, 30, 60]);
      const chip = app.querySelector<HTMLElement>('[data-hud=item]');
      chip?.classList.remove('fired');
      void chip?.offsetWidth;
      chip?.classList.add('fired');
    } else if (typeof e.kind === 'object' && 'Hit' in e.kind) {
      const verb = info.hit ?? 'GOT';
      if (mine) itemToast(`${verb} 'EM!`, 'hit', [20, 40, 20, 40, 90]);
      // br-654o.1.2: and that nothing can hit you for the next three seconds.
      else if (e.kind.Hit.target === session.you?.seat) itemToast(`${verb}!`, 'ouch', [220], HIT_SHIELD_TEXT);
    }
  };

  /** br-bhkz.2: in a derby, the car from above with each zone toned by its health (a zone flashes as it takes a hit),
   *  the weakest wheel in words (a wheel off is a wreck), what the latest hit earned, and until the first hit lands,
   *  how to land one. */
  let derbyBefore: number[] | null = null;
  let derbyHit = { key: '', at: 0 };
  const paintDerby = () => {
    const el = app.querySelector<HTMLElement>('[data-hud=derby]');
    if (!el) return;
    const d = session.hud?.derby ?? null;
    el.hidden = !d;
    if (!d) {
      derbyBefore = null;
      derbyHit = { key: '', at: 0 };
      return;
    }
    const fig = el.querySelector<HTMLElement>('[data-derby-car]')!;
    const key = d.health.join(',');
    if (fig.dataset.key !== key) {
      fig.innerHTML = carDiagram(d.health, derbyBefore);
      fig.dataset.key = key;
      derbyBefore = [...d.health];
    }
    const wheels = el.querySelector<HTMLElement>('[data-derby-wheels]')!;
    const tone = healthTone(d.health[4]);
    wheels.hidden = tone === 'none';
    wheels.dataset.tone = tone;
    wheels.textContent = tone === 'gone' ? 'Wheel off!' : `Wheels ${d.health[4]}%`;
    const hit = el.querySelector<HTMLElement>('[data-derby-hit]')!;
    const hk = `${d.hit_seq}:${d.hit_half_points}:${d.hit_what}`;
    if (d.hit_seq > 0 && hk !== derbyHit.key) {
      derbyHit = { key: hk, at: performance.now() };
      hit.textContent = derbyHitText(d.hit_half_points / 2, d.hit_what);
      hit.dataset.what = String(d.hit_what);
      // Restart the pop for a new hit (or a hit that grew).
      hit.classList.remove('pop');
      void hit.offsetWidth;
      hit.classList.add('pop');
    }
    hit.hidden = d.hit_seq === 0 || performance.now() - derbyHit.at > DERBY_HIT_SHOWN_MS;
    // br-pz5a.4: the rule stays up whenever no hit is showing (it used to go after the first hit).
    el.querySelector<HTMLElement>('[data-derby-tip]')!.hidden = !hit.hidden;
  };

  /** A tank-up or tinnie in force: its shout and a countdown, from the used-event (the phone counts its own clock). */
  let buff: { item: ItemId; until: number } | null = null;
  const paintBuff = () => {
    const el = app.querySelector<HTMLElement>('[data-hud=buff]');
    if (!el) return;
    const left = buff ? buff.until - performance.now() : 0;
    if (!buff || left <= 0) {
      buff = null;
      el.hidden = true;
      return;
    }
    const info = ITEM_INFO[buff.item];
    el.hidden = false;
    el.dataset.item = buff.item;
    el.textContent = `${info.comic} ${(left / 1000).toFixed(1)}s`;
  };
  session.onRumble = (ms) => {
    if (prefsNow().value.vibration) navigator.vibrate?.(ms);
  };
  session.onItemEvent = (e) => {
    const info = ITEM_INFO[e.item];
    if (info.buffMs && typeof e.kind === 'object' && 'Used' in e.kind && e.owner === session.you?.seat) buff = { item: e.item, until: performance.now() + info.buffMs };
    paintBuff();
    itemFact(e);
  };

  /** The full-screen tool's state, its Add to Home Screen note, and the "Back to full screen" prompt (P1-C02b). */
  const updateFullscreen = () => {
    const screenEl = app.querySelector<HTMLElement>('.screen.play');
    const btn = app.querySelector<HTMLButtonElement>('[data-act=fullscreen]');
    if (btn) {
      // Opened from the Home Screen it is already full screen and there is nothing to toggle.
      btn.hidden = fs.mode === 'standalone';
      btn.setAttribute('aria-pressed', String(fs.active));
      btn.setAttribute('aria-label', fs.mode === 'api' ? (fs.active ? 'Exit full screen' : 'Full screen') : 'Full screen: how to on this phone');
      btn.classList.toggle('on', fs.active);
    }
    let note = screenEl?.querySelector<HTMLElement>('[data-overlay=fs-note]') ?? null;
    if (screenEl && fsNote && fs.mode === 'home-screen') {
      if (!note) {
        note = document.createElement('div');
        note.className = 'fs-note panel';
        note.dataset.overlay = 'fs-note';
        note.setAttribute('role', 'status');
        note.innerHTML = `<p>${esc(A2HS_TEXT)}</p><button class="btn" type="button" data-act="fs-note-ok">Got it</button>`;
        note.querySelector('[data-act=fs-note-ok]')!.addEventListener('click', () => {
          fsNote = false;
          updateFullscreen();
        });
        screenEl.append(note);
      }
    } else note?.remove();
    // Lost mid-race without asking: a small prompt, off the sticks; driving goes on under it.
    const racing = session.roomPhase === 'Racing' || session.roomPhase === 'Countdown';
    if (!racing && fs.lostUnasked && session.phase === 'playing' && session.roomPhase) fs.dismiss();
    let prompt = screenEl?.querySelector<HTMLElement>('[data-overlay=fs-prompt]') ?? null;
    if (screenEl && fs.mode === 'api' && fs.lostUnasked && racing) {
      if (!prompt) {
        prompt = document.createElement('div');
        prompt.className = 'fs-prompt';
        prompt.dataset.overlay = 'fs-prompt';
        prompt.setAttribute('role', 'status');
        prompt.innerHTML = '<button class="btn primary" type="button" data-act="fs-back"><i data-ico="maximize"></i>Back to full screen</button><button class="btn quiet icon" type="button" data-act="fs-dismiss" aria-label="Not now"><i data-ico="x"></i></button>';
        dress(prompt);
        paintKit(prompt);
        prompt.querySelector('[data-act=fs-back]')!.addEventListener('click', () => void fs.enter());
        prompt.querySelector('[data-act=fs-dismiss]')!.addEventListener('click', () => fs.dismiss());
        screenEl.append(prompt);
      }
    } else prompt?.remove();
  };
  fs.subscribe(updateFullscreen);

  session.onChange = render;
  (window as unknown as { __jjSettings: unknown }).__jjSettings = {
    inspect: () => ({ open: sheet?.open ?? false, prefs: prefs?.value ?? null, saveFailed: prefs?.saveFailed ?? false, test: sheet?.inspectTest() ?? null, cars: cars?.open ? { index: cars.index } : null }),
  };
  (window as unknown as { __jjFullscreen: unknown }).__jjFullscreen = {
    inspect: () => ({ mode: fs.mode, active: fs.active, lost: fs.lostUnasked, prompt: !!app.querySelector('[data-overlay=fs-prompt]'), note: !!app.querySelector('[data-overlay=fs-note]') }),
  };
  (window as unknown as { __jjTutorial: unknown }).__jjTutorial = { inspect: () => tutorial?.inspect() ?? null, show: showTutorial };
  const reorient = () => {
    // Turning the phone rebuilds the play screen; an open settings sheet moves onto the new one (still open, Menu still held).
    const keep = sheet?.open ? sheet : null;
    const keepCars = cars?.open ? cars : null;
    rehosting = true;
    shown = null;
    render();
    rehosting = false;
    const screenEl = app.querySelector<HTMLElement>('.screen.play');
    if (keep && screenEl) {
      sheet = keep;
      keep.rehost(screenEl);
    }
    if (keepCars && screenEl) {
      cars = keepCars;
      keepCars.rehost(screenEl);
    }
  };
  // As with the host menu, keep a pressed button alive until its click has dispatched.
  // Orientation notifications may arrive after layout settles, including between down and up.
  const buttonPresses = new Set<number>();
  let orientationPending = false;
  addEventListener('pointerdown', (e) => {
    if (e.target instanceof Element && app.contains(e.target) && e.target.closest('button')) buttonPresses.add(e.pointerId);
  }, true);
  const releaseButton = (e: PointerEvent) => {
    if (!buttonPresses.has(e.pointerId)) return;
    setTimeout(() => {
      buttonPresses.delete(e.pointerId);
      if (buttonPresses.size === 0 && orientationPending) {
        orientationPending = false;
        reorient();
      }
    }, 0);
  };
  addEventListener('pointerup', releaseButton);
  addEventListener('pointercancel', releaseButton);
  matchMedia('(orientation: landscape)').addEventListener('change', () => {
    if (buttonPresses.size) orientationPending = true;
    else reorient();
  });
  session.onIdentify = () => {
    flash(app, session);
    sound.ping();
  };
  render();
  return prefsNow;
}

/** The portrait 'Turn sideways' card was dismissed this visit. */
let uprightOk = false;

/** br-qw28: between rounds, the vote for the next track (three big buttons with the tally, mine lit, a countdown), its
 *  result, and during the TV's flyover a button that skips it. Hidden the rest of the time. */
function votePanel(app: HTMLElement, session: Session): void {
  const screen = app.querySelector('.screen.play');
  if (!screen) return;
  let p = app.querySelector<HTMLElement>('[data-vote-panel]');
  if (!p) {
    p = document.createElement('div');
    p.dataset.votePanel = '';
    p.className = 'vote-panel';
    p.setAttribute('role', 'group');
    p.setAttribute('aria-label', 'Next track');
    screen.append(p);
    p.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-vote]');
      if (b) session.vote(b.dataset.vote as 'rematch' | 'new' | 'surprise');
      else if ((e.target as HTMLElement).closest('[data-act=skip-flyover]')) session.skipFlyover();
    });
  }
  const b = session.between;
  const names = { rematch: ['Rematch', 'Same track'], new: ['New track', 'Same style'], surprise: ['Surprise me', 'Any style'] } as const;
  // Three states, each built once; within a state only words, counts and the lit button change, so a tap is never lost
  // to a redraw (the seconds tick twice a second).
  const mode = b?.flyoverLeftMs != null ? 'fly' : b?.voteLeftMs != null ? 'vote' : b?.decided ? 'done' : '';
  if (p.dataset.mode !== mode) {
    p.dataset.mode = mode;
    p.innerHTML =
      mode === 'fly' ? `<p class="vp-head"></p><button class="btn brush" type="button" data-act="skip-flyover">Skip the flyover</button>`
      : mode === 'vote' ? `<p class="vp-result" data-vote-result hidden></p><p class="vp-head"></p><div class="vp-row">${(['rematch', 'new', 'surprise'] as const)
          .map((k) => `<button class="btn brush" type="button" data-vote="${k}" aria-pressed="false"><b>${names[k][0]}</b><small>${names[k][1]}</small><span class="vn">0</span></button>`)
          .join('')}</div>`
      : mode === 'done' ? `<p class="vp-head"></p>` : '';
    paintKit(p);
  }
  const head = p.querySelector<HTMLElement>('.vp-head');
  if (b && head) {
    const left = b.voteLeftMs == null ? 0 : Math.max(0, Math.ceil((b.voteLeftMs - (performance.now() - b.at)) / 1000));
    const html = mode === 'fly' ? `Next: <b>${names[b.decided ?? 'rematch'][0]}</b> · watch the TV` : mode === 'vote' ? `Next track? <b>${left} s</b>` : `Next: <b>${names[b.decided ?? 'rematch'][0]}</b>`;
    if (head.innerHTML !== html) head.innerHTML = html;
  }
  if (b && mode === 'vote') {
    // br-654o.2.2: how the round went stays in sight while the vote has the middle of the screen.
    const mine = p.querySelector<HTMLElement>('[data-vote-result]');
    const line = resultLine(session) || (newcomer(session) ? 'You’re in the next round · pick its track' : '');
    if (mine && mine.textContent !== line) mine.textContent = line;
    if (mine) mine.hidden = line === '';
    (['rematch', 'new', 'surprise'] as const).forEach((k, i) => {
      const btn = p!.querySelector<HTMLElement>(`[data-vote=${k}]`)!;
      btn.classList.toggle('primary', b.mine === k);
      btn.setAttribute('aria-pressed', String(b.mine === k));
      const n = btn.querySelector<HTMLElement>('.vn')!;
      if (n.textContent !== String(b.votes[i])) n.textContent = String(b.votes[i]);
    });
  }
  // Once the next round counts down, the decided "Next: …" is old news, and on a portrait phone the countdown's Go! printed
  // over it (council review 2026-11-15, round 2).
  // br-654o.2.2: on the results the end card says the vote's result with what to do next, so the line stands down.
  p.hidden = mode === '' || (mode === 'done' && (session.roomPhase === 'Countdown' || session.roomPhase === 'Racing' || endCardShows(session)));
  // During the flyover the panel sits low, clear of the car box (cars can still be changed).
  p.classList.toggle('fly', mode === 'fly');
  // The vote's seconds tick down on the phone between messages.
  if (mode === 'vote' && !p.dataset.ticking) {
    p.dataset.ticking = '1';
    setTimeout(() => {
      delete p!.dataset.ticking;
      votePanel(app, session);
    }, 500);
  }
}

/** The phone's view of the round: "Get ready: 3…" in the countdown, "Race on!" at GO, and your place on the results. */
function roundBanner(app: HTMLElement, session: Session, controls: 'dual' | 'classic' | 'buttons' = 'dual'): void {
  let b = app.querySelector<HTMLElement>('[data-round-banner]');
  const screen = app.querySelector('.screen.play');
  if (!screen) return;
  if (!b) {
    b = document.createElement('div');
    b.dataset.roundBanner = '';
    b.className = 'banner round-banner';
    screen.append(b);
    // br-654o.4: in the Lobby the line "Tap Ready when you are" is itself Ready (it looked like a button and was not one,
    // and on an upright phone the coaching card sits over the toolbar's Ready).
    b.addEventListener('click', () => {
      if (b!.dataset.tap === 'ready' && session.roomPhase === 'Lobby' && !session.isReady) app.querySelector<HTMLButtonElement>('[data-act=ready]:not(:disabled):not([hidden])')?.click();
    });
  }
  delete b.dataset.tap;
  let text = '';
  let tag = '';
  const launch = session.launchOutcome;
  if (launch && performance.now() - launch.at < LAUNCH_SHOWN_MS && ['Countdown', 'Racing'].includes(session.roomPhase ?? '')) {
    // R127 gated start: how your launch went, over the countdown or the first seconds of the race.
    text = LAUNCH_TEXT[launch.outcome];
    tag = launch.outcome.toLowerCase();
  } else if (session.takedownAt !== null && performance.now() - session.takedownAt < TAKEDOWN_SHOWN_MS && session.roomPhase === 'Racing' && !session.hud?.derby) {
    // R134 (P1-FL19): you took someone down, and your boost is full. (In a derby the car diagram's own callout says what
    // the hit earned, and this banner would sit over the diagram: br-bhkz.2.)
    text = TAKEDOWN_TEXT.Takedown;
    tag = 'takedown';
  } else if (session.roomPhase === 'Racing' && session.hud?.missed != null) {
    // br-8h3u.18: the car missed a gate and its lap won't count until it goes back; the arrow points the way, from
    // where the car is facing (the TV marks the gate and points the car to it too).
    text = MISSED_GATE_TEXT;
    tag = 'missed';
    if (b.dataset.launch !== 'missed' || !b.querySelector('.missed-arrow')) {
      b.innerHTML =
        '<svg class="missed-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 21 13h-5.5v9h-7v-9H3z"/></svg>' +
        `<span class="missed-text"></span><span class="missed-hint"></span>`;
    }
    b.dataset.launch = tag;
    b.querySelector<SVGElement>('.missed-arrow')!.style.transform = `rotate(${missedGateDegrees(session.hud.missed)}deg)`;
    const t = b.querySelector<HTMLElement>('.missed-text')!;
    if (t.textContent !== text) t.textContent = text;
    const h = b.querySelector<HTMLElement>('.missed-hint')!;
    if (h.textContent !== MISSED_GATE_HINT) h.textContent = MISSED_GATE_HINT;
    b.setAttribute('aria-label', `${text}. ${MISSED_GATE_HINT}`);
    b.hidden = false;
    return;
  } else if (endCardShows(session)) {
    // br-654o.2.2: the end card says the finish and the results large; the banner has nothing to add.
    text = '';
  } else if (session.idleCueAt !== null && session.roomPhase === 'Racing') {
    // G03: idle while racing. The countdown to the autopilot, then who's driving until the player steers.
    const left = session.idleCueMs - (performance.now() - session.idleCueAt);
    text = left > 0 ? `Still there? Steer to keep your car: ${Math.ceil(left / 1000)}` : 'The autopilot is driving: steer to take over';
  } else if (session.roomPhase === 'Countdown') {
    const left = (session.countdownMs ?? 0) - (performance.now() - session.countdownAt);
    text = left > 0 ? `Get ready: ${Math.ceil(left / 1000)}` : 'Go!';
    // br-654o.2.1: before the lights of a race, the race in one line (the HUD's lap 0 of N carries its laps) and what to
    // do at the lights, in the player's own controls. A derby's countdown has its own tip in the pod.
    const laps = !session.hud?.derby && session.hud?.lap?.[0] === 0 ? session.hud.lap[1] : 0;
    if (left > 0 && laps > 0) {
      if (b.dataset.launch !== 'plan' || !b.querySelector('.cd-count')) {
        b.innerHTML = '<b class="cd-count"></b><span class="cd-plan" data-race-plan></span><span class="cd-how" data-launch-how></span>';
      }
      b.dataset.launch = 'plan';
      const put = (sel: string, t: string) => {
        const e = b!.querySelector<HTMLElement>(sel)!;
        if (e.textContent !== t) e.textContent = t;
      };
      put('.cd-count', text);
      put('.cd-plan', racePlan(laps));
      put('.cd-how', launchHow(controls));
      b.removeAttribute('aria-label');
      b.hidden = false;
      return;
    }
  } else if (session.roomPhase === 'Racing' && dropInShows(session)) {
    // br-654o.4: a newcomer dropped into a running round: where they are and the one thing to do, until they do it.
    const [head, how] = session.hud?.derby ? ['You’re in the derby!', `${goHow(controls)} to go · ram for points`] : ['You’re in, at the back!', `${goHow(controls)} to go · right stick steers`];
    if (b.dataset.launch !== 'dropin' || !b.querySelector('.di-head')) b.innerHTML = '<b class="di-head"></b><span class="di-how"></span>';
    b.dataset.launch = 'dropin';
    const hEl = b.querySelector<HTMLElement>('.di-head')!;
    if (hEl.textContent !== head) hEl.textContent = head;
    const wEl = b.querySelector<HTMLElement>('.di-how')!;
    const words = controls === 'dual' ? how : how.replace(' · right stick steers', '');
    if (wEl.textContent !== words) wEl.textContent = words;
    b.removeAttribute('aria-label');
    b.hidden = false;
    return;
  } else if (session.roomPhase === 'Lobby') {
    text = session.isReady ? 'Ready! Waiting for the others' : 'Tap Ready when you are';
    if (!session.isReady && app.querySelector('[data-act=ready]:not(:disabled):not([hidden])')) b.dataset.tap = 'ready';
  }
  if (tag) b.dataset.launch = tag;
  else delete b.dataset.launch;
  b.removeAttribute('aria-label');
  if (b.textContent !== text || b.childElementCount > 0) b.textContent = text;
  b.hidden = text === '';
}

/** br-654o.4: a newcomer who came in through the Join card (`session.claimedAt`; a reload or a resume did not) and
 *  was seated in a running round (`session.seatedIn`, the host's word with the seat) reads "You're in" with the one
 *  thing to do, for DROP_IN_SHOWN_MS from the moment they were seated or until the first push of a stick. */
let dropInDrove = false;
// br-654o.2.14: when the gap line began to say that no clock is running yet (it says so for a few seconds, then the gap
// is back).
let clockWaitsSince: number | null = null;
const CLOCK_WAITS_SHOWN_MS = 6_000;
const DROP_IN_SHOWN_MS = 12_000;
function dropInShows(session: Session): boolean {
  return session.claimedAt !== null && session.seatedIn === 'Racing' && session.seatedAt !== null && !dropInDrove && !!session.you && performance.now() - session.seatedAt < DROP_IN_SHOWN_MS;
}
/** The one thing that makes the car go, in the player's own controls. */
const goHow = (controls: 'dual' | 'classic' | 'buttons'): string => (controls === 'buttons' ? 'Hold Gas' : controls === 'dual' ? 'Left stick up' : 'Stick up');

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th, 21st. */
function ordinal(n: number): string {
  const t = n % 100;
  const suffix = t >= 11 && t <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

let leaveArmed = 0;
/** Leave needs a second tap within 3 s (no browser dialogs: they block the page). */
function confirmLeave(b = document.querySelector<HTMLElement>('[data-act=leave]')): boolean {
  const now = Date.now();
  if (now - leaveArmed < 3000) return true;
  leaveArmed = now;
  if (b) {
    // The icon button turns into words for three seconds, then goes back to its icon.
    const was = b.innerHTML;
    const wasIcon = b.classList.contains('icon');
    b.classList.remove('icon');
    b.textContent = 'Tap again to leave';
    setTimeout(() => {
      b.innerHTML = was;
      b.classList.toggle('icon', wasIcon);
    }, 3000);
  }
  return false;
}

/** Identify (R99): the timed high-exposure flash in your colour with "Cooee #N", as the TV shows it. */
function flash(app: HTMLElement, session: Session): void {
  const you = session.you;
  if (!you) return;
  const f = document.createElement('div');
  f.className = 'cooee-phone';
  f.dataset.overlay = 'flash';
  f.style.setProperty('--seat', hex(you.rgb));
  f.style.setProperty('--seat-on', seatOn(you.rgb));
  // The accepted mock's flash (phone.js `cooee`): the seat colour washes the screen, "Cooee #N" on a chip, and the line under it.
  f.innerHTML = `<i class="flash"></i><div class="lab"><b class="display">Cooee #${you.number}</b><span>That’s you on the TV</span></div>`;
  // It never covers your number or the tools: the strip stays on top.
  const bottoms = [...app.querySelectorAll('.strip, .tools')].map((e) => e.getBoundingClientRect().bottom);
  f.style.top = `${Math.max(0, ...bottoms)}px`;
  app.append(f);
  setTimeout(() => f.remove(), 1500);
}

/** R101: the first tap asks for full screen, landscape and a wake lock; each is a nicety where the phone allows it. */
let wake: WakeLockSentinel | null = null;
async function requestPlayMode(keepAwake = true): Promise<void> {
  if (!keepAwake) return;
  try {
    await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
  } catch {
    // iPhone Safari has no element full screen.
  }
  try {
    await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape');
  } catch {
    // Not allowed outside full screen on most phones.
  }
  await requestWake();
}

async function requestWake(): Promise<void> {
  try {
    wake = (await navigator.wakeLock?.request('screen')) ?? null;
  } catch {
    wake = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wake) void requestWake();
});

/** Test readout: whether a wake lock is held. */
export function wakeHeld(): boolean {
  return wake !== null && !wake.released;
}

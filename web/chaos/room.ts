import { mountAudio } from './audio';
import { rumbles } from './audio/hits';
import { HostHub, type HostPeer } from '../shared/transport';
import { paperQrCard } from '../shared/ui/qr';
import init, { controller_protocol, decode_controller, decode_controls, encode_boost_hud, encode_host } from './pkg/jj_chaos';
import { hasVehicle, rosterVehicle } from './vehicles';
import { neutral, type Frame, type Input } from './types';

type Source = { peer: HostPeer; source: number };
type Seat = {
  car: number;
  number: number;
  name: string;
  vehicle: string;
  rgb: [number, number, number];
  input: Input;
  seq?: number;
  action?: number;
  boostUntil: number;
  received: number;
  life: number;
};

const colours: Seat['rgb'][] = [[67, 212, 239], [255, 166, 67], [168, 230, 106], [241, 129, 189]];

export async function openParty(worker: Worker, panel: HTMLElement, firstPhone: number) {
  await init();
  mountAudio(worker);
  const connections = new Set<HostPeer>();
  const seats = new Map<string, Map<number, Seat>>();
  const left = new Set<HostPeer>();
  const joining = document.createElement('p');
  joining.className = 'joining';
  joining.setAttribute('role', 'status');
  joining.hidden = true;
  let nextNumber = 1;
  let latest: Frame | undefined;
  let sentHud = -Infinity;
  const key = ({ peer, source }: Source) => seats.get(peer.endpointId)?.get(source);

  function reply({ peer, source }: Source, message: unknown) {
    const channel = peer.channels.cmd;
    if (channel.readyState !== 'open') return;
    const bytes = encode_host(JSON.stringify(source === 1 ? message : { ForSource: { source, cmd: message } }));
    if (bytes.length) channel.send(bytes.slice());
  }

  function updateIdentity(seat: Seat) {
    worker.postMessage({ driver: { car: seat.car, name: seat.name, rgb: seat.rgb, vehicle: seat.vehicle } });
  }

  function state(source: Source, seat?: Seat) {
    reply(source, { RoomState: {
      phase: 'Racing', countdown_ms: null, results: null,
      you: seat ? {
        seat: seat.number, number: seat.number, name: seat.name,
        colour: { index: 0, rgb: seat.rgb }, camera: 'ThirdPerson',
        ready: true, sitting_out: false, round: 0, life: seat.life,
      } : null,
    } });
  }

  function welcome(source: Source, seat: Seat) {
    reply(source, { Welcome: { seat: seat.number, number: seat.number, source: source.source, colour: { index: 0, rgb: seat.rgb } } });
    state(source, seat);
  }

  const pickingName = () => [...hub.peers.values()].filter(peer => connections.has(peer) && !left.has(peer)
    && peer.pc.connectionState === 'connected' && !seats.get(peer.endpointId)?.size).length;

  function showJoining() {
    const count = pickingName();
    const text = count ? `${count} connecting` : '';
    if (joining.textContent === text) return;
    joining.textContent = text;
    joining.hidden = !count;
  }

  function neutralise(seat: Seat) {
    seat.input = neutral;
    seat.received = -Infinity;
    seat.boostUntil = 0;
    worker.postMessage({ car: seat.car, input: neutral });
  }

  function input(seat: Seat, now: number) {
    const control = now - seat.received > 250 ? neutral : { ...seat.input, boost: now < seat.boostUntil };
    worker.postMessage({ car: seat.car, input: control });
  }

  function command(source: Source, cmd: Record<string, any> | string) {
    const { peer } = source;
    let seat = key(source);
    if (typeof cmd === 'string') {
      if (seat && (cmd === 'Leave' || cmd === 'SitOut')) {
        seats.get(peer.endpointId)!.delete(source.source);
        if (cmd === 'Leave') left.add(peer);
        worker.postMessage({ driver: { car: seat.car, name: null } });
        if (cmd === 'SitOut') reply(source, 'Removed');
      }
      return;
    }
    if ('Claim' in cmd) {
      const name = validName(cmd.Claim.name);
      if (!name) return reply(source, { ClaimRejected: { reason: 'Name' } });
      if (!seat) {
        const used = new Set([...seats.values()].flatMap(sources => [...sources.values()].map(s => s.car)));
        let car = firstPhone;
        while (used.has(car)) car++;
        const number = nextNumber++;
        seat = { car, number, name, vehicle: rosterVehicle(car), rgb: colours[(number - 1) % colours.length]!, input: neutral,
          received: -Infinity, boostUntil: 0, life: 0 };
        seats.get(peer.endpointId)!.set(source.source, seat);
        updateIdentity(seat);
      }
      welcome(source, seat);
    } else if ('Ping' in cmd) {
      // A Pong is endpoint-wide even when the phone also carries hub sources.
      reply({ peer, source: 1 }, { Pong: { t: cmd.Ping.t, host_t: Math.floor(performance.now()) >>> 0 } });
    } else if (seat && 'SetName' in cmd) {
      const name = validName(cmd.SetName.name);
      if (name) { seat.name = name; updateIdentity(seat); state(source, seat); }
    } else if (seat && 'Pick' in cmd && !cmd.Pick.open && hasVehicle(cmd.Pick.vehicle)) {
      seat.vehicle = cmd.Pick.vehicle;
      updateIdentity(seat);
    } else if ('Practice' in cmd) {
      reply(source, { Practice: { on: false } });
    } else if (seat && 'Menu' in cmd && cmd.Menu.open) {
      neutralise(seat);
    } else if (seat && 'Action' in cmd) {
      const { action, kind, source: handle } = cmd.Action;
      if (handle !== source.source) return;
      if (action === seat.action) return;
      seat.action = action;
      const now = performance.now();
      const launch = typeof kind === 'object' && 'Wheelie' in kind;
      if (launch) { seat.boostUntil = now + 650; input(seat, now); }
      reply(source, { ActionResult: { action, outcome: launch
        ? { Applied: { tick: latest?.tick ?? 0 } }
        : { Rejected: { reason: 'NotAvailable' } } } });
    }
  }

  const hub = new HostHub({
    onRoom: ({ code, joinUrl }) => {
      const link = document.createElement('a');
      link.href = joinUrl;
      link.target = '_blank';
      link.rel = 'noopener';
      link.append(paperQrCard({ url: joinUrl, code, domain: new URL(joinUrl).host, size: 144 }));
      panel.replaceChildren(link, joining);
    },
    onPeerState: (peer, connection) => {
      if (connection !== 'failed' && connection !== 'closed' && connection !== 'disconnected') return;
      if (hub.peers.get(peer.endpointId) !== peer) return;
      for (const seat of seats.get(peer.endpointId)?.values() ?? []) neutralise(seat);
      if (connection === 'closed') connections.delete(peer);
    },
    onMessage: (peer, channel, data) => {
      if (hub.peers.get(peer.endpointId) !== peer) return;
      const source = { peer, source: 1 };
      const bytes = new Uint8Array(data);
      if (channel === 'cmd') {
        const decoded = decode_controller(bytes);
        if (!decoded) return;
        const cmd = JSON.parse(decoded);
        if (typeof cmd === 'object' && 'Hello' in cmd) {
          if (cmd.Hello.protocol !== controller_protocol()) return reply(source, { ClaimRejected: { reason: 'Build' } });
          if (cmd.Hello.endpoint !== peer.endpointId) return;
          connections.add(peer);
          let owned = seats.get(peer.endpointId);
          if (!owned) seats.set(peer.endpointId, owned = new Map());
          for (const [handle, seat] of owned) {
            seat.seq = seat.action = undefined;
            neutralise(seat);
            welcome({ peer, source: handle }, seat);
          }
          if (!owned.has(1)) state(source);
        } else if (connections.has(peer)) {
          if (typeof cmd === 'object' && 'ForSource' in cmd) {
            const { source: handle, cmd: inner } = cmd.ForSource;
            if (handle > 1 && !(typeof inner === 'object' && 'ForSource' in inner)) command({ peer, source: handle }, inner);
          } else command(source, cmd);
        }
      } else if (connections.has(peer)) {
        const decoded = decode_controls(bytes);
        if (!decoded) return;
        const now = performance.now();
        for (const sample of JSON.parse(decoded) as { source: number; seq: number; input: Input }[]) {
          const seat = key({ peer, source: sample.source });
          if (!seat) continue;
          const diff = seat.seq === undefined ? 1 : (sample.seq - seat.seq) & 0xffff;
          if (!diff || diff >= 0x8000) continue;
          seat.seq = sample.seq;
          seat.input = sample.input;
          seat.received = now;
          input(seat, now);
        }
      }
    },
  });

  await HostHub.endPrevious();
  await hub.open();
  const timer = setInterval(() => {
    const now = performance.now();
    showJoining();
    for (const owned of seats.values()) for (const seat of owned.values()) {
      if (seat.boostUntil && now >= seat.boostUntil) { seat.boostUntil = 0; input(seat, now); }
      if (now - seat.received > 250 && seat.received !== -Infinity) neutralise(seat);
    }
  }, 40);
  addEventListener('pagehide', () => { clearInterval(timer); hub.endOnUnload(); }, { once: true });

  return {
    inspect: () => ({ code: hub.code, url: hub.joinUrl, connecting: pickingName(), seats: [...seats.values()].flatMap(owned =>
      [...owned.values()].map(({ car, name, seq, input }) => ({ car, name, seq, input }))) }),
    update(frame: Frame) {
      if (frame.playback) return;
      const restarted = latest !== undefined && frame.tick < latest.tick;
      latest = frame;
      const now = performance.now();
      const buzz = rumbles(frame);
      for (const peer of hub.peers.values()) for (const [source, seat] of seats.get(peer.endpointId) ?? []) {
        const car = frame.cars[seat.car];
        if (!car?.active) continue;
        if (seat.life !== car.life || restarted) {
          seat.life = car.life;
          state({ peer, source }, seat);
        }
        const ms = buzz.get(seat.car);
        if (ms) reply({ peer, source }, { Rumble: { ms } });
        const channel = peer.channels.state;
        if (source === 1 && now - sentHud >= 100 && channel.readyState === 'open') channel.send(encode_boost_hud(car.boost).slice());
      }
      if (now - sentHud >= 100) sentHud = now;
    },
  };
}

function validName(raw: string) {
  return Array.from(raw.trim()).slice(0, 24).join('').replace(/[\p{Cc}\p{Cf}]/gu, '');
}

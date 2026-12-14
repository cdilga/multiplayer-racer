//! P1-W01: reliable per-source item facts. No periodic inventory flood or participant limit.
use super::Host;
use jj_protocol::{
    abi::{Channel, SimEvent, SimToMain},
    cmd::{ActionOutcome, ActionRejection, HostCmd},
    items::{Inventory, ItemDirection, ItemEvent, ItemEventKind},
};
use jj_sim::{CarId, UtilityKind, items::EventKind};
use jj_types::{SeatId, Tick};

impl Host {
    pub(super) fn inventory_for(&self, seat: SeatId) -> Inventory {
        let q = self
            .inputs
            .get(&seat)
            .and_then(|i| i.car)
            .map(|car| self.sim.items().queue(car.0))
            .unwrap_or_default();
        Inventory {
            front: q.front.map(|h| h.item),
            back: q.back.map(|h| h.item),
        }
    }

    fn send_item_command(&mut self, seat: SeatId, cmd: HostCmd) {
        let Some(endpoint) = self
            .seats
            .seat(seat)
            .and_then(|s| s.conn)
            .and_then(|conn| self.endpoint_of(conn))
        else {
            return;
        };
        if endpoint.0.starts_with("local:") {
            return;
        }
        self.out.push(SimToMain::Outbound {
            endpoint,
            channel: Channel::Cmd,
            bytes: self.seat_cmd(seat, cmd),
        });
    }

    pub(super) fn utility_outcome(&mut self, car: CarId, kind: UtilityKind) -> ActionOutcome {
        let before = self.sim.item_refusals().len();
        if self.sim.utility(car, kind) {
            ActionOutcome::Applied {
                tick: Tick(self.sim.tick()),
            }
        } else {
            let reason = if self.sim.item_refusals().len() > before {
                ActionRejection::Item {
                    reason: self.sim.item_refusals().last().expect("new refusal").2,
                }
            } else {
                ActionRejection::NotAvailable
            };
            ActionOutcome::Rejected { reason }
        }
    }

    pub(super) fn collect_items(&mut self) {
        let seats: Vec<_> = self.inputs.keys().copied().collect();
        for seat in seats {
            let inventory = self.inventory_for(seat);
            if self.sent_inventory.get(&seat) != Some(&inventory) {
                self.sent_inventory.insert(seat, inventory);
                self.send_item_command(seat, HostCmd::Inventory(inventory));
            }
        }
        let fresh = self.sim.items().events()[self.seen_item_events..].to_vec();
        self.seen_item_events += fresh.len();
        for e in fresh {
            let kind = match e.kind {
                EventKind::Picked => ItemEventKind::Picked,
                EventKind::Expired => ItemEventKind::Expired,
                EventKind::Used { direction } => {
                    // br-pz5a.3: the TV calls every use out over the car that made it (a bot's too).
                    let car = self
                        .sim
                        .items()
                        .effects()
                        .find(|x| x.id == e.effect)
                        .map(|x| x.car)
                        .or_else(|| {
                            self.inputs
                                .get(&e.owner.seat)
                                .and_then(|i| i.car)
                                .map(|c| c.0)
                        });
                    if let Some(car) = car {
                        let seat = self.seat_of_car(car);
                        self.events.push(SimEvent::ItemUsed {
                            car,
                            seat,
                            item: e.item,
                            forward: direction == UtilityKind::Forward,
                        });
                    }
                    ItemEventKind::Used {
                        direction: match direction {
                            UtilityKind::Forward => ItemDirection::Forward,
                            UtilityKind::Rear => ItemDirection::Rear,
                        },
                    }
                }
            };
            self.send_item_command(
                e.owner.seat,
                HostCmd::ItemEvent(ItemEvent {
                    tick: Tick(e.tick),
                    owner: e.owner.seat,
                    life: e.owner.life,
                    effect: e.effect,
                    item: e.item,
                    kind,
                }),
            );
        }
        // br-pz5a.3: every weapon hit goes to the TV (who hit whom with what) and to both phones: the thrower's says it
        // landed, the victim's what got it (the event's owner is the thrower's seat).
        let hits = self.sim.items().hits()
            [self.seen_item_hits.min(self.sim.items().hits().len())..]
            .to_vec();
        self.seen_item_hits += hits.len();
        for h in hits {
            self.events.push(SimEvent::ItemHit {
                by: h.by,
                victim: h.victim,
                item: h.item,
            });
            let victim_seat = self.seat_of_car(h.victim);
            let event = HostCmd::ItemEvent(ItemEvent {
                tick: Tick(h.tick),
                owner: h.owner.seat,
                life: h.owner.life,
                effect: h.effect,
                item: h.item,
                kind: ItemEventKind::Hit {
                    target: victim_seat,
                },
            });
            self.send_item_command(h.owner.seat, event.clone());
            if let Some(v) = victim_seat.filter(|&v| v != h.owner.seat) {
                self.send_item_command(v, event);
            }
        }
        // br-654o.1.2.1: a weapon the 3 s hit shield refused goes to the TV, which says so over both cars.
        let shielded = self.sim.items().shielded();
        let from = self.seen_item_shielded.min(shielded.len());
        let refused: Vec<_> = shielded[from..].to_vec();
        self.seen_item_shielded += refused.len();
        for h in refused {
            self.events.push(SimEvent::ItemShielded {
                by: h.by,
                victim: h.victim,
                item: h.item,
            });
        }
    }
}

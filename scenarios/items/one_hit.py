#!/usr/bin/env python3
"""Writes the one-hit fixtures (br-654o.1.1): scenarios/items/one-hit-<item>.json, one per offensive item.

Each is the same race twice: a Cruz on the autopilot down the greybox's main straight at racing speed, hit once by one
item, and (the `no-action` baseline) the same run with the item never used. What the hit cost is read in time, not
metres: `windowS` after the hit the car must be past where the un-hit car was `costMaxS` earlier (the cap on one hit)
and short of where it was `costMinS` earlier (a hit a player notices). And control comes back: `controlBackS` after
the hit the car is on its wheels, driving forward and not sliding; `racingAgainS` after it, back at racing speed.
The bands are assets/items/balance.json's `oneHit`. Rerun after changing a band or the setup:
    python3 scenarios/items/one_hit.py
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
BANDS = json.loads((HERE / "../../assets/items/balance.json").read_text())["oneHit"]
HZ = 120
GO = 240          # both cars are out of spawn protection and placed on the straight
USE = 250         # the flick starts
AWAY = 262        # the thrower is taken off the road, so only the item touches the car (a boomerang flies in its
                  # thrower's frame, so its thrower leaves just after the hit instead)
WINDOW_S = BANDS["windowS"]

# item: (the thrower is behind and uses it forward | ahead and drops it; the tick its hit lands, read from a run's
# `items.hits` and checked by the run: the fixture's first observation is that tick and must show the hit)
ITEMS = {
    "magpie": ("behind", 335),
    "thong": ("behind", 358),
    "boomerang": ("behind", 314),
    "bunger": ("behind", 358),
    "pie": ("ahead", 306),
    "esky": ("ahead", 405),
}


def fixture(item, where, hit):
    ticks = lambda seconds: round(seconds * HZ)
    back, racing, end = hit + ticks(BANDS["controlBackS"]), hit + ticks(BANDS["racingAgainS"]), hit + ticks(WINDOW_S)
    away = hit + 12 if item == "boomerang" else AWAY
    # Car 0 is hit; car 1 throws. 25 m apart at 35 m/s, heading east along z = 0.
    victim_x, thrower_x = (-20.0, -45.0) if where == "behind" else (-45.0, -20.0)
    flick = [0, 1] if where == "behind" else [0, -1]
    pose = lambda x: {"x": x, "y": 0.1, "z": 0.0, "headingDeg": 90}
    verb = "uses it forward from 25 m behind" if where == "behind" else "drops it from 25 m ahead"
    return {
        "scenario": f"one-hit-{item}",
        "what": (
            f"br-654o.1.1: what one {item} hit costs. Car 0 is on the autopilot down the greybox's main straight at "
            f"racing speed; car 1 {verb} at tick {USE} and is then taken off the road, so only the item touches car 0 "
            f"(the hit lands at tick {hit}). Against the same run with the item never used, {WINDOW_S:g} s after the hit "
            f"car 0 is past where the un-hit car was {BANDS['costMaxS']:g} s earlier (the cap on one hit) and short of "
            f"where it was {BANDS['costMinS']:g} s earlier (a hit a player notices). {BANDS['controlBackS']:g} s after "
            f"the hit it is on its wheels, driving forward at {BANDS['controlBackMinMps']:g} m/s or more and not "
            f"sliding; {BANDS['racingAgainS']:g} s after it, at {BANDS['racingAgainMinMps']:g} m/s or more; never "
            f"wrecked, rolled or put back. Bands: assets/items/balance.json `oneHit`; written by "
            f"scenarios/items/one_hit.py."
        ),
        "map": "maps/greybox-loop.json",
        "seed": 654,
        "ticks": end,
        "cars": [{"routePoint": 120, "lateral": 0}, {"routePoint": 170, "lateral": 0}],
        "race": {"atTick": 0, "laps": 99},
        "place": [
            {"tick": GO, "car": 0, "pose": pose(victim_x), "linvel": [35, 0, 0]},
            {"tick": GO, "car": 1, "pose": pose(thrower_x), "linvel": [35, 0, 0]},
            {"tick": away, "car": 1, "pose": {"x": -31.1, "y": 0.1, "z": 55.0, "headingDeg": -90}},
        ],
        "autopilot": [{"tick": GO, "car": 0, "on": True}],
        "pickups": [{"tick": GO + 1, "car": 1, "seat": 2, "item": item}],
        "inputs": [
            {"car": 1, "fromTick": 0, "toTick": GO, "stick": [0, 0]},
            {"car": 1, "fromTick": GO, "toTick": USE, "stick": [0, 1]},
            {"car": 1, "fromTick": USE, "toTick": USE + 8, "stick": [0, 1], "action": flick},
            {"car": 1, "fromTick": USE + 8, "toTick": away, "stick": [0, 1]},
            {"car": 1, "fromTick": away, "stick": [0, 0]},
        ],
        "observe": [hit],
        "expect": [
            {"car": 0, "metric": "wrecks", "min": 0, "max": 0},
            {"car": 0, "metric": "recoveries", "min": 0, "max": 0},
            {"car": 0, "metric": "minUpY", "min": 0.7, "max": 1.001},
            {"car": 0, "atTick": back, "metric": "forwardSpeed", "min": BANDS["controlBackMinMps"], "max": 80},
            {"car": 0, "atTick": back, "metric": "slipDeg", "min": 0, "max": 8},
            {"car": 0, "atTick": back, "metric": "wheelsInContact", "min": 4, "max": 4},
            {"car": 0, "atTick": racing, "metric": "forwardSpeed", "min": BANDS["racingAgainMinMps"], "max": 80},
        ],
        "baselines": {
            "kinds": ["no-action"],
            "every": True,
            "differ": [
                {"car": 0, "metric": "progressM", "more": True, "by": 0,
                 "baselineAtTick": end - ticks(BANDS["costMaxS"])},
                {"car": 0, "metric": "progressM", "less": True, "by": 0,
                 "baselineAtTick": end - ticks(BANDS["costMinS"])},
            ],
        },
    }


for item, (where, hit) in ITEMS.items():
    path = HERE / f"one-hit-{item}.json"
    path.write_text(json.dumps(fixture(item, where, hit), indent=1) + "\n")
    print(path.name)

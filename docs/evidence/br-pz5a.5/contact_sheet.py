#!/usr/bin/env python3
"""br-pz5a.5 contact sheet: twelve prepared tracks side by side, from the variety probe's `SKETCH` lines.

    cargo test -p jj-procgen --release --test variety_probe -- --ignored --nocapture > probe.txt
    python3 docs/evidence/br-pz5a.5/contact_sheet.py probe.txt docs/evidence/br-pz5a.5/contact-sheet.png

Each tile is one seed: the plan view (road coloured by height, low blue to high red, on the tile's own scale and with
its range printed), fork and cut branches (green and lime), loops (magenta rings), set pieces and jumps (orange), bridges
(white) and every crashable prop (a dot by kind), and under it the lap's height profile on a shared vertical scale (each from its
lowest point) so the relief compares across tiles. Plain Pillow, no other dependency.
"""
import json
import sys

from PIL import Image, ImageDraw

TILE_W, PLAN_H, PROFILE_H, PAD = 480, 400, 110, 10
COLS = 4
PROP_COLOURS = {
    "generic/cone": (255, 140, 0),
    "generic/bin": (240, 220, 40),
    "town/bin-red": (220, 40, 40),
    "town/mailbox": (90, 90, 255),
    "outback_bitumen/reflector-post": (250, 250, 250),
    "outback_bitumen/delineator": (255, 230, 120),
}
FEATURE_COLOURS = {
    "SetPiece": (255, 150, 30),
    "Jump": (255, 200, 60),
    "Bridge": (255, 255, 255),
    "Loop": (230, 60, 230),
    "Crest": (150, 150, 150),
    "Whoops": (150, 150, 150),
    "CreekDip": (80, 160, 255),
}


def ramp(t):
    """Low (blue) to high (red) through green and yellow."""
    stops = [(40, 90, 220), (40, 180, 120), (240, 220, 60), (230, 60, 40)]
    t = min(max(t, 0.0), 1.0) * (len(stops) - 1)
    i = min(int(t), len(stops) - 2)
    f = t - i
    a, b = stops[i], stops[i + 1]
    return tuple(int(a[k] + (b[k] - a[k]) * f) for k in range(3))


def main(src, dst):
    sketches = []
    for line in open(src, encoding="utf-8"):
        if line.startswith("SKETCH "):
            sketches.append(json.loads(line[7:]))
    sketches.sort(key=lambda s: s["seed"])
    sketches = sketches[:12]
    if not sketches:
        sys.exit("no SKETCH lines")
    rows = (len(sketches) + COLS - 1) // COLS
    tile_h = PLAN_H + PROFILE_H + 3 * PAD + 16
    img = Image.new("RGB", (COLS * TILE_W, rows * tile_h), (24, 24, 30))
    d = ImageDraw.Draw(img)
    # The profiles share one vertical scale (the largest relief among the tiles), each from its own lowest point.
    span = max(max(p[1] for p in s["route"]) - min(p[1] for p in s["route"]) for s in sketches)
    for k, s in enumerate(sketches):
        ox, oy = (k % COLS) * TILE_W, (k // COLS) * tile_h
        route = s["route"]
        xs = [p[0] for p in route] + [q[0] for f in s["forks"] for q in f["path"]]
        zs = [p[2] for p in route] + [q[1] for f in s["forks"] for q in f["path"]]
        x0, x1, z0, z1 = min(xs), max(xs), min(zs), max(zs)
        scale = min((TILE_W - 2 * PAD) / max(x1 - x0, 1), (PLAN_H - 2 * PAD) / max(z1 - z0, 1))
        cx = ox + TILE_W / 2 - (x0 + x1) / 2 * scale
        cz = oy + PAD + 16 + PLAN_H / 2 - (z0 + z1) / 2 * scale

        def at(x, z):
            return (cx + x * scale, cz + z * scale)

        ys = [p[1] for p in route]
        lo, hi = min(ys), max(ys)
        n = len(route)
        for i in range(n):
            a, b = route[i], route[(i + 1) % n]
            d.line([at(a[0], a[2]), at(b[0], b[2])], fill=ramp((a[1] - lo) / max(hi - lo, 1)), width=4)
        for f in s["forks"]:
            pts = [at(q[0], q[1]) for q in f["path"]]
            d.line(pts, fill=(170, 255, 60) if f["cut"] else (60, 220, 90), width=3)
        for kind, x, z in s["features"]:
            c = FEATURE_COLOURS.get(kind)
            if not c:
                continue
            px, pz = at(x, z)
            r = 9 if kind == "Loop" else 5
            if kind == "Loop":
                d.ellipse([px - r, pz - r, px + r, pz + r], outline=c, width=3)
            else:
                d.rectangle([px - r, pz - r, px + r, pz + r], outline=c, width=2)
        for kind, x, z in s["props"]:
            px, pz = at(x, z)
            c = PROP_COLOURS.get(kind, (200, 200, 200))
            d.ellipse([px - 1.6, pz - 1.6, px + 1.6, pz + 1.6], fill=c)
        start = at(route[0][0], route[0][2])
        d.ellipse([start[0] - 4, start[1] - 4, start[0] + 4, start[1] + 4], outline=(255, 255, 255), width=2)
        length = sum(
            ((route[(i + 1) % n][0] - route[i][0]) ** 2 + (route[(i + 1) % n][2] - route[i][2]) ** 2) ** 0.5
            for i in range(n)
        )
        cuts = sum(1 for f in s["forks"] if f["cut"])
        loops = sum(1 for f in s["features"] if f[0] == "Loop")
        title = (
            f"seed {s['seed']}  {s['personality']}  {length:.0f} m  relief {hi - lo:.0f} m  "
            f"forks {len(s['forks']) - cuts} cuts {cuts} loops {loops}  props {len(s['props'])}"
        )
        d.text((ox + PAD, oy + 4), title, fill=(235, 235, 235))
        # The height profile, on the sheet's shared vertical scale.
        py0 = oy + PAD + 16 + PLAN_H + PAD
        d.rectangle([ox + PAD, py0, ox + TILE_W - PAD, py0 + PROFILE_H], outline=(70, 70, 80))
        pts = []
        acc = 0.0
        for i in range(n):
            if i:
                acc += ((route[i][0] - route[i - 1][0]) ** 2 + (route[i][2] - route[i - 1][2]) ** 2) ** 0.5
            px = ox + PAD + acc / max(length, 1) * (TILE_W - 2 * PAD)
            py = py0 + PROFILE_H - (route[i][1] - lo) / max(span, 1) * PROFILE_H
            pts.append((px, py))
        d.line(pts, fill=(240, 200, 90), width=2)
    img.save(dst)
    print(f"{dst}: {len(sketches)} tiles, profile scale 0..{span:.0f} m")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])

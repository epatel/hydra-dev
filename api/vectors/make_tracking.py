#!/usr/bin/env python3
"""Makes tracking-v1.json: movements with known answers. Run it after changing [calibration].

It starts from the true path and works out what the device would send. It must not
use a reader: then the file would only prove that the reader agrees with itself.
"""
import json, math, random, struct, tomllib
from pathlib import Path

HERE = Path(__file__).resolve().parent
cal = tomllib.loads((HERE.parent / "hydra-usb/v1.toml").read_text(encoding="utf-8"))["calibration"]
LEVEL, DOCK, REST = cal["level"], cal["dock"], cal["dock_reports"]
RIGHT, LEFT = tuple(DOCK), (-DOCK[0], DOCK[1], DOCK[2])
random.seed(7)


def times(a, b):
    w, x, y, z = a
    W, X, Y, Z = b
    return (w*W - x*X - y*Y - z*Z, w*X + x*W + y*Z - z*Y, w*Y - x*Z + y*W + z*X, w*Z + x*Y - y*X + z*W)


def turn(x, y, z):  # rotation vector in radians
    a = math.sqrt(x*x + y*y + z*z)
    k = math.sin(a / 2) / a if a else 0
    return (math.cos(a / 2), x*k, y*k, z*k)


def path(start, end, n, bend=(0, 0, 0)):  # n steps after start, up to and including end
    return [tuple(s + (e - s) * i / n + b * math.sin(math.pi * i / n) for s, e, b in zip(start, end, bend)) for i in range(1, n + 1)]


def circle(start, n):  # once around the base
    r, a0 = math.hypot(start[0], start[1]), math.atan2(start[1], start[0])
    return [(r * math.cos(a0 + 2*math.pi*i/n), r * math.sin(a0 + 2*math.pi*i/n), start[2] + 0.25 * math.sin(4*math.pi*i/n)) for i in range(1, n + 1)]


def movement(name, sensors, mirrored):
    """sensors: for each, the true path and [(first report, hand)] from when it is calibrated."""
    n = len(sensors[0][0])
    assert all(len(p) == n for p, _ in sensors)
    reports, truth = [], []
    for i in range(n):
        data, now = bytes(8), []
        for s, (points, hands) in enumerate(sensors):
            mm = [round(v * 1000) for v in points[i]]
            angle = turn(0.9 * math.sin(i / 40 + s), 0.7 * math.sin(i / 55), 0.8 * math.cos(i / 35))
            side = mirrored(s, i)
            raw = times(angle, LEVEL)
            sent = [round(v * 32767) for v in (raw[0], raw[1], -raw[2], -raw[3])]
            data += struct.pack("<7hB2hB", side*mm[0], -side*mm[1], -side*mm[2], *sent, 0, 0, 0, 0) + bytes(2)
            hand = next((h for at, h in reversed(hands) if i >= at), "")
            pos = [v / 1000 for v in mm] if hand else [side * v / 1000 for v in mm]
            now.append({"sensor": s, "pos": [v + 0.0 for v in pos], "quat": [round(v, 5) + 0.0 for v in (angle if hand else raw)],
                        "calibrated": bool(hand), "hand": hand})
        reports.append(data.hex())
        truth.append(now)
    edges = {at + d for _, hands in sensors for at, _ in hands for d in (-1, 0)}
    show = sorted({i for i in range(0, n, 10)} | {i for i in edges if 0 <= i < n} | {n - 1})
    return {"name": name, "reports": reports, "expect": [{"after_report": i, "controllers": truth[i]} for i in show]}


def flips(seed, chance):  # the device switches side at random
    r = random.Random(seed)
    table = {}
    for s in (0, 1):
        side = 1
        for i in range(2000):
            side = -side if r.random() < chance else side
            table[s, i] = side
    return lambda s, i: table[s, i]


held_left, held_right = (-0.2, -0.35, 0.1), (0.2, -0.35, 0.1)
around = lambda dent, held: [dent] * REST + path(dent, held, 30) + circle(held, 160)
first = [around(LEFT, held_left) + path(held_left, RIGHT, 40) + [RIGHT] * REST, around(RIGHT, held_right) + [held_right] * (40 + REST)]
# The last step of the path is already at the dent, so that rest is one report longer.
swapped = 100 + 30 + 160 + 40 - 1 + REST - 1
slid = tuple(v + d for v, d in zip(LEFT, (-0.008, 0, 0)))
off = (RIGHT[0] + 0.09, RIGHT[1], RIGHT[2])
second = [[RIGHT] * REST + path(RIGHT, held_right, 80), [LEFT] * 50 + [slid] * REST + path(slid, held_left, 30)]
through = path((0.3, -0.06, -0.057), (-0.3, -0.06, -0.057), 150)
# Rests well away from the dent but close enough, and creeps 2 mm every 20 reports.
# Compared with where the rest began, that is more than DOCK_JITTER at 60 and 120.
loose = (RIGHT[0] + 0.055, RIGHT[1], RIGHT[2])
creep = [(LEFT[0] - 0.002 * min(i // 20, 7), LEFT[1], LEFT[2]) for i in range(240)]
out = {"description": "Movements that start with fresh state. Report numbers count from 0. Compare numbers to within 0.0006.",
       "movements": [
           movement("rest, circle the base, then sensor 0 is put down on the other side",
                    [(first[0], [(REST - 1, "left"), (swapped, "right")]), (first[1], [(REST - 1, "right")])], flips(1, 0.06)),
           movement("starts mirrored with the sides swapped, and sensor 1 slides while it rests",
                    [(second[0], [(REST - 1, "right")]), (second[1], [(50 + REST - 1, "left")])], lambda s, i: -1),
           movement("never calibrated: sensor 0 passes both dents, sensor 1 rests too far away",
                    [(through, []), ([off] * 150, [])], lambda s, i: 1),
           movement("sensor 0 rests loosely, sensor 1 creeps so that its rest starts again twice",
                    [([loose] * 240, [(REST - 1, "right")]), (creep, [(120 + REST - 1, "left")])], lambda s, i: 1 if s else -1)]}
text = json.dumps(out, separators=(",", ":")).replace('{"name"', '\n{"name"').replace('{"after_report"', '\n{"after_report"')
(HERE / "tracking-v1.json").write_text(text + "\n", encoding="utf-8")
print(f"tracking-v1.json, {len(text) // 1024} KB")

#!/usr/bin/env python3
"""Spoken test that measures the Hydra's axes. Takes about a minute.

Needs numpy. Uses the RIGHT controller. Saves the raw recording to axistest.jsonl.
"""
import json, subprocess, sys, threading, time
from pathlib import Path
import numpy as np

HERE = Path(__file__).resolve().parent
START = "Back to the start position."
STEPS = [("dock", "Rest both controllers in the dents on the base."),
         ("s0", "Pick up the right controller. Hold it in front of the base, pointing at the base. This is the start position."),
         ("right", "Move it right, twenty centimetres, and hold."), ("s1", START),
         ("up", "Move it up, twenty centimetres, and hold."), ("s2", START),
         ("away", "Push it forward, away from you, ten centimetres, and hold."), ("s3", START),
         ("nose up", "Tilt the nose up, and hold."), ("s4", START),
         ("turn left", "Turn the nose left, and hold."), ("s5", START),
         ("roll right", "Roll it clockwise, to the right, and hold.")]
MOVES = [("right", "s0"), ("up", "s1"), ("away", "s2")]
TURNS = [("nose up", "s3"), ("turn left", "s4"), ("roll right", "s5")]


def rotvec(q1, q0):
    """Rotation from q0 to q1 about base-frame axes, in degrees."""
    w1, v1, w0, v0 = q1[0], q1[1:], q0[0], -q0[1:]
    w = w1 * w0 - v1 @ v0
    v = w1 * v0 + w0 * v1 + np.cross(v1, v0)
    if w < 0:
        w, v = -w, -v
    n = np.linalg.norm(v)
    return np.degrees(2 * np.arctan2(n, w)) * v / n if n > 1e-9 else np.zeros(3)


def analyse(rows, holds):
    """rows: (time, sample). holds: name -> (start, end) time."""
    tracks = []
    for s in (0, 1):
        d = [(t, r) for t, r in rows if r["sensor"] == s]
        T, P, Q = np.array([t for t, _ in d]), np.array([r["pos"] for _, r in d]), np.array([r["quat"] for _, r in d])
        flips = 0
        for i in range(1, len(P)):  # undo mirror jumps, relative to the first sample
            if np.linalg.norm(-P[i] - P[i - 1]) < np.linalg.norm(P[i] - P[i - 1]):
                P[i], flips = -P[i], flips + 1
            if Q[i] @ Q[i - 1] < 0:
                Q[i] = -Q[i]
        pose = {}
        for name, (a, b) in holds.items():
            m = (T >= a) & (T <= b)
            q = Q[m].mean(axis=0)
            pose[name] = (P[m].mean(axis=0), q / np.linalg.norm(q), np.ptp(P[m], axis=0).max())
        tracks.append(pose)
        print(f"sensor {s}: docked pos {pose['dock'][0].round(3)} (distance {np.linalg.norm(pose['dock'][0]):.3f} m) "
              f"quat {pose['dock'][1].round(3)}, samples mirrored vs first: {flips}")
    moved = [np.linalg.norm(t["s0"][0] - t["dock"][0]) for t in tracks]
    s = int(np.argmax(moved))
    print(f"right-hand controller is sensor {s} (moved {moved[s]:.2f} m, other {moved[1 - s]:.2f} m)")
    pose = tracks[s]
    print("start pos", pose["s0"][0].round(3))
    print("moves, change in x y z (m); expect +x, +z, +y:")
    for name, ref in MOVES:
        print(f"  {name:10}", (pose[name][0] - pose[ref][0]).round(3), f"shake {pose[name][2]:.3f}")
    print("turns, x y z rotation (degrees); expect +x, +z, +y:")
    for name, ref in TURNS:
        print(f"  {name:10}", rotvec(pose[name][1], pose[ref][1]).round(0), f"shake {pose[name][2]:.3f}")


def main():
    rows, holds = [], {}
    proc = subprocess.Popen([str(HERE.parent / "build/hydra"), "--json", "--raw"], stdout=subprocess.PIPE, text=True)

    def read():
        for line in proc.stdout:
            rows.append((time.monotonic(), json.loads(line)))
    reader = threading.Thread(target=read, daemon=True)
    reader.start()
    try:
        deadline = time.monotonic() + 15
        while not rows:
            if time.monotonic() > deadline or proc.poll() is not None:
                sys.exit("No motion data from the Hydra. Is it plugged in?")
            time.sleep(0.1)
        for name, text in STEPS:
            print(text, flush=True)
            subprocess.run(["say", text])
            time.sleep(4 if name in ("dock", "s0") else 2)
            now = time.monotonic()
            holds[name] = (now - 0.7, now)
        subprocess.run(["say", "Done, thank you."])
    finally:
        proc.terminate()
        proc.wait()
        reader.join(2)
    with open(HERE / "axistest.jsonl", "w") as f:
        f.write(json.dumps({"holds": holds}) + "\n")
        for t, r in rows:
            f.write(json.dumps({"t": t, **r}) + "\n")
    analyse(rows, holds)


if __name__ == "__main__":
    main()

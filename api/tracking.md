# Calibration and the mirror fix

How to turn decoded reports into positions and angles you can trust. Every reader needs this. The
names in capitals are constants from the `[calibration]` part of
[hydra-usb/v1.toml](hydra-usb/v1.toml).

## Why it is needed

The base station measures a magnetic field that is the same at a point `p` and at `-p`, the point
straight through the centre of the base on the other side. So the device can report either one, and
it can switch between them at any time. Nothing in the report tells you which it is.

A known starting place settles it. The base has two dents for the controllers, in front of and below
its centre. A controller that lies still there must be at the dent, not at its mirror image. From
then on, follow the movement: the real position is the one closer to the last real position.

```mermaid
flowchart TD
  R[Decoded report] --> F[Convert to the output axes]
  F --> D{Has it rested at a dent<br/>for DOCK_REPORTS reports?}
  D -->|just now| S[Set mirror, last position and hand]
  D -->|no| C{Calibrated before?}
  C -->|no| U[Report as it is, calibrated = false]
  C -->|yes| M
  S --> M[Take p or -p, whichever is closer to the last position]
  M --> L[Turn the angle relative to LEVEL, calibrated = true]
```

## Axes

The device uses x right, y toward the player, z down. The output uses x right, y away from the
player, z up. For every report:

```
pos  = ( x, -y, -z)      in metres
quat = (w, x, -y, -z)    then divide by its length, unless that is 0
```

## State

Keep this for each controller, and run every report through it. Skipping reports makes the resting
time wrong and the steps between positions larger. Start again when the device is unplugged, but not
when the data only pauses.

| Name | Start | Meaning |
|---|---|---|
| `calibrated` | false | It has rested in a dent at least once |
| `still` | 0 | How many reports in a row it has rested |
| `anchor` | | Where this rest began |
| `mirror` | | `1` or `-1`: what to multiply the reported position by |
| `last` | | The last real position |
| `hand` | empty | `left` or `right` |

## Step 1: resting in a dent

```
m = -1 if pos.y + pos.z > 0 else 1        # the dents have y and z below zero
d = pos * m                               # where it is, if it is in a dent

if distance((|d.x|, d.y, d.z), DOCK) >= DOCK_RADIUS:
    still = 0
else if still == 0 or distance(d, anchor) > DOCK_JITTER:
    anchor = d                            # the rest begins here
    still = 1
else if still < DOCK_REPORTS:
    still = still + 1
    if still == DOCK_REPORTS:
        mirror = m
        last = d
        hand = "right" if d.x > 0 else "left"
        calibrated = true
```

- `DOCK` is the right dent. `|d.x|` makes the same test work for the left one.
- The report that completes the rest is already calibrated.
- This keeps running after calibration. Each new rest corrects the mirror and the hand, so a player
  can fix wrong tracking by putting the controllers down.
- `still` stops at `DOCK_REPORTS`, so one rest calibrates only once.
- Do not learn the angle here. Controllers lie loosely in the dents, and it would spoil the aim.

If it is not calibrated after this step, output the position and angle as converted, with
`calibrated` false and an empty `hand`.

## Step 2: the mirror fix

```
p = pos * mirror
if distance(-p, last) < distance(p, last):
    p = -p
    mirror = -mirror
last = p                                  # output this position
```

The angle needs no such fix: it is the same for both positions.

## Step 3: the angle

`LEVEL` is what the sensor reports when the controller is level and points away from the player. It is
the same for both controllers. Turn the angle relative to it:

```
out = quat * conjugate(LEVEL)             # conjugate: (w, -x, -y, -z)
```

The order matters. For `q = a * b`:

```
q.w = a.w*b.w - a.x*b.x - a.y*b.y - a.z*b.z
q.x = a.w*b.x + a.x*b.w + a.y*b.z - a.z*b.y
q.y = a.w*b.y - a.x*b.z + a.y*b.w + a.z*b.x
q.z = a.w*b.z + a.x*b.y - a.y*b.x + a.z*b.w
```

`q` and `-q` are the same rotation, and the device can switch between them. When you average or
compare angles, first flip one if their dot product is negative.

## Limits

- Near the centre of the base, `p` and `-p` are close together, and a fast movement there can pick the
  wrong one. Resting in the dents corrects it.
- The constants come from one device. `LEVEL` tilts up or down by a few degrees between people's
  idea of level, so an application that aims should calibrate its own aim, as the duck range does.
- Metal and electronics near the base bend the readings.

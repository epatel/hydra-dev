# hydra-hardware

What the Razer Hydra sends and how it behaves, measured on a real unit in December 2026.

Protocol facts come from VRPN's `vrpn_Tracker_RazerHydra.C` (BSL-1.0). VRPN's axis signs, dock
distance and left/right sensor order did not match this unit. Trust the values here.

## USB

- Vendor `0x1532`, product `0x0300`, two HID interfaces, no report IDs:
  - control: usage 1/5, 12-byte input, one 90-byte feature report
  - motion: usage 1/0, 52-byte input, about 250 reports a second
- It starts as a gamepad. To stream motion, send a 90-byte feature report to the control
  interface: byte 5 = `1`, 7 = `4`, 8 = `3`, 88 = `6` (XOR of the others). Byte 8 = `0` and
  byte 88 = `5` returns to gamepad mode. It can take a few seconds to react.
- It may already be streaming when a program starts. Listen for 1 s before asking.
- macOS lets several programs read it at once.

## Report

Two 22-byte blocks at offsets 8 (sensor 0) and 30 (sensor 1), little-endian:

| Offset | Type | Value |
|---|---|---|
| 0 | 3 × int16 | position in mm: x right, y toward the player, z **down** |
| 6 | 4 × int16 | quaternion w x y z, 32768 = 1 |
| 14 | uint8 | buttons: 01 bumper, 04 `1`, 08 `2`, 02 `3`, 10 `4`, 20 middle, 40 stick |
| 15 | 2 × int16 | stick x, y |
| 19 | uint8 | trigger, 0 to 255 |

The readers output x right, y away, z up: negate y and z of both position and quaternion.
Trigger, position and rotation are confirmed on the device. The button bits are from VRPN and
not confirmed.

## Mirrored positions

- The magnetic field is the same at `p` and `-p`, so the base may report either, and can switch.
- A known starting place settles it. After that, follow whichever is closer to the last position.
- The base has two shallow dents. A controller lying in one is at x = ±0.043, y = -0.060,
  z = -0.057 m, in reader axes. They do not hold it firmly: expect a few cm and some twist.
- So the dents decide only the side and which mirror image is real. Accept 7 cm around the spot,
  lying still for 100 reports. Never take the angle reference from how a controller lies there.

## Angles

- The sensor is mounted the same way in both controllers. One constant, `LEVEL`, fits both, and
  either controller can be the left or the right one. The side it rests on names it.
- `LEVEL` was found from both controllers in the dents: they mirror each other (12° roll each
  way), so the angle halfway has no roll or yaw. Its pitch, 24.5°, is only estimated from a
  person aiming at the base.
- Metal and electronics near the base bend the readings.

## Not verified

- Windows. The browser version works with a real Hydra (tested by hand, December 2026).
- Only one unit was measured. Another may have a slightly different `LEVEL`.

To measure the axes again, run `make hydra && python3 mac/axistest.py` (needs numpy): it speaks instructions and
prints which axis each movement changed.

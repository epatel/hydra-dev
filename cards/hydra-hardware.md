# hydra-hardware

What the Razer Hydra sends and how it behaves, measured on a real unit in December 2026.

Protocol facts come from VRPN's `vrpn_Tracker_RazerHydra.C` (BSL-1.0). VRPN's axis signs, dock
distance and left/right sensor order did not match this unit. Trust the values here.

## USB

- Vendor `0x1532`, product `0x0300`, two HID interfaces, no report IDs:
  - control: usage 1/5, 12-byte input, one 90-byte feature report
  - motion: usage 1/0, 52-byte input, about 250 reports a second
- It starts as a gamepad. To stream motion, send a 90-byte feature report to the control
  interface. It can take a few seconds to react.
- It may already be streaming when a program starts. Listen for 1 s before asking.
- macOS lets several programs read it at once.

## Report

`api/hydra-usb/v1.toml` defines the bytes, the button bits, the start command and the measured
constants. `api/README.md` shows them as tables. The device sends x right, y toward the player,
z **down**.

The readers output x right, y away, z up: negate y and z of both position and quaternion.
Position, rotation, triggers, buttons and stick directions are all confirmed on the device.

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

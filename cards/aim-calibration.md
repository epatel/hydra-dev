# aim-calibration

How the duck range works out where on the screen a controller points (`web/aim.js`, `web/game.html`).

## Trigger

After the title click, unless saved aim fits this window. Again on the C key, or when the window
changes size.

## Steps

1. Both controllers must have a hand, which they get by lying in the dents on the base.
2. The player aims both controllers at five targets, four near the corners and one in the
   middle, and squeezes each trigger once per target.
3. `calibrate` fits 11 numbers to those 10 shots by least squares: screen centre (3), rotation
   (3), log of the width (1) and a constant aim error for each hand (2 + 2).
4. `aimAt` turns a pose into fractions of the screen, or null when pointing away from it.

## Invariants

- Axes in `aim.js` are x right, y up, z toward the player, and a controller points along -z.
  Convert reader data with `fromReader` first.
- The distance to the screen comes only from the gap between the two hands. One controller
  alone, or two held together, cannot measure it.
- `GUESS` and `SPREAD` keep the fit sane when the shots say little. They assume the screen is
  roughly in front of the player and behind the base.
- A shot uses the aim from 40 to 130 ms before the squeeze, because squeezing moves the hand.
- Saved aim is valid only for the same window size and the same angle reference. When `LEVEL`
  changes in the readers, raise the `ref` number in `game.html` (two places) so that old aim is
  dropped. The best score is kept.

## Failure modes

- Good in the middle and off at the edges: metal or electronics are bending the tracking.
- Off everywhere after moving the base, the screen or the chair: calibrate again.
- Expected accuracy with 0.5° of hand shake is a median miss of about 1% of the screen width.
  `node tests/aim.mjs` checks this.

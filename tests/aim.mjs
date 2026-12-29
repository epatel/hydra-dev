// Five targets with each hand must locate the screen for many simulated players.
import assert from 'node:assert/strict';
import { aimAt, calibrate } from '../web/aim.js';
import { makeWorld, poseAt, random } from './player.js';

const TARGETS = [[0.08, 0.1], [0.92, 0.1], [0.92, 0.9], [0.08, 0.9], [0.5, 0.5]], ASPECT = 0.6;
for (const [degrees, limit] of [[0, 0.3], [0.5, 2], [1, 4]]) { // limit: median miss, % of screen width
  const misses = [];
  for (let i = 0; i < 100; i++) {
    const world = makeWorld(ASPECT);
    const shots = TARGETS.flatMap(at => ['left', 'right'].map(hand => ({ hand, at, pose: poseAt(world, hand, at, degrees * Math.PI / 180) })));
    const cal = calibrate(shots, ASPECT);
    for (let k = 0; k < 10; k++) {
      const at = [random(), random()], hand = k % 2 ? 'left' : 'right', got = aimAt(cal, hand, poseAt(world, hand, at, 0));
      misses.push(got ? 100 * Math.hypot(got[0] - at[0], (got[1] - at[1]) * ASPECT) : 100);
    }
  }
  const median = misses.sort((a, b) => a - b)[misses.length >> 1];
  assert.ok(median < limit, `${degrees} deg shake: median miss ${median}%`);
  console.log(`aim ok: ${degrees} deg shake, median miss ${median.toFixed(2)}% of the screen width`);
}

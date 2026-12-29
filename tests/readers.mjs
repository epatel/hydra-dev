// hydra.c and hydra.js must agree, and both must get a real recording right.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { decode, motionCommand, Track } from '../web/hydra.js';
import { multiply, random } from './player.js';

const here = new URL('.', import.meta.url), LEN = 52, REPEAT = 8; // the recording keeps every 8th report
const recorded = readFileSync(new URL('recording.bin', here));
const count = recorded.length / LEN, real = Buffer.alloc(recorded.length * REPEAT);
for (let i = 0; i < count * REPEAT; i++) recorded.copy(real, i * LEN, Math.floor(i / REPEAT) * LEN, (Math.floor(i / REPEAT) + 1) * LEN);

// The same motion with mirrored positions now and then, and random controls.
const rough = Buffer.from(real);
for (let i = 0, flip = 1; i < rough.length / LEN; i++) {
  if (random() < 0.002) flip = -flip;
  for (const at of [i * LEN + 8, i * LEN + 30]) {
    for (let k = 0; k < 6; k += 2) rough.writeInt16LE(flip * rough.readInt16LE(at + k), at + k);
    for (let k = 14; k < 20; k++) rough[at + k] = random() * 256;
  }
}

function readJs(bytes) {
  const tracks = [new Track(), new Track()], out = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let o = 0; o < bytes.length; o += LEN) for (const s of [0, 1]) out.push(tracks[s].apply(decode(view, o + 8 + 22 * s)));
  return out;
}
const results = {};
for (const [name, bytes] of Object.entries({ real, rough })) {
  const c = spawnSync(new URL('../build/read_reports', here).pathname, { input: bytes, maxBuffer: 1 << 28 });
  assert.equal(c.status, 0);
  const fromC = c.stdout.toString().trim().split('\n').map(l => JSON.parse(l)), fromJs = results[name] = readJs(bytes);
  assert.equal(fromC.length, fromJs.length);
  fromJs.forEach((j, i) => {
    const k = fromC[i];
    for (const f of ['pos', 'quat', 'stick']) j[f].forEach((v, n) => assert.ok(Math.abs(v - k[f][n]) < 6e-4, `${name} ${i} ${f}`));
    assert.ok(Math.abs(j.trigger - k.trigger) < 6e-4);
    assert.deepEqual([j.hand, j.calibrated, j.buttons], [k.hand, k.calibrated, k.buttons]);
  });
}
results.real.forEach((p, i) => p.pos.forEach((v, n) => assert.ok(Math.abs(v - results.rough[i].pos[n]) < 1e-9, 'mirror fix')));

// The recording: right controller (sensor 0) moved right, up, away, then
// nose up, nose left, rolled clockwise. Axes: x right, y away, z up.
const holds = JSON.parse(readFileSync(new URL('recording.json', here)));
const at = name => results.real[Math.round((holds[name][0] + holds[name][1]) / 2) * REPEAT * 2];
const mainAxis = v => { const i = v.map(Math.abs).indexOf(Math.max(...v.map(Math.abs))); return (v[i] < 0 ? '-' : '+') + 'xyz'[i]; };
assert.equal(at('s0').hand, 'right');
for (const [name, from, want] of [['right', 's0', '+x'], ['up', 's1', '+z'], ['away', 's2', '+y']])
  assert.equal(mainAxis(at(name).pos.map((v, i) => v - at(from).pos[i])), want, name);
for (const [name, from, want] of [['nose up', 's3', '+x'], ['turn left', 's4', '+z'], ['roll right', 's5', '+y']]) {
  const [w, x, y, z] = at(from).quat, turn = multiply(at(name).quat, [w, -x, -y, -z]);
  assert.equal(mainAxis(turn.slice(1).map(v => v * Math.sign(turn[0]))), want, name);
}
const command = motionCommand();
assert.equal(command.length, 90);
assert.deepEqual([command[5], command[7], command[8], command[88]], [1, 4, 3, 6]);
console.log(`readers ok: C and JavaScript agree on ${results.real.length * 2} readings`);

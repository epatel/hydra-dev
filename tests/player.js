// A simulated player with a known screen, known aim errors and shaky hands.
// Used by Node tests and, with "export" removed, inside the page under test.
// Axes as in aim.js: x right, y up, z toward the player.

let seed = 1;
export function random() { // repeatable, 0..1
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const normal = s => s * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const unit = v => { const n = Math.hypot(...v); return v.map(x => x / n); };
export const multiply = (a, b) => [
  a[0]*b[0] - a[1]*b[1] - a[2]*b[2] - a[3]*b[3], a[0]*b[1] + a[1]*b[0] + a[2]*b[3] - a[3]*b[2],
  a[0]*b[2] - a[1]*b[3] + a[2]*b[0] + a[3]*b[1], a[0]*b[3] + a[1]*b[2] - a[2]*b[1] + a[3]*b[0]];

export function makeWorld(aspect) {
  const yaw = normal(0.15), pitch = normal(0.1), offset = () => [normal(0.12), normal(0.12)];
  return { aspect, width: 0.35 + random() * 0.6, centre: [normal(0.1), 0.1 + normal(0.08), -0.25 - random() * 0.3],
           right: [Math.cos(yaw), 0, -Math.sin(yaw)],
           up: [Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch)],
           offset: { left: offset(), right: offset() } };
}
// Pose of a controller aimed at a point given as fractions of the screen.
export function poseAt(world, hand, [fx, fy], shake, pos) {
  const side = hand === 'left' ? -1 : 1;
  pos ??= [side * 0.2 + normal(0.04), normal(0.04), 0.35 + normal(0.05)];
  const point = world.centre.map((c, i) => c + world.right[i] * (fx - 0.5) * world.width - world.up[i] * (fy - 0.5) * world.width * world.aspect);
  const to = unit(point.map((v, i) => v - pos[i])), nose = unit([...world.offset[hand], -1]);
  const turn = unit([1 + nose[0]*to[0] + nose[1]*to[1] + nose[2]*to[2],
                     nose[1]*to[2] - nose[2]*to[1], nose[2]*to[0] - nose[0]*to[2], nose[0]*to[1] - nose[1]*to[0]]);
  return { pos, quat: multiply(unit([1, normal(shake / 2), normal(shake / 2), normal(shake / 2)]), turn) };
}
// Writes one controller into a raw report. pos and quat in the reader's axes
// (x right, y away, z up), quat relative to level.
export function encode(view, sensor, { pos, quat, trigger = 0 }, level) {
  const at = 8 + 22 * sensor, q = multiply(quat, level);
  [pos[0], -pos[1], -pos[2]].forEach((v, i) => view.setInt16(at + 2 * i, Math.round(v * 1000), true));
  [q[0], q[1], -q[2], -q[3]].forEach((v, i) => view.setInt16(at + 6 + 2 * i, Math.round(v * 32767), true));
  view.setUint8(at + 19, Math.round(trigger * 255));
}
export const toReader = ({ pos: p, quat: q }) => ({ pos: [p[0], -p[2], p[1]], quat: [q[0], q[1], -q[3], q[2]] });

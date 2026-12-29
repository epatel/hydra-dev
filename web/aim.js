// Works out where the screen is from controllers aimed at known points on it.
// Axes: x right, y up, z toward the player. A controller points along its -z.
//
// Unknowns, fitted together by least squares:
//   screen centre (3), rotation (3), log width (1), aim offset of L and R (2 + 2)

const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const add = (a, b, k = 1) => [a[0] + k*b[0], a[1] + k*b[1], a[2] + k*b[2]];

export function rotate([w, x, y, z], v) {
  const u = [x, y, z], t = cross(u, v).map(c => 2 * c);
  return add(add(v, t, w), cross(u, t));
}
const conj = ([w, x, y, z]) => [w, -x, -y, -z];
function fromRotvec(r) {
  const a = Math.hypot(...r), k = a > 1e-9 ? Math.sin(a / 2) / a : 0.5;
  return [Math.cos(a / 2), r[0]*k, r[1]*k, r[2]*k];
}

// Reader JSON (x right, y away, z up) to the axes used here.
export const fromReader = p => ({
  pos: [p.pos[0], p.pos[2], -p.pos[1]],
  quat: [p.quat[0], p.quat[1], p.quat[3], -p.quat[2]],
});

const offsetAt = hand => hand === 'left' ? 7 : 9;
function screenOf(m, aspect) {
  const q = fromRotvec(m.slice(3, 6)), w = Math.exp(m[6]);
  return { centre: m.slice(0, 3), right: rotate(q, [w, 0, 0]), down: rotate(q, [0, -w * aspect, 0]), normal: rotate(q, [0, 0, 1]) };
}

// Where a pose points, as fractions of the screen (0,0 top left; 1,1 bottom right), or null.
export function aimAt(cal, hand, pose) {
  const s = screenOf(cal.m, cal.aspect), o = offsetAt(hand);
  const dir = rotate(pose.quat, [cal.m[o], cal.m[o + 1], -1]);
  const toward = dot(dir, s.normal);
  if (toward > -1e-3) return null;
  const t = dot(add(s.centre, pose.pos, -1), s.normal) / toward;
  if (t <= 0) return null;
  const p = add(add(pose.pos, dir, t), s.centre, -1);
  return [0.5 + dot(p, s.right) / dot(s.right, s.right), 0.5 + dot(p, s.down) / dot(s.down, s.down)];
}

// Rough starting guess and how far each value may plausibly be from it.
const GUESS = [0, 0.1, -0.4, 0, 0, 0, Math.log(0.6), 0, 0, 0, 0];
const SPREAD = [0.6, 0.5, 0.6, 0.5, 0.5, 0.3, 0.7, 0.25, 0.25, 0.25, 0.25];
const AIM_NOISE = 0.01; // radians

function residuals(m, shots, aspect) {
  const s = screenOf(m, aspect), out = [];
  for (const { hand, pose, at } of shots) {
    const target = add(add(s.centre, s.right, at[0] - 0.5), s.down, at[1] - 0.5);
    const d = rotate(conj(pose.quat), add(target, pose.pos, -1)), o = offsetAt(hand);
    const depth = Math.max(-d[2], 0.02);
    out.push((d[0] / depth - m[o]) / AIM_NOISE, (d[1] / depth - m[o + 1]) / AIM_NOISE);
  }
  m.forEach((v, i) => out.push((v - GUESS[i]) / SPREAD[i]));
  return out;
}

function solve(A, b) { // Gaussian elimination with pivoting
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = i + 1; r < n; r++) {
      const f = M[r][i] / M[i][i];
      for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c];
    }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) x[i] = (M[i][n] - M[i].reduce((s, v, c) => c > i && c < n ? s + v * x[c] : s, 0)) / M[i][i];
  return x;
}

// shots: [{hand, pose, at: [fx, fy]}]. aspect: screen height / width.
// error is the typical miss, as a fraction of the screen width.
export function calibrate(shots, aspect) {
  let m = [...GUESS], r = residuals(m, shots, aspect), cost = r.reduce((s, v) => s + v*v, 0), damp = 1e-2;
  for (let step = 0; step < 200 && damp < 1e10; step++) {
    const J = m.map((v, i) => { const k = [...m]; k[i] += 1e-6; return residuals(k, shots, aspect).map((x, j) => (x - r[j]) / 1e-6); });
    const A = J.map((a, i) => J.map((b, j) => a.reduce((s, v, k) => s + v * b[k], 0) * (i === j ? 1 + damp : 1)));
    const move = solve(A, J.map(a => -a.reduce((s, v, k) => s + v * r[k], 0)));
    const next = m.map((v, i) => v + move[i]), nr = residuals(next, shots, aspect), nc = nr.reduce((s, v) => s + v*v, 0);
    if (nc < cost) {
      const done = cost - nc < 1e-9 * cost;
      m = next; r = nr; cost = nc; damp = Math.max(damp / 5, 1e-9);
      if (done) break;
    } else damp *= 4;
  }
  const cal = { m, aspect };
  const miss = shots.map(s => { const p = aimAt(cal, s.hand, s.pose); return p ? ((p[0]-s.at[0])**2 + ((p[1]-s.at[1])*aspect)**2) : 1; });
  cal.error = Math.sqrt(miss.reduce((a, b) => a + b, 0) / miss.length);
  return cal;
}

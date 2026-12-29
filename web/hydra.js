// Razer Hydra reader for browsers with WebHID (desktop Chrome, Edge).
// Same decoding, calibration and mirror fix as mac/hydra.c: change both together.
// Protocol facts from VRPN's vrpn_Tracker_RazerHydra.C (Rylie Pavlik, BSL-1.0).

const FILTER = { vendorId: 0x1532, productId: 0x0300 }, REPORT_LEN = 52;
const BUTTONS = [[0x01, 'bumper'], [0x04, '1'], [0x08, '2'], [0x02, '3'], [0x10, '4'], [0x20, 'middle'], [0x40, 'stick']];

// at: offset of one controller's 22-byte block. Position: x right, y away, z up.
export function decode(view, at) {
  const i16 = o => view.getInt16(at + o, true);
  const pos = [i16(0) * 0.001, i16(2) * -0.001, i16(4) * -0.001];
  const quat = [i16(6), i16(8), -i16(10), -i16(12)], n = Math.hypot(...quat) || 1;
  const bits = view.getUint8(at + 14);
  return { pos, quat: quat.map(v => v / n), stick: [i16(15) / 32768, i16(17) / 32768], trigger: view.getUint8(at + 19) / 255,
           calibrated: false, hand: '', buttons: BUTTONS.filter(([b]) => bits & b).map(([, name]) => name) };
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const DOCK_REPORTS = 100, DOCK = [0.043, -0.060, -0.057], DOCK_RADIUS = 0.07, DOCK_JITTER = 0.005;
export const LEVEL = [-0.1026134, 0.9940394, -0.0250824, 0.0269618]; // either sensor, level and pointing away

// The base cannot tell p from -p. Resting on it shows which one is real; after
// that, follow whichever is closer to the last position.
export class Track {
  constructor() { this.still = 0; this.calibrated = false; }
  apply(p) {
    const m = p.pos[1] + p.pos[2] > 0 ? -1 : 1, d = p.pos.map(v => v * m);
    if (dist([Math.abs(d[0]), d[1], d[2]], DOCK) >= DOCK_RADIUS) this.still = 0;
    else if (this.still === 0 || dist(d, this.anchor) > DOCK_JITTER) { this.anchor = d; this.still = 1; }
    else if (this.still < DOCK_REPORTS && ++this.still === DOCK_REPORTS) {
      this.mirror = m; this.last = d; this.hand = d[0] > 0 ? 'right' : 'left'; this.calibrated = true;
    }
    if (!this.calibrated) return p;
    p.calibrated = true; p.hand = this.hand;
    p.pos = p.pos.map(v => v * this.mirror);
    const neg = p.pos.map(v => -v);
    if (dist(neg, this.last) < dist(p.pos, this.last)) { p.pos = neg; this.mirror = -this.mirror; }
    this.last = p.pos;
    const a = p.quat, k = LEVEL, b = [k[0], -k[1], -k[2], -k[3]];
    p.quat = [a[0]*b[0] - a[1]*b[1] - a[2]*b[2] - a[3]*b[3], a[0]*b[1] + a[1]*b[0] + a[2]*b[3] - a[3]*b[2],
               a[0]*b[2] - a[1]*b[3] + a[2]*b[0] + a[3]*b[1], a[0]*b[3] + a[1]*b[2] - a[2]*b[1] + a[3]*b[0]];
    return p;
  }
}

export function motionCommand() {
  const r = new Uint8Array(90);
  r[5] = 1; r[7] = 4; r[8] = 3; // 3 = stream motion
  r[88] = r[5] ^ r[7] ^ r[8];   // checksum
  return r;
}

// onPads(list) runs up to about 60 times a second; the list is empty when data
// stops. log(text) gets progress and problems.
export class Hydra {
  constructor(onPads, log) {
    Object.assign(this, { onPads, log, devices: new Map(), lastReport: -1e9, lastSent: 0, attempts: 0, live: false });
    navigator.hid.addEventListener('connect', e => this.#add(e.device));
    navigator.hid.addEventListener('disconnect', e => {
      if (this.devices.delete(e.device)) { this.log('A Hydra interface was unplugged.'); this.attempts = 0; }
    });
    setInterval(() => {
      if (this.live && performance.now() - this.lastReport > 500) { this.live = false; this.onPads([]); }
    }, 250);
    setInterval(() => this.#wake(), 1000);
  }
  // Devices the user already allowed.
  async resume() { for (const d of await navigator.hid.getDevices()) await this.#add(d); return this.devices.size > 0; }
  // Shows the browser's device list. Call from a click.
  async ask() {
    const chosen = await navigator.hid.requestDevice({ filters: [FILTER] });
    for (const d of chosen) await this.#add(d);
    return this.resume();
  }
  async #add(device) {
    if (device.vendorId !== FILTER.vendorId || device.productId !== FILTER.productId || this.devices.has(device)) return;
    const entry = { tracks: [new Track(), new Track()], id: String(this.devices.size), opened: performance.now() };
    this.devices.set(device, entry);
    const about = device.collections.map(c => `usage ${c.usagePage}/${c.usage}, input reports ${c.inputReports.length}, feature reports ${c.featureReports.length}`).join('; ');
    try {
      if (!device.opened) await device.open();
      this.log(`Opened interface: ${about || 'no collections'}`);
    } catch (e) {
      this.devices.delete(device);
      this.log(`Could not open interface (${about}): ${e.message}`);
      return;
    }
    device.addEventListener('inputreport', e => this.#report(entry, e.data));
  }
  #report(entry, data) {
    if (data.byteLength !== REPORT_LEN) return;
    const now = performance.now();
    this.lastReport = now;
    if (!this.live) { this.live = true; this.log('Motion data is streaming.'); }
    // Every report goes through the tracker, even those not passed on.
    entry.pads = [0, 1].map(s => ({ base: entry.id, sensor: s, ...entry.tracks[s].apply(decode(data, 8 + 22 * s)) }));
    if (now - this.lastSent < 14) return;
    this.lastSent = now;
    this.onPads([...this.devices.values()].flatMap(d => d.pads ?? []));
  }
  async #wake() { // ask after 1 s of silence, then every 5 s
    const now = performance.now(), all = [...this.devices];
    if (!all.length || now - this.lastReport < 1000 || all.some(([, e]) => now - e.opened < 1000)) return;
    if (this.attempts++ % 5) return;
    const withFeature = all.filter(([d]) => d.collections.some(c => c.featureReports.length));
    // The control interface is the one with a feature report; if that does not work, try them all.
    for (const [d] of this.attempts === 1 && withFeature.length ? withFeature : all) {
      try { await d.sendFeatureReport(0, motionCommand()); this.log('Asked the Hydra to stream motion data.'); }
      catch (e) { this.log(`An interface refused the start command: ${e.message}`); }
    }
  }
}

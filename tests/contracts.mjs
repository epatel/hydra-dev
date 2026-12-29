// Both readers must decode the example messages in api/vectors, and everything
// they send must match the published controller format.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { decode, Hydra, Track } from '../web/hydra.js';
import { BLOCK_OFFSETS, MODES, modeCommand } from '../web/hydra_usb.js';

const file = name => new URL(`../${name}`, import.meta.url), load = name => JSON.parse(readFileSync(file(name)));
const schema = load('api/controller/v1.schema.json'), vectors = load('api/vectors/v1.json');

// The part of JSON Schema that the definition uses. Anything else is an error.
const KNOWN = new Set(['$schema', '$id', 'title', 'description', 'type', 'required', 'properties', 'const', 'enum', 'items', 'minItems', 'maxItems', 'minimum', 'maximum', 'uniqueItems']);
const TYPES = { object: v => v && typeof v === 'object' && !Array.isArray(v), array: Array.isArray, string: v => typeof v === 'string',
                boolean: v => typeof v === 'boolean', number: Number.isFinite, integer: Number.isInteger };
function check(v, s, at = 'controller') {
  for (const k in s) assert.ok(KNOWN.has(k), `${at}: the test does not know "${k}"`);
  if (s.type) assert.ok(TYPES[s.type](v), `${at}: not ${s.type}`);
  if ('const' in s) assert.equal(v, s.const, at);
  if (s.enum) assert.ok(s.enum.includes(v), `${at}: ${v}`);
  if (s.items) {
    assert.ok(v.length >= (s.minItems ?? 0) && v.length <= (s.maxItems ?? Infinity), `${at}: length`);
    if (s.uniqueItems) assert.equal(new Set(v).size, v.length, at);
    v.forEach((x, i) => check(x, s.items, `${at}[${i}]`));
  }
  if ('minimum' in s) assert.ok(v >= s.minimum && v <= s.maximum, `${at}: ${v} out of range`);
  for (const k of s.required ?? []) assert.ok(k in v, `${at}: ${k} is missing`);
  // Readers of the data must accept unknown fields, but we may not send undocumented ones.
  if (s.properties) for (const k in v) { assert.ok(s.properties[k], `${at}: ${k} is not documented`); check(v[k], s.properties[k], `${at}.${k}`); }
}
const run = (input, ...args) => {
  const r = spawnSync(file('build/read_reports').pathname, args, { input, maxBuffer: 1 << 28 });
  assert.equal(r.status, 0);
  return r.stdout.toString().trim();
};
const lines = text => text.split('\n').map(l => JSON.parse(l));

// What the browser version sends, through its real event handler.
let clock = 0, sent = [];
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { hid: new EventTarget() } });
globalThis.setInterval = () => 0;
performance.now = () => clock += 20;
class Device extends EventTarget { vendorId = 0x1532; productId = 0x0300; opened = true; collections = []; }
const device = new Device();
navigator.hid.getDevices = async () => [device];
await new Hydra(list => { sent = list; }, () => {}).resume();
const throughBrowser = bytes => {
  const e = new Event('inputreport');
  e.data = new DataView(Uint8Array.from(bytes).buffer);
  device.dispatchEvent(e);
  return sent;
};

const near = (got, want, name) => {
  for (const f of ['pos', 'quat', 'stick']) want[f].forEach((v, i) => assert.ok(Math.abs(got[f][i] - v) < 6e-4, `${name} ${f}[${i}]: ${got[f][i]}, expected ${v}`));
  assert.ok(Math.abs(got.trigger - want.trigger) < 6e-4, `${name} trigger`);
  assert.deepEqual(got.buttons, want.buttons, `${name} buttons`);
};
for (const { name, report, controllers } of vectors.reports) {
  const bytes = Buffer.from(report, 'hex'), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const c = lines(run(bytes, '--raw')), browser = throughBrowser(bytes);
  assert.equal(browser.length, 2);
  controllers.forEach((want, s) => {
    near(c[s], want, `C, ${name}, sensor ${s}`);
    near(decode(view, BLOCK_OFFSETS[s]), want, `JavaScript, ${name}, sensor ${s}`);
    check(c[s], schema);
    check(browser[s], schema);
  });
}
assert.equal(run('', '--command'), vectors.motion_command);
assert.equal(Buffer.from(modeCommand(MODES.motion)).toString('hex'), vectors.motion_command);

// Whole movements: calibration, mirror fix, angle and hand.
const { movements } = load('api/vectors/tracking-v1.json');
for (const { name, reports, expect } of movements) {
  const c = lines(run(Buffer.from(reports.join(''), 'hex'))), tracks = [new Track(), new Track()];
  const js = reports.flatMap(r => { const view = new DataView(Uint8Array.from(Buffer.from(r, 'hex')).buffer); return tracks.map((t, s) => t.apply(decode(view, BLOCK_OFFSETS[s]))); });
  for (const { after_report: i, controllers } of expect) for (const want of controllers) for (const [reader, all] of [['C', c], ['JavaScript', js]]) {
    const got = all[2 * i + want.sensor], where = `${reader}, ${name}, report ${i}, sensor ${want.sensor}`;
    assert.deepEqual([got.calibrated, got.hand], [want.calibrated, want.hand], where);
    want.pos.forEach((v, k) => assert.ok(Math.abs(got.pos[k] - v) < 6e-4, `${where} pos: ${got.pos}, expected ${want.pos}`));
    const sign = got.quat.reduce((sum, v, k) => sum + v * want.quat[k], 0) < 0 ? -1 : 1;
    want.quat.forEach((v, k) => assert.ok(Math.abs(sign * got.quat[k] - v) < 6e-4, `${where} quat: ${got.quat}, expected ${want.quat}`));
  }
}
check(load('api/controller/example.json'), schema);
const real = lines(run(readFileSync(file('tests/recording.bin'))));
real.forEach(p => check(p, schema));
console.log(`contracts ok: ${vectors.reports.length} example reports and ${movements.length} movements in C and JavaScript, ${real.length} recorded readings match the format`);

// Plays hydra-web.html in headless Chrome with a simulated Hydra behind WebHID:
// connect, dock, calibrate the aim, shoot ducks, open the 3D view.
// Set CHROME to the browser's path if it is not in the usual macOS place.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LEVEL } from '../web/hydra_usb.js';

const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chrome)) { console.log('browser test SKIPPED: Chrome not found, set CHROME'); process.exit(0); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), 'hydra-test-'));
const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
                               '--mute-audio', '--window-size=1200,800', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
process.on('exit', () => { browser.kill(); try { rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch {} });
setTimeout(() => { console.error('browser test timed out'); process.exit(1); }, 60000).unref();

const port = await new Promise(done => { let s = ''; browser.stderr.on('data', d => { const m = (s += d).match(/ws:\/\/127\.0\.0\.1:(\d+)/); if (m) done(m[1]); }); });
let page;
while (!page) { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); await sleep(50); }
const socket = new WebSocket(page.webSocketDebuggerUrl), waiting = new Map(), errors = [];
await new Promise(r => { socket.onopen = r; });
let id = 0;
socket.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id) { waiting.get(m.id)(m.result); waiting.delete(m.id); }
  else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
};
const call = (method, params = {}) => new Promise(r => { waiting.set(++id, r); socket.send(JSON.stringify({ id, method, params })); });
const run = async expression => {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description}`);
  return r.result.value;
};
const until = async (expression, what) => {
  for (let i = 0; i < 100; i++) { if (await run(expression)) return; await sleep(100); }
  throw new Error(`never happened: ${what}. ${await run("document.getElementById('log').textContent")}`);
};

// Runs in the page before its own code: a Hydra that streams once it is asked to.
function fakeHydra(LEVEL) {
  const sim = window.sim = { commands: [], docked: true, world: makeWorld(0.6),
                             left: { at: [0.3, 0.5], trigger: 0 }, right: { at: [0.7, 0.5], trigger: 0 } };
  class Device extends EventTarget {
    constructor(usage, features) {
      super();
      Object.assign(this, { vendorId: 0x1532, productId: 0x0300, opened: false, collections: [{ usagePage: 1, usage, inputReports: [{}], featureReports: features }] });
    }
    async open() { this.opened = true; }
    async sendFeatureReport(report, bytes) {
      if (this !== control) throw new Error('wrong interface');
      sim.commands.push([report, bytes.length, bytes[5], bytes[7], bytes[8], bytes[88]]);
      setInterval(() => {
        const data = new DataView(new ArrayBuffer(52));
        ['left', 'right'].forEach((hand, sensor) => {
          const side = hand === 'left' ? -1 : 1;
          const pose = sim.docked ? { pos: [side * 0.043, -0.06, -0.057], quat: [1, 0, 0, 0] }
                                  : toReader(poseAt(sim.world, hand, sim[hand].at, 0.004, [side * 0.2, 0, 0.35]));
          encode(data, sensor, { ...pose, trigger: sim[hand].trigger }, LEVEL);
        });
        const event = new Event('inputreport');
        event.data = data;
        motion.dispatchEvent(event);
      }, 5);
    }
  }
  const motion = new Device(0, []), control = new Device(5, [{}]), hid = new EventTarget();
  let allowed = false;
  hid.getDevices = async () => allowed ? [control, motion] : [];
  hid.requestDevice = async () => { allowed = true; return [control, motion]; };
  Object.defineProperty(navigator, 'hid', { value: hid });
}
const player = readFileSync(new URL('player.js', import.meta.url), 'utf8').replace(/^export /gm, '');
await call('Runtime.enable');
await call('Page.enable');
await call('Page.addScriptToEvaluateOnNewDocument', { source: `if (self === top) { ${player}\n(${fakeHydra})(${JSON.stringify(LEVEL)}); }` });
await call('Page.navigate', { url: new URL('../hydra-web.html', import.meta.url).href });

const GAME = "document.querySelector('iframe').contentWindow";
await until(`document.readyState === 'complete' && !!${GAME}.gallery`, 'page loaded');
await run("document.getElementById('connect').click()");
await until("document.getElementById('status').textContent === 'Hydra connected'", 'connected');
assert.deepEqual(await run('sim.commands'), [[0, 90, 1, 4, 3, 6]]);
await until(`Object.keys(${GAME}.gallery.pads).length === 2`, 'both controllers found in the dents');

for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x: 600, y: 400, button: 'left', clickCount: 1 });
await until(`${GAME}.gallery.screen === 'calibrate'`, 'aim calibration');
await run(`sim.world.aspect = ${GAME}.innerHeight / ${GAME}.innerWidth; sim.docked = false`);
const squeeze = async hand => { await run(`sim.${hand}.trigger = 1`); await sleep(60); await run(`sim.${hand}.trigger = 0`); await sleep(60); };
for (const at of [[0.08, 0.1], [0.92, 0.1], [0.92, 0.9], [0.08, 0.9], [0.5, 0.5]]) {
  await run(`sim.left.at = sim.right.at = ${JSON.stringify(at)}`);
  await sleep(250);
  await squeeze('left');
  await squeeze('right');
}
await until(`${GAME}.gallery.screen === 'ready'`, 'aim calibrated');
const error = await run(`${GAME}.gallery.cal.error`);
assert.ok(error < 0.02, `aim error ${error}`);
await run('sim.right.at = [0.5, 0.62]');
await sleep(250);
await squeeze('right');
await until(`${GAME}.gallery.screen === 'play'`, 'round started');
for (let i = 0; i < 12; i++) {
  const hand = i % 2 ? 'left' : 'right';
  await run(`(() => { const w = ${GAME}, g = w.gallery;
    const p = g.ducks.filter(d => d.r === 2 && d.down <= 0).map(g.place).find(p => p.x > 100 && p.x < w.innerWidth - 150);
    if (p) sim.${hand}.at = [p.x / w.innerWidth, p.y / w.innerHeight]; })()`);
  await sleep(150);
  await squeeze(hand);
}
const score = await run(`${GAME}.gallery.score`);
assert.ok(score.left > 0 && score.right > 0, `score ${JSON.stringify(score)}`);
await run(`${GAME}.gallery.left = 0.1`);
await until(`${GAME}.gallery.screen === 'over'`, 'round over');

await run("document.querySelector('[data-page=\"view.html\"]').click()");
await until("document.querySelector('iframe').contentDocument?.getElementById('status')?.textContent.startsWith('Tracking')", '3D view tracking');
assert.deepEqual(errors, []);
console.log(`browser ok: aim error ${(error * 100).toFixed(2)}% of the screen width, score ${score.left} + ${score.right}`);
process.exit(0);

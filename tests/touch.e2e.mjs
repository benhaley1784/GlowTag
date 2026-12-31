// Touch controls on emulated phones: iPhone (WebKit, Safari's engine) and Pixel (Chromium, Chrome's engine).
// Run: node tests/touch.e2e.mjs   (needs: npx playwright install chromium webkit)
import { chromium, webkit, devices } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
import { GUNS } from '../rules.js';
const root = path.resolve(import.meta.dirname, '..');
const T = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => { const f = path.join(root, new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html')); fs.existsSync(f) && f.startsWith(root) ? r.writeHead(200, { 'content-type': T[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f)) : r.writeHead(404).end(); }).listen(0);
const out = path.join(root, 'test-out'); fs.mkdirSync(out, { recursive: true });

async function run(name, engine, device) {
  const b = await engine.launch(), errors = [];
  const p = await (await b.newContext(devices[device])).newPage();
  p.on('pageerror', e => errors.push(e.message));
  const url = `http://localhost:${srv.address().port}/?test`;
  await p.goto(url);
  await p.evaluate(() => { localStorage.setItem('gt.settings', '{"safe":true,"noflash":true}'); localStorage.setItem('gt.soloTut', 'true'); });
  await p.reload();
  await p.tap('#btnSolo');
  await p.waitForFunction(() => gt.solo?.targets.length === 3, null, { timeout: 15000 });
  const { width: W, height: H } = await p.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const ammo = () => p.textContent('#ammo b'), is = n => p.waitForFunction(t => document.querySelector('#ammo b').textContent === t, `${n}/${GUNS[0].mag}`, { timeout: 6000 });
  const red = want => p.waitForFunction(w => document.getElementById('crosshair').classList.contains('on') === w, want, { timeout: 3000 });
  const tapScreen = async (x = W / 2, y = H * 0.4) => { await p.touchscreen.tap(x, y); await p.waitForTimeout(GUNS[0].fireGapMs + 30); };
  await p.evaluate(() => gt.solo.targets.forEach(t => { t.vyaw = 0; t.approachIn = Infinity; }));

  // crosshair: red over a monster, not over empty space or a health pack
  const look = (yaw, pitch) => p.evaluate(([y, q]) => { gt.look.yaw = y; gt.look.pitch = q; }, [yaw, pitch]);
  const t0 = await p.evaluate(() => gt.solo.targets[0]);
  await look(t0.yaw, t0.pitch); await red(true); await p.screenshot({ path: path.join(out, name + '-aim.png') });
  await p.evaluate(() => { gt.solo.targets[0].kind = 'pickup'; }); await red(false);
  await p.evaluate(() => { gt.solo.targets[0].kind = 'target'; }); await red(true);

  // a monster behind the score panels: they lose their backing
  await look(t0.yaw, t0.pitch - (H / 2 - 60) * 62 / W); // 60 px from the top
  await p.waitForFunction(() => document.getElementById('fight').classList.contains('seethru'), null, { timeout: 3000 });
  await p.waitForTimeout(500); await p.screenshot({ path: path.join(out, name + '-behind-panels.png') });
  await look(180, 0); await red(false);
  await p.waitForFunction(() => !document.getElementById('fight').classList.contains('seethru'), null, { timeout: 3000 });

  // tap anywhere fires once, the beam runs muzzle -> crosshair (also with Hide flashes on), a drag does not fire
  assert.equal(await p.locator('#fire').count(), 0);
  await is(GUNS[0].mag);
  await tapScreen(W * 0.2, H * 0.5); await is(GUNS[0].mag - 1);
  const pointers = steps => p.evaluate(s => s.forEach(([t, x, y, id]) => document.getElementById('fight').dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: x, clientY: y, pointerId: id }))), steps);
  await pointers([['pointerdown', 100, 300, 5], ['pointermove', 180, 300, 5], ['pointerup', 180, 300, 5]]);
  await p.waitForTimeout(50); assert.equal(await ammo(), `${GUNS[0].mag - 1}/${GUNS[0].mag}`, 'a drag only looks');
  await pointers([['pointerdown', 100, 300, 5], ['pointerdown', 250, 300, 6], ['pointerup', 250, 300, 6]]); await is(GUNS[0].mag - 2); // second finger
  const s = await p.evaluate(() => { const m = document.getElementById('muzzle').getBoundingClientRect(); return { t: gt.tracer, x: m.left + m.width / 2, y: m.top + m.height / 2 }; });
  assert.ok(s.t && Math.hypot(s.t.x0 - s.x, s.t.y0 - s.y) < 25, 'beam starts at the muzzle'); assert.ok(s.y > H / 2 + 60);
  assert.deepEqual([s.t.x1, s.t.y1], [W / 2, H / 2]);
  await pointers([['pointermove', 160, 300, 5], ['pointerup', 160, 300, 5]]);

  // reload button reloads and does not fire; pause does not fire
  await p.waitForTimeout(GUNS[0].fireGapMs);
  await p.tap('#ammo'); assert.equal(await ammo(), '...'); await is(GUNS[0].mag);
  await p.tap('#btnPause'); assert.equal(await p.isVisible('#pause'), true); await p.tap('#btnResume'); await is(GUNS[0].mag);
  // empty magazine reloads by itself
  for (let i = 0; i < GUNS[0].mag; i++) await tapScreen();
  assert.equal(await ammo(), '...', 'auto-reload at 0'); await is(GUNS[0].mag);

  // motion aiming: tap fires at once; the wave is at the tilt the phone is held at
  await p.evaluate(() => { dispatchEvent(Object.assign(new Event('deviceorientation'), { alpha: 0, beta: 55, gamma: 0 })); gt.look.yaw = gt.look.pitch = 0; });
  await p.waitForTimeout(600);
  await p.evaluate(() => { gt.solo.targets = []; });
  await p.waitForFunction(() => gt.solo.wave === 2 && gt.solo.targets.length === 4, null, { timeout: 5000 });
  assert.ok(await p.evaluate(() => gt.solo.targets.every(t => Math.abs(t.pitch - gt.view.pitch) < 17)), 'wave in view when tilted down');
  await tapScreen(); await is(GUNS[0].mag - 1);

  // turn flashes on for a picture of a shot
  await p.evaluate(() => localStorage.setItem('gt.settings', '{"safe":true}')); await p.reload();
  await p.waitForTimeout(500); await p.screenshot({ path: path.join(out, name + '-home.png') });
  await p.tap('#btnSolo');
  await p.waitForFunction(() => gt.solo?.targets.length === 3, null, { timeout: 15000 });
  await p.waitForTimeout(300); await p.touchscreen.tap(W / 2, H * 0.4); await p.waitForTimeout(20);
  await p.screenshot({ path: path.join(out, name + '-fire.png') });
  // the beam is really on screen: coloured canvas pixels halfway between muzzle and crosshair
  await p.waitForTimeout(600); await p.evaluate(() => { gt.look.yaw = 180; gt.solo.targets.forEach(t => { t.vyaw = 0; t.approachIn = Infinity; }); }); await p.waitForTimeout(700);
  const beam = want => p.waitForFunction(w => { const m = document.getElementById('muzzle').getBoundingClientRect(), y = (m.top + m.height / 2 + innerHeight / 2) / 2; return document.getElementById('overlay').getContext('2d').getImageData(innerWidth / 2 | 0, y | 0, 1, 1).data[3] > 100 === w; }, want, { timeout: 10000 });
  await beam(false);
  await p.evaluate(() => { // stop the clock 70 ms into the shot, so slow test frames cannot skip the 220 ms beam
    for (const t of ['pointerdown', 'pointerup']) document.getElementById('fight').dispatchEvent(new PointerEvent(t, { bubbles: true }));
    const real = performance.now.bind(performance), stop = real() + 70; performance.now = () => Math.min(real(), stop);
  });
  await beam(true);
  assert.ok(await p.evaluate(() => document.getElementById('gunImg').naturalWidth > 0), 'blaster art loads');
  assert.deepEqual(errors, [], 'no page errors');
  await b.close(); console.log(name, 'ok');
}
await Promise.all([run('iphone', webkit, 'iPhone 13'), run('android', chromium, 'Pixel 7')]);
console.log('touch e2e ok'); srv.close();

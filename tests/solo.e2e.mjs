// (a) Solo: starts without a friend, targets appear, hit scores, miss does not, a tagging target drains health,
// TAGGED OUT leads to the result. Plus the tips on the first run. Run: node tests/solo.e2e.mjs
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
const root = path.resolve(import.meta.dirname, '..');
const T = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => { const f = path.join(root, new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html')); fs.existsSync(f) && f.startsWith(root) ? r.writeHead(200, { 'content-type': T[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f)) : r.writeHead(404).end(); }).listen(0);
const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const errors = [];
const page = async (theme = 'scifi', tut = false) => {
  const p = await (await b.newContext({ viewport: { width: 400, height: 720 }, permissions: ['camera'] })).newPage();
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(`http://localhost:${srv.address().port}/?test`);
  await p.evaluate(([t, tut]) => { localStorage.setItem('gt.settings', JSON.stringify({ safe: true, theme: t })); if (tut) localStorage.setItem('gt.soloTut', 'true'); }, [theme, tut]);
  await p.reload();
  return p;
};
const on = p => p.evaluate(() => document.querySelector('.screen.on').id);
const shotsDir = path.join(root, 'test-out'); fs.mkdirSync(shotsDir, { recursive: true });

// first run: starts at once, tips under the crosshair until wave 1 is cleared
let p = await page();
await p.click('#btnSolo');
await p.waitForFunction(() => gt.solo.targets.length > 0, null, { timeout: 5000 });
await p.evaluate(() => { gt.look.yaw = 180; }); await p.waitForFunction(() => /put the \+/.test(document.getElementById('hint').textContent));
await p.screenshot({ path: path.join(shotsDir, 'scifi-solo-tip.png') });
await p.evaluate(() => { const t = gt.solo.targets[0]; t.vyaw = 0; gt.look.yaw = t.yaw; gt.look.pitch = t.pitch; }); await p.waitForFunction(() => /FIRE/.test(document.getElementById('hint').textContent));
await p.evaluate(() => { gt.solo.targets = []; }); await p.waitForFunction(() => gt.solo.wave === 2 && document.getElementById('hint').textContent === '');
assert.equal(await p.evaluate(() => localStorage.getItem('gt.soloTut')), 'true');

// main checks, tips already seen
p = await page('scifi', true);
await p.click('#btnSolo');
assert.equal(await on(p), 'fight');
assert.equal(await p.isVisible('#hint'), false);
await p.waitForFunction(() => gt.solo.targets.length === 3, null, { timeout: 5000 });
await p.waitForTimeout(300);
await p.screenshot({ path: path.join(shotsDir, 'scifi-solo-hud.png') });

// miss: look at the sky
await p.evaluate(() => { gt.look.pitch = 60; gt.look.yaw = 0; });
await p.waitForTimeout(600); // view glides to the new aim
await p.mouse.click(200, 300);
assert.equal(await p.evaluate(() => gt.solo.score), 0, 'miss scores nothing');
assert.equal(await p.evaluate(() => gt.solo.targets.length), 3);

// hit: look straight at a target (freeze its drift so it cannot slide off between frames)
await p.waitForTimeout(400); // fire cooldown
await p.evaluate(() => { const t = gt.solo.targets[0]; t.vyaw = 0; gt.look.yaw = t.yaw; gt.look.pitch = t.pitch; });
await p.waitForTimeout(600); // view glides to the new aim
await p.mouse.click(200, 300);
await p.waitForTimeout(40); await p.screenshot({ path: path.join(shotsDir, 'scifi-solo-fire.png') });
assert.ok(await p.evaluate(() => gt.solo.score) > 0, 'hit scores');
assert.equal(await p.evaluate(() => gt.solo.targets.length), 2);
assert.match(await p.textContent('#frHp'), /^[1-9]\d*$/, 'score in HUD');

// pause stops the run, resume continues
await p.click('#btnPause');
assert.equal(await p.isVisible('#pause'), true); assert.equal(await p.evaluate(() => gt.fighting), false);
await p.screenshot({ path: path.join(shotsDir, 'scifi-pause.png') });
await p.click('#btnResume');
assert.equal(await p.isVisible('#pause'), false); assert.equal(await p.evaluate(() => gt.fighting), true);

// tag: make a target hover close about to tag
await p.evaluate(() => { const t = gt.solo.targets[0]; t.vyaw = 0; t.approachIn = 0; t.dist = 0; t.closeMs = gt.SOLO.tagMs * 0.6; gt.look.yaw = t.yaw + 20; gt.look.pitch = t.pitch; });
await p.waitForTimeout(100);
await p.screenshot({ path: path.join(shotsDir, 'scifi-solo-warning.png') });
await p.waitForFunction(() => gt.solo.hp === 90, null, { timeout: 4000 });
assert.equal(await p.textContent('#myHp'), '90');

// knockout: last bit of health goes
await p.evaluate(() => { gt.solo.hp = 10; const t = gt.solo.targets[0]; t.approachIn = 0; t.dist = 0; t.closeMs = gt.SOLO.tagMs - 100; });
await p.waitForFunction(() => document.getElementById('koText').textContent === 'TAGGED OUT' && !document.getElementById('ko').classList.contains('hidden'), null, { timeout: 3000 });
await p.waitForTimeout(350); await p.screenshot({ path: path.join(shotsDir, 'scifi-knockout.png') });
await p.waitForFunction(() => document.querySelector('.screen.on').id === 'result', null, { timeout: 4000 });
assert.equal(await p.textContent('#resTitle'), 'TAGGED OUT');
assert.match(await p.textContent('#resScore'), /Wave 1 · Score \d+/);
assert.equal(await p.isVisible('#resDareBox'), false);
await p.screenshot({ path: path.join(shotsDir, 'scifi-solo-result.png') });
assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('gt.solo')).bestWave), 1);

// play again, then home releases the camera and shows best wave
await p.click('#btnAgain');
assert.equal(await on(p), 'fight');
await p.waitForFunction(() => gt.solo.wave === 1);
await p.evaluate(() => document.getElementById('btnHome').click());
assert.equal(await on(p), 'home');
assert.equal(await p.textContent('#homeBest'), '1');
assert.equal(await p.evaluate(() => document.getElementById('cam').srcObject), null, 'camera released');

// wave clear -> wave 2 with more targets (holi theme screenshot)
p = await page('holi', true);
await p.click('#btnSolo');
await p.waitForFunction(() => gt.solo.targets.length === 3, null, { timeout: 5000 });
await p.evaluate(() => { gt.look.yaw = gt.solo.targets[1].yaw - 8; gt.solo.targets.forEach(t => t.vyaw = 0); });
await p.waitForTimeout(100);
await p.screenshot({ path: path.join(shotsDir, 'holi-solo-hud.png') });
await p.evaluate(() => { gt.solo.targets = []; });
await p.waitForFunction(() => gt.solo.wave === 2 && gt.solo.targets.length === 4, null, { timeout: 4000 });

// streak pays double after 5 hits; a decoy ends it and pays nothing
const only = kind => p.evaluate(k => { const t = { kind: 'target', yaw: 0, pitch: 0, vyaw: 0, dist: 1, closeMs: 0, approachIn: Infinity, speed: 0 }; gt.look.yaw = gt.look.pitch = 0; gt.solo.targets = [{ ...t, kind: k }, { ...t, yaw: 120 }]; }, kind);
await p.evaluate(() => { gt.look.yaw = gt.look.pitch = 0; }); await p.waitForTimeout(600);
const shootOne = async kind => { await only(kind); const s = await p.evaluate(() => gt.solo.score); await p.mouse.click(200, 300); await p.waitForTimeout(400); return await p.evaluate(() => gt.solo.score) - s; };
for (let i = 0; i < 5; i++) assert.equal(await shootOne('target'), 500);
assert.equal(await p.textContent('#streakN'), 'x2'); assert.equal(await shootOne('target'), 1000);
await only('decoy'); await p.waitForTimeout(100); await p.screenshot({ path: path.join(shotsDir, 'holi-solo-decoy.png') });
assert.equal(await p.evaluate(() => document.getElementById('crosshair').classList.contains('on')), false, 'no red crosshair on a decoy');
assert.equal(await shootOne('decoy'), 0); assert.equal(await p.isVisible('#streak'), false, 'decoy ends the streak');

// the beam goes from the gun's muzzle to the crosshair, also when aim assist hits a target slightly off-centre
for (const theme of ['holi', 'scifi']) {
  p = await page(theme, true);
  await p.click('#btnSolo');
  await p.waitForFunction(() => gt.solo.targets.length === 3, null, { timeout: 5000 });
  await p.evaluate(() => { gt.solo.targets.forEach(t => t.vyaw = 0); const t = gt.solo.targets[0]; gt.look.yaw = t.yaw - 7; gt.look.pitch = t.pitch + 3; });
  await p.waitForTimeout(700); // view glides onto the offset aim
  await p.evaluate(() => ['pointerdown', 'pointerup'].forEach(t => document.getElementById('fight').dispatchEvent(new PointerEvent(t, { bubbles: true }))));
  const r = await p.evaluate(() => { const m = document.getElementById('muzzle').getBoundingClientRect(); return { tr: gt.tracer, mx: m.left + m.width / 2, my: m.top + m.height / 2, score: gt.solo.score }; });
  assert.ok(r.score > 0, theme + ': off-centre hit counts');
  assert.ok(Math.hypot(r.tr.x0 - r.mx, r.tr.y0 - r.my) < 25, theme + ': shot starts at the muzzle'); // recoil may move it a little
  assert.ok(r.tr.y0 > 360 + 60, theme + ': muzzle is below the crosshair, not the screen centre');
  assert.deepEqual([r.tr.x1, r.tr.y1], [200, 360], theme + ': beam ends at the crosshair');
  await p.waitForTimeout(40);
  await p.screenshot({ path: path.join(shotsDir, theme + '-solo-offaim-fire.png') });
}

// gun picker: arrows browse, coins unlock, the gun stays after a reload and its muzzle sits under the crosshair
p = await page('scifi', true);
await p.click('#gunNext');
assert.equal(await p.isDisabled('#btnGun'), true, 'locked without coins'); assert.match(await p.textContent('#gunPrice'), /100 COINS/);
await p.click('#btnSolo');
assert.match(await p.getAttribute('#gunImg', 'src'), /gun-pulse/, 'a locked gun is only a preview');
await p.evaluate(() => localStorage.setItem('gt.profile', JSON.stringify({ coins: 104 }))); await p.reload();
await p.click('#gunNext'); await p.click('#btnGun'); assert.equal(await p.textContent('#gunPrice'), 'OWNED');
await p.click('#gunPrev'); await p.click('#gunPrev'); assert.equal(await p.textContent('#gunName'), 'TITAN-11', 'arrows wrap round');
await p.click('#gunNext'); await p.click('#gunNext'); // back on the Nova: in use again
await p.reload();
assert.equal(await p.textContent('#gunName'), 'NOVA-6');
assert.equal(await p.textContent('#homeCoins'), '4');
assert.match(await p.getAttribute('#homeGun', 'src'), /gun-nova/);
await p.waitForTimeout(400); await p.screenshot({ path: path.join(shotsDir, 'nova-home.png') });
await p.click('#btnSolo');
await p.waitForFunction(() => gt.solo.targets.length === 3, null, { timeout: 5000 });
await p.evaluate(() => { const t = gt.solo.targets[0]; t.vyaw = 0; gt.look.yaw = t.yaw; gt.look.pitch = t.pitch; });
await p.waitForTimeout(600);
assert.equal(await p.textContent('#ammo b'), '16/16', 'its own magazine');
await p.mouse.click(200, 300);
await p.waitForTimeout(60); await p.screenshot({ path: path.join(shotsDir, 'nova-headshot.png') });
assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('gt.profile')).coins), 7, 'solo headshot pays 3');

assert.deepEqual(errors, [], 'no page errors');
console.log('solo e2e ok'); await b.close(); srv.close();

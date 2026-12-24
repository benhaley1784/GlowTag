// (b) Duel with two browsers and a local PeerJS server: create, join, lock, hit, win, rematch, draw.
// The fake camera has no person, so each phone gets a fake pose with the head under the crosshair.
// Run: node tests/duel.e2e.mjs   (~60 s: each lock gives up after 10 s without a body to sample)
import { chromium } from 'playwright';
import { PeerServer } from 'peer';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';

const root = path.resolve(import.meta.dirname, '..');
const T = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const srv = http.createServer((q, r) => { const f = path.join(root, new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html')); fs.existsSync(f) && f.startsWith(root) ? r.writeHead(200, { 'content-type': T[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f)) : r.writeHead(404).end(); }).listen(0);
const PEER = 9123;
const peerSrv = PeerServer({ port: PEER, path: '/' });
const base = `http://localhost:${srv.address().port}/?test&peer=${PEER}`;
const out = path.join(root, 'test-out'); fs.mkdirSync(out, { recursive: true });

const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const errors = [];
async function phone(name, theme, url = base) {
  // bypassCSP: the page only allows the PeerJS cloud; the test talks to localhost instead
  const ctx = await b.newContext({ viewport: { width: 400, height: 720 }, permissions: ['camera'], bypassCSP: true });
  await ctx.addInitScript(([n, t]) => localStorage.setItem('gt.settings', JSON.stringify({ safe: true, name: n, theme: t })), [name, theme]);
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(name + ': ' + e.message));
  await p.goto(url);
  return p;
}
const on = p => p.evaluate(() => document.querySelector('.screen.on').id);
const until = (p, fn, arg, timeout = 30000) => p.waitForFunction(fn, arg, { timeout });
const fighting = p => until(p, () => gt.fighting && gt.hp === 100);
const aimHead = p => p.evaluate(() => {
  const cx = innerWidth / 2, cy = innerHeight / 2, lm = Array.from({ length: 33 }, () => ({ x: cx, y: cy + 200, v: 1 }));
  const set = (i, x, y) => { lm[i] = { x, y, v: 1 }; };
  set(0, cx, cy); set(7, cx - 20, cy); set(8, cx + 20, cy); set(11, cx - 50, cy + 60); set(12, cx + 50, cy + 60);
  set(23, cx - 30, cy + 200); set(24, cx + 30, cy + 200);
  gt.pose = lm;
});
const fire = async (p, n) => { for (let i = 0; i < n; i++) { await p.click('#fire'); await p.waitForTimeout(420); } };

const A = await phone('Asha', 'scifi');
await A.click('#btnPlay'); await A.click('#btnDuel'); await A.click('#btnCreate');
await until(A, () => /^[A-Z2-9]{6}$/.test(document.getElementById('roomCode').textContent));
const room = await A.textContent('#roomCode');
await A.check('input[name=matchTheme][value=holi]', { force: true }); // host picks Holi for the match
await A.waitForTimeout(200);
await A.screenshot({ path: path.join(out, 'scifi-lobby.png') });

const B = await phone('Ravi', 'scifi', base + '&room=' + room);
assert.equal(await on(B), 'duel', 'room link opens the duel screen');
assert.equal(await B.inputValue('#joinCode'), room);
await B.click('#btnJoin');
await until(A, () => document.querySelector('.screen.on').id === 'lock');
await until(B, () => document.querySelector('.screen.on').id === 'lock');
await B.screenshot({ path: path.join(out, 'holi-lock.png') });

// fight: host's theme reaches the guest
await fighting(A); await fighting(B);
assert.equal(await B.evaluate(() => document.body.classList.contains('theme-holi')), true, 'guest uses the host theme');
assert.equal(await B.textContent('#frName'), 'ASHA');
await aimHead(A);
await fire(A, 1);
await until(B, () => gt.hp === 60);
await until(A, () => document.getElementById('frHp').textContent === '60');
await A.screenshot({ path: path.join(out, 'holi-duel-hud.png') });
await fire(A, 2); // 40 x 3 = 120

// knockout, then results
await until(B, () => !document.getElementById('ko').classList.contains('hidden'), null, 5000);
assert.equal(await B.textContent('#koText'), 'TAGGED OUT');

await until(A, () => document.querySelector('.screen.on').id === 'result', null, 6000);
await until(B, () => document.querySelector('.screen.on').id === 'result', null, 6000);
assert.equal(await A.textContent('#resTitle'), 'VICTORY');
assert.equal(await B.textContent('#resTitle'), 'TAGGED OUT');
assert.deepEqual(await Promise.all(['#rsAcc', '#rsHits', '#rsHeads'].map(s => A.textContent(s))), ['100%', '3', '3']);
assert.equal(await A.isVisible('#resDareBox'), true);
await A.screenshot({ path: path.join(out, 'holi-result-win.png') });
await B.screenshot({ path: path.join(out, 'holi-result-lose.png') });

// rematch without locking again
await A.click('#btnAgain'); await B.click('#btnAgain');
await fighting(A); await fighting(B);
assert.equal(await on(A), 'fight');

// draw: both at 20, guest's kill lands first, host's own kill inside the 250 ms window
await aimHead(B);
await fire(A, 2); await fire(B, 2);
await until(A, () => gt.hp === 20); await until(B, () => gt.hp === 20);
const tap = p => p.evaluate(() => document.getElementById('fire').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
await tap(B); await tap(A); // Playwright clicks are too slow for the 250 ms window
await until(A, () => document.querySelector('.screen.on').id === 'result', null, 6000);
await until(B, () => document.querySelector('.screen.on').id === 'result', null, 6000);
assert.equal(await A.textContent('#resTitle'), 'DRAW');
assert.equal(await B.textContent('#resTitle'), 'DRAW');

// home releases the camera and restores your own theme
await B.click('#btnHome');
assert.equal(await B.evaluate(() => document.body.classList.contains('theme-scifi')), true);
assert.equal(await B.evaluate(() => document.getElementById('cam').srcObject), null);
await until(A, () => /left/.test(document.getElementById('resNote').textContent), null, 8000);

assert.deepEqual(errors, [], 'no page errors');
console.log('duel e2e ok');
await b.close(); srv.close(); peerSrv.close?.(); process.exit(0);

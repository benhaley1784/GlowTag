// UI checks for the menus. Run: node tests/ui.test.mjs  (screenshots go to test-out/)
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(import.meta.dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html')));
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f));
}).listen(0);
const url = `http://localhost:${server.address().port}/`;
fs.mkdirSync(path.join(root, 'test-out'), { recursive: true });

const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const errors = [];
const fresh = async (vw = 400) => {
  const ctx = await browser.newContext({ viewport: { width: vw, height: 720 }, permissions: ['camera'] });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  return page;
};
const on = page => page.evaluate(() => document.querySelector('.screen.on')?.id);
const noHScroll = page => page.evaluate(() => document.querySelector('.screen.on').scrollWidth <= innerWidth && document.documentElement.scrollWidth <= innerWidth);
const shot = (page, name) => page.screenshot({ path: path.join(root, 'test-out', name + '.png') });

// (d) safety shows first time, not after agreeing
let page = await fresh();
assert.equal(await on(page), 'safety', 'safety on first launch');
await page.click('#btnSafe');
assert.equal(await on(page), 'home');
await page.reload();
assert.equal(await on(page), 'home', 'no safety after agreeing');

// navigation
await page.click('#btnPlay'); assert.equal(await on(page), 'mode');
await page.click('#btnDuel'); assert.equal(await on(page), 'duel');
await page.click('#duel [data-back]'); assert.equal(await on(page), 'mode');
await page.click('#mode [data-back]'); assert.equal(await on(page), 'home');
await page.click('#btnSettings'); assert.equal(await on(page), 'settings');
await page.click('#btnRules'); assert.equal(await on(page), 'safety');
await page.click('#btnSafeBack'); assert.equal(await on(page), 'settings');

// (c) hide flashes: the flash layers are not displayed, and the choice persists
await page.click('label:has(#optNoFlash)');
// muzzle flash gone, damage flash is a dark dim instead of red
const hidden = () => page.evaluate(() => getComputedStyle(document.getElementById('muzzle')).display === 'none' && !getComputedStyle(document.getElementById('flash')).boxShadow.includes('255, 0, 0'));
assert.equal(await hidden(), true, 'flashes hidden');
await page.reload(); assert.equal(await hidden(), true, 'setting persists');
await page.click('#btnSettings'); await page.click('label:has(#optNoFlash)');
assert.equal(await hidden(), false, 'flashes back');

// localStorage blocked: game still starts
const ctx2 = await browser.newContext({ viewport: { width: 400, height: 720 } });
await ctx2.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }));
const p2 = await ctx2.newPage(); p2.on('pageerror', e => errors.push(e.message)); await p2.goto(url);
assert.equal(await on(p2), 'safety', 'works without storage');

// screenshots of every menu screen in both themes + (e) no horizontal scroll at 360 and 400
for (const theme of ['scifi', 'holi']) {
  for (const vw of [400, 360]) {
    page = await fresh(vw);
    await page.evaluate(t => localStorage.setItem('gt.settings', JSON.stringify({ safe: true, theme: t })), theme);
    await page.reload();
    await page.evaluate(() => document.fonts.ready);
    for (const [id, go] of [['safety', p => p.click('#btnSettings').then(() => p.click('#btnRules'))], ['home', null], ['mode', p => p.click('#btnPlay')],
      ['duel', p => p.click('#btnPlay').then(() => p.click('#btnDuel'))], ['settings', p => p.click('#btnSettings')]]) {
      await page.evaluate(() => document.querySelector('.screen.on [data-back]')?.click());
      if (id !== 'home') { await page.evaluate(() => { document.querySelectorAll('.screen').forEach(s => s.classList.remove('on')); document.getElementById('home').classList.add('on'); }); }
      await page.reload(); if (go) await go(page);
      await page.waitForTimeout(350); // slide-in done
      assert.equal(await on(page), id);
      assert.equal(await noHScroll(page), true, `no horizontal scroll: ${id} ${theme} ${vw}`);
      if (vw === 400) await shot(page, `${theme}-${id}`);
    }
  }
}
assert.equal(await page.evaluate(() => document.fonts.check('700 20px "Chakra Petch"')), true, 'display font loaded');

assert.deepEqual(errors, [], 'no page errors');
await browser.close(); server.close();
console.log('ui ok');

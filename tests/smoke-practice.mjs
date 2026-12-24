// Practice still reaches the lock screen with a fake camera (pose model loads locally).
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
const root = path.resolve(import.meta.dirname, '..');
const T = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const srv = http.createServer((q, r) => { const f = path.join(root, new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html')); fs.existsSync(f) && f.startsWith(root) ? r.writeHead(200, { 'content-type': T[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f)) : r.writeHead(404).end(); }).listen(0);
const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const p = await (await b.newContext({ viewport: { width: 400, height: 720 }, permissions: ['camera'] })).newPage();
await p.goto(`http://localhost:${srv.address().port}/`);
await p.click('#btnSafe'); await p.click('#btnPlay'); await p.click('#btnDuel'); await p.click('#btnPractice');
await p.waitForFunction(() => document.querySelector('.screen.on')?.id === 'lock', null, { timeout: 60000 });
await p.waitForFunction(() => document.querySelector('.screen.on')?.id === 'fight', null, { timeout: 20000 }); // gives up locking after 10 s, then starts
console.log('practice ok'); await b.close(); srv.close();

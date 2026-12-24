// Run: node rules.test.js
import assert from 'node:assert/strict';
import { hitZone, colorMatch, rgbToHsv, outcome, segDist } from './rules.js';

// A standing person facing camera, ~100 px shoulders.
const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, v: 1 }));
const set = (i, x, y) => (lm[i] = { x, y, v: 1 });
set(0, 200, 100); set(7, 180, 100); set(8, 220, 100);
set(11, 150, 160); set(12, 250, 160); set(13, 130, 230); set(14, 270, 230); set(15, 120, 300); set(16, 280, 300);
set(23, 170, 300); set(24, 230, 300); set(25, 170, 400); set(26, 230, 400); set(27, 170, 500); set(28, 230, 500);

assert.equal(hitZone(lm, { x: 200, y: 105 }), 'head');
assert.equal(hitZone(lm, { x: 200, y: 230 }), 'body');
assert.equal(hitZone(lm, { x: 170, y: 450 }), 'body');
assert.equal(hitZone(lm, { x: 400, y: 230 }), null);
lm[25].v = 0.1; // hidden knee: thigh no longer counts
assert.equal(hitZone(lm, { x: 170, y: 380 }), null);

assert.equal(segDist({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5);
const red = rgbToHsv(200, 30, 30), red2 = rgbToHsv(220, 50, 40), blue = rgbToHsv(30, 40, 200);
assert.ok(colorMatch(red, red2));
assert.ok(!colorMatch(red, blue));
assert.ok(colorMatch(rgbToHsv(240, 240, 240), rgbToHsv(225, 228, 230)));
assert.ok(!colorMatch(rgbToHsv(240, 240, 240), rgbToHsv(30, 30, 30)));

assert.equal(outcome(40, 0), 'win');
assert.equal(outcome(0, 0), 'draw');
assert.equal(outcome(55, 70), 'lose');
// Target check: friend in red, me in blue. My own reflection must not count.
import { targetCheck, lockQuality, cleanSig } from './rules.js';
const sig = (r, g, b, lr, lg, lb) => ({ torso: rgbToHsv(r, g, b), legs: rgbToHsv(lr, lg, lb) });
const friendSig = sig(200, 30, 30, 30, 30, 40), mySig = sig(30, 40, 200, 30, 30, 40);
assert.equal(targetCheck(sig(210, 40, 35, 35, 35, 45), friendSig, mySig), 'ok');
assert.equal(targetCheck(sig(35, 45, 190, 30, 30, 40), friendSig, mySig), 'self'); // mirror
assert.equal(targetCheck(sig(40, 200, 40, 200, 200, 200), friendSig, mySig), 'wrong'); // bystander
assert.equal(targetCheck(sig(35, 45, 190, 30, 30, 40), null, mySig), 'self'); // skip check still blocks the mirror
assert.equal(targetCheck(null, friendSig, mySig), 'ok');
assert.equal(lockQuality(friendSig, mySig), 'ok'); // shirts differ, trousers same
assert.equal(lockQuality(friendSig, sig(30, 40, 200, 230, 230, 230)), 'good');
assert.equal(lockQuality(friendSig, sig(205, 35, 30, 30, 30, 40)), 'weak'); // same clothes
assert.equal(cleanSig({ torso: { h: 400, s: 0, v: 0 } }), null);
assert.deepEqual(cleanSig({ torso: { h: 10, s: 0.5, v: 0.5, x: 1 }, legs: 'x' }), { torso: { h: 10, s: 0.5, v: 0.5 } });
assert.deepEqual(validMsg({ t: 'locked', sig: 'junk' }), { t: 'locked', sig: null });

// Messages from the other phone
import { validMsg, shotGuard, recordMatch, titles, cleanName } from './rules.js';
assert.equal(validMsg(null), null);
assert.equal(validMsg([1]), null);
assert.equal(validMsg({ t: 'eval' }), null);
assert.equal(validMsg({ t: 'shot', zone: 'legs' }), null);
assert.deepEqual(validMsg({ t: 'shot', zone: 'head', at: 500, dmg: 999 }), { t: 'shot', zone: 'head', at: 500 });
assert.equal(validMsg({ t: 'shot', zone: 'head' }), null); // no time
assert.equal(validMsg({ t: 'hp', hp: 101 }), null);
assert.equal(validMsg({ t: 'start', dare: 99, bo: 1, next: false }), null);
assert.equal(validMsg({ t: 'start', dare: 2, bo: 5, next: false }), null);
assert.equal(validMsg({ t: 'over', hostHp: -5, guestHp: 10 }), null);
assert.equal(validMsg({ t: 'over', hostHp: 1.5, guestHp: 10 }), null);
assert.equal(validMsg({ t: 'hello', v: '0.2', name: '<img src=x onerror=alert(1)>' }).name, 'img src=x onerro'); // brackets stripped, cut to 16
assert.equal(cleanName('x'.repeat(50)).length, 16);
assert.equal(validMsg({ t: 'hello', v: '0.2', name: 42 }).name, 'Friend');

// Shot guard: rapid fire, magazine and reload are enforced on the receiver
// shot(at = shooter time, now = receiver time)
let g = shotGuard();
assert.ok(g.shot(0, 0));
assert.ok(!g.shot(50, 2000)); // faster than allowed, however it arrives
let t = 0; g = shotGuard();
for (let i = 0; i < 6; i++) assert.ok(g.shot(t += 350, 3000)); // the bug in the screenshot: 6 legit shots arriving together all count
assert.ok(!g.shot(t += 350, 3000)); // 7th shot without reload
g.reload(t, 3000); assert.ok(!g.shot(t + 400, 3000)); // still reloading
assert.ok(g.shot(t + 2000, 4500)); // reload done
g = shotGuard(); g.shot(0, 0); g.reload(400, 400); g.reload(500, 500); // spamming reload does not shorten it
assert.ok(!g.shot(900, 900));
g = shotGuard();
assert.ok(!g.shot(10000, 2000)); // cheat: invented future time
assert.ok(!g.shot(NaN, 0));

// Profile
const p = recordMatch({}, { friend: 'Rahul', result: 'win', dare: 'Dance', headshots: 3 }, new Date(2027, 0, 1));
recordMatch(p, { friend: 'Priya', result: 'win', dare: 'Sing', headshots: 7 }, new Date(2027, 0, 2));
assert.equal(p.winStreak, 2); assert.equal(p.dayStreak, 2); assert.equal(p.history[0].friend, 'Priya');
recordMatch(p, { friend: 'Kiran', result: 'lose', dare: 'Sing', headshots: 0 }, new Date(2027, 0, 5));
assert.equal(p.winStreak, 0); assert.equal(p.dayStreak, 1); assert.equal(p.losses, 1);
assert.deepEqual(titles(p), ['Sharpshooter']);
for (let i = 0; i < 25; i++) recordMatch(p, { friend: 'x', result: 'draw', dare: '', headshots: 0 });
assert.equal(p.history.length, 20);
console.log('rules ok');

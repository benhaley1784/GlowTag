// Run: node rules.test.js
import assert from 'node:assert/strict';
import { hitZone, colorMatch, rgbToHsv, outcome, segDist, trackHint } from './rules.js';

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
// turned sideways: shoulders and ears close together, the head zone stays usable
const side = lm.map(p => ({ ...p })); side[7].x = side[8].x = 200; side[11].x = 195; side[12].x = 205;
assert.equal(hitZone(side, { x: 220, y: 100 }), 'head');
assert.equal(trackHint(0.1, true), 'Too dark: face a light'); assert.match(trackHint(0.5, true), /Step back/); assert.match(trackHint(0.95, false), /Too bright/); assert.match(trackHint(0.5, false), /Point/);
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
import { validMsg, shotGuard, recordMatch, titles, cleanName, RULES, GUNS, earn, owns, gunOf, buyGun, migrateNova } from './rules.js';
assert.equal(validMsg(null), null);
assert.equal(validMsg([1]), null);
assert.equal(validMsg({ t: 'eval' }), null);
assert.equal(validMsg({ t: 'shot', zone: 'legs' }), null);
assert.deepEqual(validMsg({ t: 'shot', zone: 'head', at: 500, dmg: 999 }), { t: 'shot', zone: 'head', at: 500 });
assert.equal(validMsg({ t: 'shot', zone: 'head' }), null); // no time
assert.equal(validMsg({ t: 'hp', hp: 101 }), null);
assert.equal(validMsg({ t: 'start', dare: '<>', bo: 1, next: false }), null);
assert.equal(validMsg({ t: 'start', dare: 'Sing', bo: 5, next: false }), null);
assert.equal(validMsg({ t: 'start', dare: 'x'.repeat(99), bo: 1, next: false }).dare.length, 60);
assert.equal(validMsg({ t: 'dare', dare: 5 }), null); assert.deepEqual(validMsg({ t: 'dare', dare: ' <b>Sing ' }), { t: 'dare', dare: 'bSing' });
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
const six = { ...GUNS[0], mag: 6 }; // fixed size, so changing the real magazine does not break this check
let t = 0; g = shotGuard(six);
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

// Coins and guns
const c = {}, [pulse, nova, viper] = GUNS; assert.equal(gunOf(c), pulse, 'everyone starts with the free gun');
buyGun(c, nova); assert.deepEqual(c, {}, 'no coins: stays locked');
earn(c, 'body'); earn(c, 'head'); assert.equal(c.coins, 4);
c.coins = nova.price - 1; buyGun(c, nova); assert.ok(!owns(c, nova)); assert.equal(c.coins, nova.price - 1);
c.coins = nova.price + 5; buyGun(c, nova); assert.equal(gunOf(c), nova); assert.equal(c.coins, 5);
c.coins = 1000; buyGun(c, nova); assert.equal(c.coins, 1000, 'paid once');
c.gun = 'viper'; assert.equal(gunOf(c), pulse, 'a gun you do not own cannot be used'); buyGun(c, viper); assert.deepEqual(c.guns, ['nova', 'viper']);
for (const [old, now] of [[{ nova: true }, { guns: ['nova'], gun: 'nova' }], [{ nova: false }, { guns: ['nova'] }], [{}, {}]]) { migrateNova(old); assert.deepEqual(old, now); }
// Balance: a dearer gun wins at least as fast on body shots (reload included), and nothing beats two headshots
const winMs = (g, dmg) => { const n = Math.ceil(RULES.hp / dmg); return (n - 1) * g.fireGapMs + Math.floor((n - 1) / g.mag) * g.reloadMs; };
GUNS.forEach((g, i) => { if (i) { assert.ok(g.price > GUNS[i - 1].price); assert.ok(winMs(g, g.body) <= winMs(GUNS[i - 1], GUNS[i - 1].body), g.id); } assert.ok(g.head > g.body && g.head * 2 < RULES.hp || winMs(g, g.head) >= winMs(pulse, pulse.head), g.id + ': no faster than the starter with a 2-headshot win'); });
// The other phone's gun: unknown ids become the starter; the guard uses that gun's own limits
assert.equal(validMsg({ t: 'hello', v: '1', gun: 'nuke' }).gun, 'pulse'); assert.equal(validMsg({ t: 'hello', v: '1', gun: 'titan' }).gun, 'titan');
g = shotGuard(GUNS.find(x => x.id === 'phantom')); assert.ok(g.shot(0, 0)); assert.ok(g.shot(240, 240)); g = shotGuard(); g.shot(0, 0); assert.ok(!g.shot(240, 240));
console.log('rules ok');

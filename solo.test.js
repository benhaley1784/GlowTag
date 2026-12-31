// Run: node solo.test.js
import assert from 'node:assert/strict';
import { SOLO, newRun, makeWave, step, project, aimAt, fire, waveCleared, waveSize, wrap, bonus, viewFromOrientation } from './solo.js';

const rand = () => 0.5;
assert.equal(wrap(190), -170); assert.equal(wrap(-190), 170); assert.equal(wrap(360), 0);
assert.equal(waveSize(1), 3); assert.ok(waveSize(5) > waveSize(1)); assert.equal(waveSize(99), SOLO.maxTargets);
assert.equal(makeWave(3, rand).filter(t => t.kind === 'pickup').length, 1, 'pickup every 3 waves');
assert.equal(makeWave(2, rand).filter(t => t.kind === 'pickup').length, 0);

const W = 400;
const run = newRun(); run.wave = 1; run.targets = makeWave(1, rand);
const t0 = run.targets[0];
assert.equal(t0.yaw, 0, 'first target straight ahead');

// aim: centre of a target = head, edge = body, far away = miss
const on = { yaw: t0.yaw, pitch: t0.pitch };
assert.equal(aimAt(run, on, W).zone, 'head');
const r = project(t0, on, W).r, ppd = W / SOLO.fov;
assert.equal(aimAt(run, { yaw: t0.yaw + (r * 0.8) / ppd, pitch: t0.pitch }, W).zone, 'body');
assert.equal(fire(run, { yaw: 0, pitch: 80 }, W), null, 'miss');
assert.equal(run.score, 0); assert.equal(run.targets.length, 3);
const hit = fire(run, on, W);
assert.equal(hit.zone, 'head'); assert.equal(run.score, SOLO.pts.head); assert.equal(run.targets.length, 2);
const strong = newRun(); strong.wave = 2; strong.targets = makeWave(1, rand); assert.equal(fire(strong, on, W, 34 / 15).pts, 1133, 'a stronger gun scores more');
assert.equal(run.shots, 2); assert.equal(run.hits, 1);

// tagging: an approacher closes in, hovers tagMs, then drains health and backs off
const a = run.targets[0]; a.approachIn = 0; a.dist = 0.01;
let tags = 0;
for (let i = 0; i < 60 * 5; i++) tags += step(run, 1 / 60, rand);
assert.ok(tags >= 1, 'tagged'); assert.equal(run.hp, SOLO.hp - tags * SOLO.tagDmg);
assert.equal(newRun().hp, 100);

// pickup heals, capped
run.hp = 90; run.targets.push({ kind: 'pickup', yaw: 100, pitch: 0, vyaw: 0, dist: 1, closeMs: 0, approachIn: Infinity, speed: 0 });
fire(run, { yaw: 100, pitch: 0 }, W); assert.equal(run.hp, 100);
assert.equal(waveCleared(run), false);
run.targets = run.targets.filter(t => t.kind !== 'target'); assert.equal(waveCleared(run), true);
// wave 1 in front of the player, later waves around; new waves centre on where the player looks
assert.ok(makeWave(3, Math.random, 0, -35).every(t => Math.abs(t.pitch + 35) <= SOLO.spawnPitch), 'waves appear where a tilted phone points');
assert.ok(makeWave(3, Math.random, 0, -90).every(t => t.pitch >= -45 - SOLO.spawnPitch), 'and stay reachable');
const w1 = makeWave(1, rand, 50); assert.equal(w1[0].yaw, 50); assert.ok(w1.every(t => Math.abs(wrap(t.yaw - 50)) <= SOLO.arc / 2));
assert.ok(makeWave(6, rand).some(t => Math.abs(t.yaw) > 90), 'later waves surround you');
// aim assist: just outside the drawn radius still hits; the aimed-at target slows
const r2 = newRun(); r2.wave = 1; r2.targets = makeWave(1, rand); const f = r2.targets[0], pr = project(f, { yaw: 0, pitch: f.pitch }, W).r;
assert.ok(aimAt(r2, { yaw: (pr * 1.15) / ppd, pitch: f.pitch }, W), 'assist');
const before = f.yaw; f.vyaw = 10; step(r2, 1, rand, f); assert.ok(Math.abs(wrap(f.yaw - before) - 10 * SOLO.aimSlow) < 1e-9);
// orientation: upright facing alpha = 0 looks at the horizon; turning and tilting move the view the right way
const near = (a, b) => Math.abs(a - b) < 1e-6;
let v = viewFromOrientation(0, 90, 0); assert.ok(near(v.yaw, 0) && near(v.pitch, 0));
v = viewFromOrientation(30, 90, 0); assert.ok(near(v.yaw, -30), 'turn left = alpha up = yaw down');
v = viewFromOrientation(0, 120, 0); assert.ok(near(v.pitch, 30), 'tilt back = look up');
v = viewFromOrientation(0, 89.9, 0); const v2 = viewFromOrientation(0, 90.1, 0); assert.ok(Math.abs(wrap(v.yaw - v2.yaw)) < 1, 'no jump at upright');
// decoys: none early, capped later, worth nothing, and never needed to clear a wave
const decoys = w => makeWave(w, rand).filter(t => t.kind === 'decoy').length;
assert.deepEqual([1, 2, 3, 6, 99].map(decoys), [0, 0, 1, 2, SOLO.maxDecoys]);
const d = newRun(); d.wave = 3; d.targets = makeWave(3, rand).filter(t => t.kind === 'decoy'); assert.ok(waveCleared(d));
const dt = d.targets[0]; assert.deepEqual(fire(d, { yaw: dt.yaw, pitch: dt.pitch }, W), { zone: 'body', kind: 'decoy', pts: 0 }); assert.equal(d.hits, 0); assert.equal(d.score, 0);
assert.deepEqual([0, 4, 5, 10, 99].map(bonus), [1, 1, 2, 3, SOLO.maxBonus]);
console.log('solo ok');

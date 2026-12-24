// Run: node solo.test.js
import assert from 'node:assert/strict';
import { SOLO, newRun, makeWave, step, project, aimAt, fire, waveCleared, waveSize, wrap } from './solo.js';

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
console.log('solo ok');

// Solo mode rules: no DOM, so they can be tested with node. Angles are in degrees.
// Targets live on a sphere around the player: yaw (-180..180, 0 = where the run started), pitch (+ = up).

// ---- tune here ----
export const SOLO = {
  hp: 100,
  fov: 62,                     // horizontal degrees the screen shows
  wave1: 3, perWave: 1, maxTargets: 12,
  drift: 4, driftPerWave: 1.5, // sideways speed, deg/s (wave 1 is gentle so a new player lands hits at once)
  approach: 0.1, approachPerWave: 0.02, // closing speed: dist goes 1 (far) to 0 (in your face) at this rate per second
  arc: 90, arcPerWave: 70,     // early waves spawn in front of you, later ones all around (max 360)
  approachShare: 0.4, approachShareMax: 0.9, // share of a wave that comes in to tag you
  approachDelay: [4, 9],       // seconds before an approacher starts closing in
  tagMs: 3500, tagDmg: 10,     // time a target hovers close before it tags you, and the damage
  size: 9, closeGrow: 1.4,     // radius in degrees when far; at dist 0 it is size * (1 + closeGrow)
  core: 0.38,                  // inner share of the radius that counts as a headshot
  assist: 1.3,                 // aim assist: a hit counts out to this many radii (phones wobble)
  aimSlow: 0.25,               // the target under your crosshair moves at this share of its speed
  spawnPitch: 16,              // targets spawn within ± this many degrees of where the player looks
  pts: { body: 100, head: 250 },
  pickupEvery: 3, pickupHp: 25,
  decoyEvery: 3, maxDecoys: 4, // one more decoy (marked X) every this many waves: shooting it ends your streak
  streakStep: 5, maxBonus: 4,  // points x2 after this many hits in a row, x3 after twice as many...
  waveBannerMs: 1500,
};

export const wrap = a => ((a % 360) + 540) % 360 - 180;
export const waveSize = w => Math.min(SOLO.maxTargets, SOLO.wave1 + (w - 1) * SOLO.perWave);
export const bonus = streak => Math.min(SOLO.maxBonus, 1 + Math.floor(streak / SOLO.streakStep));
const between = ([lo, hi], rand) => lo + rand() * (hi - lo);

export const newRun = () => ({ wave: 0, hp: SOLO.hp, score: 0, shots: 0, hits: 0, heads: 0, targets: [] });

// center, tilt: the yaw and pitch the player faces now, so a new wave starts in view and not up behind the score panels
// when the phone is held tilted down. Tilt is capped so every target stays reachable.
export function makeWave(w, rand = Math.random, center = 0, tilt = 0) {
  tilt = Math.max(-45, Math.min(45, tilt));
  const n = waveSize(w), comers = Math.round(n * Math.min(SOLO.approachShareMax, SOLO.approachShare + (w - 1) * 0.05));
  const speed = SOLO.drift + (w - 1) * SOLO.driftPerWave, arc = Math.min(360, SOLO.arc + (w - 1) * SOLO.arcPerWave);
  const ts = Array.from({ length: n }, (_, i) => ({
    kind: 'target',
    yaw: wrap(center + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * arc / n), // first one straight ahead, the rest fan out to both sides
    pitch: tilt + (rand() * 2 - 1) * SOLO.spawnPitch,
    vyaw: (rand() < 0.5 ? -1 : 1) * speed * (0.6 + rand() * 0.8),
    dist: 1, closeMs: 0,
    approachIn: i < comers ? between(SOLO.approachDelay, rand) : Infinity,
    speed: SOLO.approach + (w - 1) * SOLO.approachPerWave,
  }));
  if (w % SOLO.pickupEvery === 0) ts.push({ kind: 'pickup', yaw: wrap(180 + rand() * 60 - 30), pitch: tilt, vyaw: 4, dist: 1, closeMs: 0, approachIn: Infinity, speed: 0 });
  // Last in the list, so a real target at the same distance wins the aim.
  for (let i = Math.min(SOLO.maxDecoys, Math.floor(w / SOLO.decoyEvery)); i > 0; i--)
    ts.push({ kind: 'decoy', yaw: wrap(center + (rand() - 0.5) * arc), pitch: tilt + (rand() * 2 - 1) * SOLO.spawnPitch, vyaw: speed, dist: 1, closeMs: 0, approachIn: Infinity, speed: 0 });
  return ts;
}

// Moves everything by dt seconds. Returns how many tags landed on the player this step.
// focus: the target under the crosshair, slowed so it does not slide away (aim assist).
export function step(run, dt, rand = Math.random, focus = null) {
  let tags = 0;
  for (const t of run.targets) {
    t.yaw = wrap(t.yaw + t.vyaw * dt * (t.dist === 0 ? 0.2 : 1) * (t === focus ? SOLO.aimSlow : 1)); // hovers almost still when close
    if ((t.approachIn -= dt) > 0) continue;
    t.dist = Math.max(0, t.dist - t.speed * dt);
    if (t.dist > 0) continue;
    t.closeMs += dt * 1000;
    if (t.closeMs >= SOLO.tagMs) { // tag, then back off and come again
      tags++; t.dist = 1; t.closeMs = 0; t.approachIn = between(SOLO.approachDelay, rand);
    }
  }
  run.hp = Math.max(0, run.hp - tags * SOLO.tagDmg);
  return tags;
}

// Screen position and radius in pixels. Flat projection: fine for a 60° view.
export function project(t, view, W) {
  const ppd = W / SOLO.fov;
  return { x: W / 2 + wrap(t.yaw - view.yaw) * ppd, y: 0 - (t.pitch - view.pitch) * ppd, r: SOLO.size * (1 + (1 - t.dist) * SOLO.closeGrow) * ppd };
} // y is relative to the screen centre; callers add H/2

// What the centre crosshair is on: { t, zone: 'head' | 'body' } or null. Closest target wins.
export function aimAt(run, view, W) {
  let best = null;
  for (const t of run.targets) {
    const p = project(t, view, W), d = Math.hypot(p.x - W / 2, p.y);
    if (d <= p.r * SOLO.assist && (!best || t.dist < best.t.dist)) best = { t, zone: d <= p.r * SOLO.core ? 'head' : 'body' };
  }
  return best;
}

// One shot from the centre. power: points multiplier (gun and streak). Returns { zone, kind, pts } on a hit, null on a miss.
export function fire(run, view, W, power = 1) {
  run.shots++;
  const hit = aimAt(run, view, W);
  if (!hit) return null;
  run.targets.splice(run.targets.indexOf(hit.t), 1);
  if (hit.t.kind === 'pickup') { run.hp = Math.min(SOLO.hp, run.hp + SOLO.pickupHp); return { zone: 'body', kind: 'pickup', pts: 0 }; }
  if (hit.t.kind === 'decoy') return { zone: 'body', kind: 'decoy', pts: 0 };
  const pts = Math.round(SOLO.pts[hit.zone] * run.wave * power);
  run.hits++; run.heads += hit.zone === 'head'; run.score += pts;
  return { zone: hit.zone, kind: 'target', pts };
}

export const waveCleared = run => !run.targets.some(t => t.kind === 'target');

// Where the rear camera points, from deviceorientation angles (degrees). Uses the full rotation, so it does not jump
// when the phone is held upright (plain alpha does). Portrait only. yaw: compass-style, pitch: + = up.
export function viewFromOrientation(alpha, beta, gamma) {
  const r = Math.PI / 180, cA = Math.cos(alpha * r), sA = Math.sin(alpha * r), cB = Math.cos(beta * r), sB = Math.sin(beta * r), cG = Math.cos(gamma * r), sG = Math.sin(gamma * r);
  const x = -(cA * sG + cG * sA * sB), y = -(sA * sG - cA * cG * sB), z = -cB * cG; // device -Z (camera) in earth axes
  return { yaw: Math.atan2(x, y) / r, pitch: Math.asin(Math.max(-1, Math.min(1, z))) / r };
}

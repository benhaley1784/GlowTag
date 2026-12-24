// Pure game rules: no DOM, so they can be tested with node.
export const RULES = { hp: 100, head: 40, body: 15, mag: 6, reloadMs: 2000, fireGapMs: 350, roundS: 90, countdownS: 3, freshMs: 300 };

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.min(a.v ?? 1, b.v ?? 1) });
const seen = p => (p.v ?? 1) > 0.5;

export function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

// lm: 33 MediaPipe pose points in screen pixels ({x,y,v}). p: crosshair. Returns 'head' | 'body' | null.
export function hitZone(lm, p) {
  const sw = dist(lm[11], lm[12]);
  if (!sw) return null;
  // Slightly generous zones: a phone wobbles, and a hit that looked right must count.
  const headR = Math.max(dist(lm[7], lm[8]) * 0.9, sw * 0.35);
  if (dist(p, lm[0]) <= headR) return 'head';
  const segs = [
    [mid(lm[11], lm[12]), mid(lm[23], lm[24]), sw * 0.65], // torso
    [lm[11], lm[13], sw * 0.22], [lm[13], lm[15], sw * 0.18],
    [lm[12], lm[14], sw * 0.22], [lm[14], lm[16], sw * 0.18],
    [lm[23], lm[25], sw * 0.26], [lm[25], lm[27], sw * 0.2],
    [lm[24], lm[26], sw * 0.26], [lm[26], lm[28], sw * 0.2],
  ];
  for (const [a, b, r] of segs) if (seen(a) && seen(b) && segDist(p, a, b) <= r) return 'body';
  return null;
}

export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: mx ? d / mx : 0, v: mx };
}

// 0 = same colour, about 1+ = clearly different. Hue is ignored for greys, where it is noise.
export function colorDist(a, b) {
  const dh = a.s < 0.25 || b.s < 0.25 ? 0 : Math.min(Math.abs(a.h - b.h), 360 - Math.abs(a.h - b.h)) / 180;
  return Math.hypot(dh * 1.5, a.s - b.s, (a.v - b.v) * 1.2);
}
// A signature is { torso, legs? } colours. Legs make two people in similar shirts easier to tell apart.
export const sigDist = (a, b) => a.legs && b.legs ? (colorDist(a.torso, b.torso) + colorDist(a.legs, b.legs)) / 2 : colorDist(a.torso, b.torso);
export const SIG_TOL = 0.35;
export const colorMatch = (a, b) => colorDist(a, b) < SIG_TOL;

// shortcut: colour-only check, fooled by same-shade clothes (known limit in GDD); upgrade with body shape + face check.
// seen: who is under the crosshair. friend: locked signature. self: how the friend's phone saw ME, so my own
// reflection in a mirror is rejected. Returns 'ok' | 'wrong' | 'self'.
export function targetCheck(seen, friend, self) {
  if (!seen) return 'ok'; // could not sample (person half off screen): do not punish the shooter
  const df = friend ? sigDist(seen, friend) : Infinity;
  if (self && sigDist(seen, self) < Math.min(df, SIG_TOL)) return 'self';
  return !friend || df < SIG_TOL ? 'ok' : 'wrong';
}
// Lock quality: how different the two players look. Low means the target check cannot help much.
export const lockQuality = (friend, self) => !friend || !self ? 'unknown' : sigDist(friend, self) >= SIG_TOL * 2 ? 'good' : sigDist(friend, self) >= SIG_TOL ? 'ok' : 'weak';

const hsvOk = c => c && typeof c === 'object' && Number.isFinite(c.h) && c.h >= 0 && c.h <= 360 && [c.s, c.v].every(x => Number.isFinite(x) && x >= 0 && x <= 1);
export const cleanSig = s => s && typeof s === 'object' && hsvOk(s.torso)
  ? { torso: { h: s.torso.h, s: s.torso.s, v: s.torso.v }, ...(hsvOk(s.legs) ? { legs: { h: s.legs.h, s: s.legs.s, v: s.legs.v } } : {}) } : null;

// From one player's point of view.
export const outcome = (myHp, friendHp) => myHp > friendHp ? 'win' : myHp < friendHp ? 'lose' : 'draw';

// ---------- trust boundary: everything from the other phone goes through here ----------
export const DARE_COUNT = 7;
const int = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
export const cleanName = s => typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f-\u009f<>]/g, '').trim().slice(0, 16) : '';

// Returns a clean copy with only known fields, or null to drop the message.
export function validMsg(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  switch (m.t) {
    case 'hello': return typeof m.v === 'string' && m.v.length <= 10 ? { t: 'hello', v: m.v, name: cleanName(m.name) || 'Friend' } : null;
    case 'locked': return { t: 'locked', sig: cleanSig(m.sig) };
    case 'again': return { t: 'again' };
    case 'reload': return int(m.at, 0, 600000) ? { t: 'reload', at: m.at } : null;
    case 'hp': return int(m.hp, 0, RULES.hp) ? { t: 'hp', hp: m.hp } : null;
    case 'start': return int(m.dare, 0, DARE_COUNT - 1) && (m.bo === 1 || m.bo === 3) && typeof m.next === 'boolean' ? { t: 'start', dare: m.dare, bo: m.bo, next: m.next, theme: m.theme === 'holi' ? 'holi' : 'scifi' } : null;
    case 'shot': return [null, 'head', 'body'].includes(m.zone) && int(m.at, 0, 600000) ? { t: 'shot', zone: m.zone, at: m.at } : null;
    case 'over': return int(m.hostHp, 0, RULES.hp) && int(m.guestHp, 0, RULES.hp) ? { t: 'over', hostHp: m.hostHp, guestHp: m.guestHp } : null;
  }
  return null;
}

// The target's phone replays the shooter's weapon rules, so a modified client cannot fire
// faster, skip reloads or exceed the magazine.
// `at` = shooter's own time since FIGHT (ms), so bunched-up network delivery never rejects real shots.
// `now` = receiver's time since FIGHT. A shooter cannot claim times far in the future (tol), which
// stops a cheat from inventing well-spaced timestamps and sending them all at once.
export function shotGuard(r = RULES, tol = 1500) {
  let ammo = r.mag, last = -Infinity, readyAt = -Infinity;
  const ok = (at, now) => Number.isFinite(at) && at <= now + tol;
  return {
    shot(at, now) {
      if (!ok(at, now) || ammo === 0 || at < readyAt || at < last + r.fireGapMs - 20) return false;
      last = at; ammo--; return true;
    },
    reload(at, now) {
      if (!ok(at, now) || at < readyAt) return false; // spamming reload does not shorten it
      ammo = r.mag; readyAt = at + r.reloadMs - 20; return true;
    },
  };
}

// ---------- local profile (stays on the phone) ----------
export const dayKey = d => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
export function recordMatch(p, { friend, result, dare, headshots }, now = new Date()) {
  p.history = [{ friend, result, dare, at: +now }, ...(p.history ?? [])].slice(0, 20);
  p.wins = (p.wins ?? 0) + (result === 'win'); p.losses = (p.losses ?? 0) + (result === 'lose');
  p.winStreak = result === 'win' ? (p.winStreak ?? 0) + 1 : 0;
  p.headshots = (p.headshots ?? 0) + headshots;
  return bumpDay(p, now);
}
// Daily streak: shared by duel and solo, counts days in a row with at least one game.
export function bumpDay(p, now = new Date()) {
  const today = dayKey(now), yesterday = dayKey(new Date(+now - 864e5));
  if (p.lastDay !== today) p.dayStreak = p.lastDay === yesterday ? (p.dayStreak ?? 0) + 1 : 1;
  p.lastDay = today;
  return p;
}
export const titles = p => [p.headshots >= 10 && 'Sharpshooter', p.dares >= 20 && 'Dare Master'].filter(Boolean);

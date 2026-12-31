// Pure game rules: no DOM, so they can be tested with node.
export const RULES = { hp: 100, roundS: 90, countdownS: 3, freshMs: 300 };

// Every gun, in the order the home screen shows them. price: coins. body/head: damage out of 100 health (solo: a stronger gun scores more).
// mag: bullets. fireGapMs: time between shots. c: beam colour. Art: art/gun-<id>.webp, 800x900 with the barrel tip at (400, 70).
// Both phones must have the same table: raise VERSION in game.js after changing it.
export const GUNS = [
  { id: 'pulse',   name: 'PULSE-6',    price: 0,    body: 15, head: 40, mag: 12, fireGapMs: 350, reloadMs: 2000, c: '#3de8ff' },
  { id: 'nova',    name: 'NOVA-6',     price: 100,  body: 15, head: 40, mag: 16, fireGapMs: 330, reloadMs: 1800, c: '#3de8ff' },
  { id: 'viper',   name: 'VIPER-3',    price: 250,  body: 18, head: 42, mag: 12, fireGapMs: 350, reloadMs: 1800, c: '#b04dff' },
  { id: 'phantom', name: 'PHANTOM-5',  price: 500,  body: 14, head: 36, mag: 20, fireGapMs: 240, reloadMs: 1900, c: '#ff3df5' },
  { id: 'aurum',   name: 'AURUM-7',    price: 900,  body: 22, head: 45, mag: 10, fireGapMs: 390, reloadMs: 1700, c: '#ffb81f' },
  { id: 'inferno', name: 'INFERNO-9',  price: 1400, body: 34, head: 60, mag: 6,  fireGapMs: 700, reloadMs: 2200, c: '#ff3030' },
  { id: 'titan',   name: 'TITAN-11',   price: 2000, body: 20, head: 48, mag: 18, fireGapMs: 300, reloadMs: 1600, c: '#2f9dff' },
];
export const gunById = id => GUNS.find(g => g.id === id) ?? GUNS[0];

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
  // Ears and shoulders narrow when a person turns sideways; the torso does not, so it keeps the head zone from shrinking.
  const torso = seen(lm[23]) && seen(lm[24]) ? dist(mid(lm[11], lm[12]), mid(lm[23], lm[24])) : 0;
  const headR = Math.max(dist(lm[7], lm[8]) * 0.9, sw * 0.35, torso * 0.22);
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

// Why the tracker cannot lock on. v: brightness of the whole picture (0..1), person: a body is in view but not all of it.
// shortcut: thresholds are estimates, tune them on real phones (auto-exposure lifts dark rooms).
export const trackHint = (v, person) => v < 0.2 ? 'Too dark: face a light' : person ? 'Step back: show shoulders and hips' : v > 0.9 ? 'Too bright: turn away from the light' : 'Point the camera at your friend';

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
const int = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const cleanText = (s, max) => typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f-\u009f<>]/g, '').trim().slice(0, max) : '';
export const cleanName = s => cleanText(s, 16);
export const cleanDare = s => cleanText(s, 60);

// Returns a clean copy with only known fields, or null to drop the message.
export function validMsg(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  switch (m.t) {
    case 'hello': return typeof m.v === 'string' && m.v.length <= 10 ? { t: 'hello', v: m.v, name: cleanName(m.name) || 'Friend', gun: gunById(m.gun).id } : null;
    case 'locked': return { t: 'locked', sig: cleanSig(m.sig) };
    case 'again': return { t: 'again' };
    case 'reload': return int(m.at, 0, 600000) ? { t: 'reload', at: m.at } : null;
    case 'hp': return int(m.hp, 0, RULES.hp) ? { t: 'hp', hp: m.hp } : null;
    case 'start': return cleanDare(m.dare) && (m.bo === 1 || m.bo === 3) && typeof m.next === 'boolean' ? { t: 'start', dare: cleanDare(m.dare), bo: m.bo, next: m.next, theme: m.theme === 'holi' ? 'holi' : 'scifi' } : null;
    case 'dare': return cleanDare(m.dare) ? { t: 'dare', dare: cleanDare(m.dare) } : null;
    case 'shot': return [null, 'head', 'body'].includes(m.zone) && int(m.at, 0, 600000) ? { t: 'shot', zone: m.zone, at: m.at } : null;
    case 'over': return int(m.hostHp, 0, RULES.hp) && int(m.guestHp, 0, RULES.hp) ? { t: 'over', hostHp: m.hostHp, guestHp: m.guestHp } : null;
  }
  return null;
}

// The target's phone replays the rules of the shooter's gun (r), so a modified client cannot fire
// faster, skip reloads or exceed the magazine.
// `at` = shooter's own time since FIGHT (ms), so bunched-up network delivery never rejects real shots.
// `now` = receiver's time since FIGHT. A shooter cannot claim times far in the future (tol), which
// stops a cheat from inventing well-spaced timestamps and sending them all at once.
export function shotGuard(r = GUNS[0], tol = 1500) {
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
// Coins and guns. p.guns: ids bought, p.gun: id in use.
export const COINS = { body: 1, head: 3 };
export const earn = (p, zone) => { p.coins = (p.coins ?? 0) + COINS[zone]; };
export const owns = (p, g) => !g.price || !!p.guns?.includes(g.id);
export const gunOf = p => { const g = gunById(p.gun); return owns(p, g) ? g : GUNS[0]; };
export function buyGun(p, g) {
  if (owns(p, g) || !(p.coins >= g.price)) return;
  p.coins -= g.price; p.guns = [...(p.guns ?? []), g.id]; p.gun = g.id;
}
// v0.8 saved the only unlock as p.nova (true = in use, false = owned but put away): keep what the player paid for.
export function migrateNova(p) {
  if (p.nova === undefined) return;
  p.guns = ['nova']; if (p.nova) p.gun = 'nova';
  delete p.nova;
}
export const titles = p => [p.headshots >= 10 && 'Sharpshooter', p.dares >= 20 && 'Dare Master'].filter(Boolean);

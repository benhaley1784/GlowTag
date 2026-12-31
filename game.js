import { RULES, hitZone, rgbToHsv, targetCheck, lockQuality, outcome, validMsg, shotGuard, cleanName, cleanDare, trackHint, recordMatch, bumpDay, titles, GUNS, gunById, earn, owns, gunOf, buyGun, migrateNova } from './rules.js';
import { SOLO, newRun, makeWave, step, project, aimAt, fire, bonus, waveCleared, wrap, viewFromOrientation } from './solo.js';

const VERSION = '0.10'; // both phones must match: raise it when messages or the GUNS table change
const MP = 'vendor/mediapipe';
// Placeholder dares that follow the GDD rules (safe, legal, no strangers, no money, nothing humiliating). Replace with your list.
const DARES = {
  light: ['Sing a song in the lift', 'Dance for 10 seconds', 'Give everyone here a compliment', 'Do your best Bollywood dialogue',
    'Walk like a model for 10 steps', 'Speak only in rhymes for 1 minute', 'Do 10 jumping jacks'],
  spicy: ['Act out how you lost, in slow motion', 'Do your best impression of the winner', 'Tell us your most embarrassing story',
    'Give a 30-second speech praising the winner', 'Sing everything you say for 2 minutes', 'Dance to a song the winner picks', 'Read your last search out loud like the news'],
};

const $ = id => document.getElementById(id);
const video = $('cam'), cv = $('overlay'), ctx = cv.getContext('2d');
const sampler = document.createElement('canvas').getContext('2d', { willReadFrequently: true });

// ---------- local storage (never leaves the phone) ----------
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('gt.' + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem('gt.' + k, JSON.stringify(v)); } catch { /* private mode: play still works */ } };
const settings = { name: '', theme: 'scifi', sound: true, vol: 0.8, vibe: true, noflash: false, lang: 'en', safe: false, ...load('settings', {}) };
const profile = load('profile', {}); migrateNova(profile);
let gun = gunOf(profile), friendGun = GUNS[0];
const saveSettings = () => save('settings', settings);

// ---------- state ----------
let peer, conn, isHost = false, practice = false, screen = 'home', friendName = 'Friend';
let landmarker, camStream, pose = null, rawPose = null, poseAt = 0;
let lockSig = null, selfSig = null, myLocked = false, friendLocked = false;
let fightStart = 0;
const since = () => Math.max(0, Math.round(performance.now() - fightStart)); // ms since FIGHT on this phone
let hp, friendHp, ammo, reloading, lastShot, shots, hits, heads, wrongs, roundEnd = 0, fighting = false, ending = false, timerId;
let dare = '', bo = 1, myWins = 0, frWins = 0, seriesOver = true, roundNo = 0, seriesHeads = 0;
let wantAgain = false, friendWantsAgain = false, friendGone = false, guard = shotGuard();

function show(id) {
  if (id === 'home') { shown = GUNS.indexOf(gun); homeStats(); }
  if (id === 'home' || id === 'duel') $(id).querySelector('h1, h2').after($('notices')); // room links open duel directly
  screen = id;
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id));
}
function message(text) { clearKo(); fighting = false; clearInterval(timerId); $('msgText').textContent = text; show('msg'); }
function pulse(el, cls = 'go') { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
function gunAnim(cls) { const g = $('gun'); g.className = ''; void g.offsetWidth; g.className = cls; } // one animation at a time
function big(text, head = false) { $('bigtext').textContent = text; $('bigtext').classList.toggle('head', head); pulse($('bigtext')); }
let headFlashAt = -Infinity;
function headshot() { // same moment for the shooter and the player who was hit
  big('HEADSHOT!', true); sound('head'); sound('boom');
  const now = performance.now();
  if (now - headFlashAt > 500) { headFlashAt = now; pulse($('headflash')); } // seizure safety: never more than 2 full-screen flashes a second
}
function coins(zone) { earn(profile, zone); save('profile', profile); }
const vibrate = ms => settings.vibe && navigator.vibrate?.(ms);

// Phones only allow sound after a tap, so audio starts (or resumes) on every tap.
let audio;
// Your sound files for shooting and reloading; everything else is generated below.
const sfx = {};
function initAudio() {
  if (audio) { if (audio.state !== 'running') audio.resume(); return; }
  try { audio = new AudioContext(); } catch { return; /* sound is optional */ }
  for (const [k, f] of [['shot', 'submachine-gun.mp3'], ['reload', 'reload_sound.mp3']])
    fetch('sounds/' + f).then(r => r.arrayBuffer()).then(b => audio.decodeAudioData(b)).then(buf => { sfx[k] = buf; }).catch(() => {});
}
// Plays a loaded file; maxS cuts it short with a quick fade. Returns false if not loaded yet (caller falls back to a generated sound).
function play(name, maxS) {
  if (!settings.sound || !audio || !sfx[name]) return false;
  const s = audio.createBufferSource(), g = audio.createGain(), t = audio.currentTime;
  s.buffer = sfx[name]; g.gain.value = settings.vol; s.connect(g).connect(audio.destination);
  if (maxS) { g.gain.setValueAtTime(settings.vol, t + maxS - 0.06); g.gain.linearRampToValueAtTime(0, t + maxS); s.start(t, 0, maxS); } else s.start(t);
  return true;
}
document.addEventListener('pointerdown', initAudio, true);
// Generated sounds (no files): [wave, start Hz, end Hz, ms, volume]. 'noise' = filtered white noise.
const SFX = {
  click: ['square', 900, 700, 40, 0.05], confirm: ['triangle', 660, 990, 120, 0.09], fire: ['noise', 2400, 300, 110, 0.35],
  hit: ['triangle', 900, 500, 90, 0.12], head: ['square', 1300, 2100, 300, 0.25], boom: ['noise', 5000, 120, 500, 0.7], reload: ['sawtooth', 180, 420, 240, 0.06],
  hurt: ['sawtooth', 220, 70, 260, 0.14], ko: ['sawtooth', 500, 35, 700, 0.18], win: ['triangle', 520, 1040, 500, 0.12],
  lose: ['triangle', 420, 140, 650, 0.12], wave: ['square', 440, 880, 260, 0.07], pickup: ['sine', 600, 1400, 220, 0.12],
};
let noiseBuf;
function sound(name) {
  if (!settings.sound || !audio || !settings.vol) return;
  try {
    const [type, f0, f1, ms, vol] = SFX[name], t = audio.currentTime, end = t + ms / 1000, g = audio.createGain();
    g.gain.setValueAtTime(vol * settings.vol, t); g.gain.exponentialRampToValueAtTime(0.0001, end);
    let src;
    if (type === 'noise') {
      noiseBuf ??= (() => { const b = audio.createBuffer(1, audio.sampleRate / 2, audio.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; })();
      src = audio.createBufferSource(); src.buffer = noiseBuf;
      const f = audio.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, end);
      src.connect(f).connect(g);
    } else {
      src = audio.createOscillator(); src.type = type;
      src.frequency.setValueAtTime(f0, t); src.frequency.exponentialRampToValueAtTime(f1, end);
      src.connect(g);
    }
    g.connect(audio.destination); src.start(t); src.stop(end);
  } catch { /* sound is optional */ }
}

// ---------- camera + pose ----------
// withPose = false (solo): camera only, no pose model, and no error screen, since solo also plays on a dark background.
async function startCamera(withPose = true) {
  if (!camStream) {
    if (!navigator.mediaDevices?.getUserMedia) { if (withPose) message('This browser has no camera access. Open the link in Chrome or Safari over https.'); return false; }
    try {
      // 960x540 is plenty for the pose model and costs less battery than 720p+.
      camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 30, max: 30 } }, audio: false });
    } catch {
      if (withPose) message('Camera blocked. Allow camera access, or open this link in Chrome instead of an in-app browser.');
      return false;
    }
    video.srcObject = camStream;
    await video.play().catch(() => {});
  }
  if (withPose && !landmarker) {
    big('LOADING...');
    try {
      const { PoseLandmarker, FilesetResolver } = await import(`./${MP}/vision_bundle.mjs`);
      const files = await FilesetResolver.forVisionTasks(new URL(`${MP}/wasm`, location.href).href);
      const opts = d => ({ baseOptions: { modelAssetPath: `${MP}/pose_landmarker_lite.task`, delegate: d }, runningMode: 'VIDEO', numPoses: 1 });
      landmarker = await PoseLandmarker.createFromOptions(files, opts('GPU')).catch(() => PoseLandmarker.createFromOptions(files, opts('CPU')));
    } catch {
      message('Could not load the body tracker. Reload the page.');
      return false;
    }
  }
  return true;
}
// Battery: the camera is off whenever no screen needs it.
function stopCamera() {
  camStream?.getTracks().forEach(t => t.stop());
  camStream = null; video.srcObject = null; pose = rawPose = null;
}

// Map normalized video points to screen pixels (video uses object-fit: cover).
function toScreen(lm) {
  const W = innerWidth, H = innerHeight, vw = video.videoWidth, vh = video.videoHeight;
  const s = Math.max(W / vw, H / vh), ox = (W - vw * s) / 2, oy = (H - vh * s) / 2;
  return lm.map(p => ({ x: p.x * vw * s + ox, y: p.y * vh * s + oy, v: p.visibility ?? 1 }));
}

// Battery: pose detection runs at most 30 times a second (the camera's own rate), drawing runs per frame.
const DETECT_MS = 33;
let lastTs = 0;
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  if (solo && screen === 'fight') soloFrame(now); // solo: no pose model at all
  else if (window.gt?.pose) { pose = gt.pose; poseAt = now; } // test hook: skips the (slow, headless) model
  else if (landmarker && video.readyState >= 2 && ['lock', 'fight'].includes(screen) && now - lastTs >= DETECT_MS) {
    lastTs = now;
    const lm = landmarker.detectForVideo(video, now).landmarks[0];
    if (lm) { rawPose = lm; pose = toScreen(lm); poseAt = now; }
  }
  if (screen === 'fight' && !solo) aimHint(now);
  if (screen === 'lock') autoLock(now); // outside the camera check so the 10 s give-up still fires if the camera stalls
  draw(now);
}
// The crosshair shows what a tap would hit right now: red = body, gold = head. So a body hit never looks like a missed headshot.
function crosshair(zone) { $('crosshair').classList.toggle('on', !!zone); $('crosshair').classList.toggle('head', zone === 'head'); }
function aimHint(now) {
  const zone = fresh() ? hitZone(pose, { x: innerWidth / 2, y: innerHeight / 2 }) : null;
  crosshair(zone);
  $('hint').textContent = zone === 'head' ? 'HEAD! TAP NOW!' : zone ? 'TAP NOW!' : fresh() ? 'Move the + onto your friend' : whyNot(now);
}
// Tells the player what to fix when the tracker cannot see the friend. Checked once a second, so the text can be read.
let why = '', whyAt = -Infinity;
function whyNot(now) {
  if (now - whyAt < 1000) return why;
  whyAt = now;
  return why = video.readyState < 2 ? 'Starting the camera...' : trackHint(avgColor(0, 0, video.videoWidth, video.videoHeight).v, fresh());
}
// ---------- effects (one canvas, drawn only while something is on it) ----------
const THEME_FX = {
  holi: { colors: ['#ff2fa8', '#ffd400', '#2ee86b', '#2f8cff', '#ff7a00'], kind: 'powder' },
  scifi: { colors: ['#0ff', '#7af', '#f0f', '#fff'], kind: 'spark' },
};
let parts = [], tracer = null, drawn = false, floats = [], fx = [];
// Sprite-sheet effects cut from art/Sci-Fi Shooter VFX Sprite Sheet.png: 160px square frames in one row. dx: how far each frame's art sits off-centre.
const FX = { hit: { img: Object.assign(new Image(), { src: 'art/fx-hit.png' }), n: 7, ms: 260, dx: [1, -12, -15, -8, 7, 18, 14] }, flash: { img: Object.assign(new Image(), { src: 'art/fx-flash.png' }), n: 8, ms: 160, dx: [3, -30, -36, -31, -19, -8, 8, 9] } };
const addFx = (k, x, y, size, n = FX[k].n) => { if (!settings.noflash) fx.push({ k, x, y, size, n, at: performance.now() }); };
function burst(x, y, big) {
  addFx('hit', x, y, big ? 220 : 160);
  const fx = THEME_FX[document.body.classList.contains('theme-holi') ? 'holi' : 'scifi'];
  if (settings.noflash) { // Hide flashes: a soft tint instead of a burst
    fx.colors.slice(0, 3).forEach(c => parts.push({ x, y, vx: 0, vy: -0.2, life: 0.35, kind: 'powder', c, r: big ? 30 : 20 }));
    return;
  }
  const n = big ? 46 : 26;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = (fx.kind === 'powder' ? 1.5 : 4) + Math.random() * (big ? 7 : 4);
    parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, kind: fx.kind,
      c: fx.colors[i % fx.colors.length], r: fx.kind === 'powder' ? 6 + Math.random() * 14 : 2 + Math.random() * 2 });
  }
}
function draw(now) {
  const lockBox = screen === 'lock' && pose && now - poseAt < 500;
  const soloOn = solo && screen === 'fight';
  if (!lockBox && !parts.length && !tracer && !soloOn && !floats.length && !fx.length) { if (drawn) { ctx.clearRect(0, 0, cv.width, cv.height); drawn = false; } return; }
  if (cv.width !== innerWidth || cv.height !== innerHeight) { cv.width = innerWidth; cv.height = innerHeight; }
  ctx.clearRect(0, 0, cv.width, cv.height); drawn = true;
  if (soloOn) drawSolo(now);
  if (lockBox) {
    const xs = pose.map(p => p.x), ys = pose.map(p => p.y), x = Math.min(...xs), y = Math.min(...ys);
    ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue('--a'); ctx.lineWidth = 3;
    ctx.strokeRect(x - 10, y - 30, Math.max(...xs) - x + 20, Math.max(...ys) - y + 40);
  }
  if (tracer) { // laser beam from the barrel to the crosshair, then a flare where it lands
    const t = (now - tracer.at) / BEAM_MS;
    if (t >= 1) tracer = null;
    else {
      const { x0, y0, x1, y1, c, soft } = tracer, f = 1 - t;
      ctx.lineCap = 'round';
      const layers = soft ? [[4, 0.6, c]] : [[18, 0.22, c], [8, 0.55, c], [3, 1, '#fff']]; // glow, colour, hot core
      for (const [w, a, col] of layers) {
        ctx.globalAlpha = a * f; ctx.strokeStyle = col; ctx.lineWidth = w * (0.6 + 0.4 * f);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      }
      if (!soft) {
        for (const [x, y, r] of [[x0, y0, 55], [x1, y1, 14 + 30 * t]]) { // muzzle flash, impact
          const g = ctx.createRadialGradient(x, y, 0, x, y, r);
          g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(0.35, c); g.addColorStop(1, c + '00'); // same colour, see-through
          ctx.globalAlpha = f; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }
  }
  fx = fx.filter(e => now - e.at < FX[e.k].ms * e.n / FX[e.k].n);
  for (const e of fx) {
    const s = FX[e.k], i = Math.min(e.n - 1, (now - e.at) / s.ms * s.n | 0);
    if (s.img.complete && s.img.naturalWidth) ctx.drawImage(s.img, i * 160, 0, 160, 160, e.x - e.size / 2 - s.dx[i] * e.size / 160, e.y - e.size / 2, e.size, e.size);
  }
  for (const p of parts) {
    p.x += p.vx; p.y += p.vy; p.vx *= 0.9; p.vy = p.vy * 0.9 + (p.kind === 'powder' ? 0.15 : 0.3); p.life -= p.kind === 'powder' ? 0.022 : 0.045;
    ctx.globalAlpha = Math.max(0, p.life); ctx.fillStyle = p.c;
    if (p.kind === 'powder') { ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (2 - p.life), 0, 7); ctx.fill(); }
    else { ctx.strokeStyle = p.c; ctx.lineWidth = p.r; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 3, p.y - p.vy * 3); ctx.stroke(); }
  }
  ctx.globalAlpha = 1;
  parts = parts.filter(p => p.life > 0);
  ctx.font = 'italic 700 26px "Chakra Petch", sans-serif'; ctx.textAlign = 'center';
  floats = floats.filter(f => now - f.at < 700);
  for (const f of floats) { const k = (now - f.at) / 700; ctx.globalAlpha = 1 - k; ctx.fillStyle = f.c; ctx.fillText(f.text, f.x, f.y - k * 50); }
  ctx.globalAlpha = 1;
}
// Every shot is visible: beam + flare + crosshair kick. Hide flashes keeps a thin, dim beam so you still see you fired.
const BEAM_MS = 220;
// Hits are decided at the screen centre; the beam is only drawn, from the gun's muzzle to the crosshair.
function muzzle() {
  const m = $('muzzle').getBoundingClientRect(), x = m.left + m.width / 2, y = m.top + m.height / 2;
  pulse($('crosshair'), 'kick');
  const starter = gun === GUNS[0], holi = starter && document.body.classList.contains('theme-holi'), c = holi ? '#ffb347' : gun.c;
  if (starter) holi ? addFx('flash', x, y, 150) : addFx('hit', x, y, 130, 3); // the sprites are orange and blue: other guns only get the flare in their own colour
  tracer = { x0: x, y0: y, x1: innerWidth / 2, y1: innerHeight / 2, at: performance.now(), c, soft: settings.noflash };
}
// Small sparks where a missed shot lands, so a miss still feels like a shot.
const missSparks = (x, y) => addFx('hit', x, y, 90) || parts.push(...Array.from({ length: 10 }, () => { const a = Math.random() * 7, v = 2 + Math.random() * 3; return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.7, kind: 'spark', c: '#cfe', r: 2 }; }));

// Average colour of a body box (between the given points), shrunk to avoid background.
function avgColor(x, y, w, h) { // average colour of a part of the camera picture, in video pixels
  sampler.drawImage(video, x, y, w, h, 0, 0, 16, 16);
  const d = sampler.getImageData(0, 0, 16, 16).data;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  const n = d.length / 4;
  return rgbToHsv(r / n, g / n, b / n);
}
const regionColor = (idx, shrinkX, shrinkY) => {
  if (!rawPose) return null;
  const p = idx.map(i => rawPose[i]), vw = video.videoWidth, vh = video.videoHeight;
  if (p.some(q => (q.visibility ?? 1) < 0.5)) return null;
  let x0 = Math.min(...p.map(q => q.x)), x1 = Math.max(...p.map(q => q.x)), y0 = Math.min(...p.map(q => q.y)), y1 = Math.max(...p.map(q => q.y));
  const mx = (x1 - x0) * shrinkX, my = (y1 - y0) * shrinkY;
  x0 += mx; x1 -= mx; y0 += my; y1 -= my;
  if (x1 <= x0 || y1 <= y0) return null;
  return avgColor(x0 * vw, y0 * vh, (x1 - x0) * vw, (y1 - y0) * vh);
};
// Colour signature of the person in view: shirt (shoulders to hips) and trousers (hips to knees).
function seenSig() {
  const torso = regionColor([11, 12, 23, 24], 0.25, 0.2);
  if (!torso) return null;
  const legs = regionColor([23, 24, 25, 26], 0.1, 0.15);
  return legs ? { torso, legs } : { torso };
}
const fresh = () => pose && performance.now() - poseAt <= RULES.freshMs;

// ---------- network ----------
const send = msg => conn?.open && conn.send(msg);
// 31^6 ≈ 887M codes; crypto random so codes cannot be predicted.
const code = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');
const ROOM_RE = /^[A-HJ-NP-Z2-9]{6}$/;
// Mobile networks (Jio/Airtel) often block direct phone-to-phone links, so a TURN relay is required.
// The relay login comes from netlify/functions/relay.mjs; without it only direct links work.
const PEER_OPTS = { config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] } };
async function loadRelay() {
  try {
    const r = await fetch('relay', { signal: AbortSignal.timeout(5000) });
    if (r.ok) PEER_OPTS.config.iceServers = (await r.json()).iceServers;
  } catch { /* direct links still work */ }
}
const CONNECT_MS = 20000;
let connectTimer;
function connectWatchdog() {
  clearTimeout(connectTimer);
  connectTimer = setTimeout(() => { if (!helloSeen) message('Could not connect to your friend. Try both phones on the same WiFi, or switch one to mobile data, then create a new match.'); }, CONNECT_MS);
}

function host() {
  isHost = true; practice = false;
  const room = code();
  peer = new Peer('glowtag-' + room, PEER_OPTS);
  peer.on('open', () => {
    $('roomCode').textContent = room;
    $('qr').classList.add('hidden');
    document.querySelectorAll('.hostonly').forEach(e => e.classList.remove('hidden'));
    document.querySelectorAll('.guestonly').forEach(e => e.classList.add('hidden'));
    document.querySelector(`input[name=matchTheme][value=${settings.theme}]`).checked = true;
    lobbyCards();
    $('lobbyStatus').textContent = 'Friend ... waiting';
    show('lobby');
  });
  // One friend per room, but a retry may replace a connection that never opened.
  peer.on('connection', c => {
    if (helloSeen) return c.close();
    conn?.close();
    $('lobbyStatus').textContent = 'Friend found, connecting...';
    connectWatchdog();
    setup(c);
  });
  let opened = false;
  peer.on('open', () => { opened = true; });
  peer.on('error', e => {
    if (e.type !== 'unavailable-id') return peerError(e);
    if (opened) return setTimeout(rejoinServer, 2000); // our own old session is still on the server: keep the shared code
    peer.destroy(); host(); // code clash with another room before anyone saw it: pick a new one
  });
  peer.on('disconnected', rejoinServer);
}

function join(room) {
  isHost = false; practice = false;
  peer = new Peer(PEER_OPTS);
  peer.on('open', () => {
    $('lobbyStatus').textContent = 'Connecting to room ' + room + '...';
    connectWatchdog();
    setup(peer.connect('glowtag-' + room, { serialization: 'json' }));
  });
  peer.on('error', e => e.type === 'peer-unavailable' ? message('Room not found. Check the code.') : peerError(e));
  peer.on('disconnected', rejoinServer);
  $('lobbyStatus').textContent = 'Joining ' + room + '...';
  $('roomCode').textContent = room;
  document.querySelectorAll('.hostonly').forEach(e => e.classList.add('hidden'));
  document.querySelectorAll('.guestonly').forEach(e => e.classList.remove('hidden'));
  lobbyCards();
  $('qr').classList.add('hidden');
  show('lobby');
}

// Switching to WhatsApp (or locking the screen) pauses the page and drops the link to the matchmaking
// server. That is not fatal: the room keeps its code and we rejoin when the page is visible again.
const SERVER_DROPS = ['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'];
function peerError(e) {
  if (SERVER_DROPS.includes(e.type)) return rejoinServer();
  message('Network error: ' + e.type);
}
function rejoinServer() {
  if (!peer || peer.destroyed || document.hidden) return; // the visibility handler retries on return
  if (screen === 'lobby' && !helloSeen) $('lobbyStatus').textContent = 'Reconnecting...';
  setTimeout(() => {
    if (peer && !peer.destroyed && peer.disconnected) peer.reconnect();
    if (screen === 'lobby' && !helloSeen) $('lobbyStatus').textContent = isHost ? 'Friend ... waiting' : 'Connecting...';
  }, 400);
}

function lobbyCards() { $('lbMe').textContent = (settings.name || 'You').toUpperCase(); $('lbFriend').textContent = 'WAITING...'; }
function setup(c) {
  conn = c; friendGone = false;
  conn.on('open', () => { if (conn === c) send({ t: 'hello', v: VERSION, name: settings.name, gun: gun.id }); });
  conn.on('data', raw => { if (conn === c) { const m = validMsg(raw); if (m) onMsg(m); } });
  conn.on('close', () => conn === c && friendLeft());
  conn.on('error', () => conn === c && friendLeft());
}

function friendLeft() {
  if (friendGone || !helloSeen) return; // before the handshake the watchdog reports the failure
  clearTimeout(connectTimer);
  friendGone = true;
  if (screen === 'result' || screen === 'rec') { $('btnAgain').classList.add('hidden'); $('resNote').textContent = friendName + ' left'; }
  else if (screen !== 'home' && screen !== 'msg' && screen !== 'profile') message(friendName + ' left');
}

let helloSeen = false;
function onMsg(m) {
  if (m.t !== 'hello' && !helloSeen) return; // nothing counts before the handshake
  switch (m.t) {
    case 'hello':
      if (helloSeen) return;
      if (m.v !== VERSION) return message('Versions differ. Both of you reload the link.');
      helloSeen = true; friendName = m.name; friendGun = gunById(m.gun); clearTimeout(connectTimer);
      $('frName').textContent = $('lbFriend').textContent = friendName.toUpperCase();
      if (screen === 'lobby') goLock();
      break;
    case 'locked': friendLocked = true; selfSig = m.sig; updateLock(); break;
    case 'start':
      if (isHost || fighting) return; // only the host starts rounds
      dare = m.dare; bo = m.bo; applyTheme(m.theme);
      startRound(m.next);
      break;
    // Accepted from the countdown on: the host starts a moment earlier, so its first shots can arrive before our FIGHT.
    case 'reload': if (screen === 'fight' && !ending) guard.reload(m.at, since()); break;
    case 'shot': if (screen === 'fight' && !ending && guard.shot(m.at, since()) && m.zone) takeHit(m.zone); break;
    case 'hp': if (!isHost && fighting) { friendHp = m.hp; hud(); } break; // host's real health, so both screens agree
    case 'over': if (!isHost && (fighting || ending)) finish(m.hostHp, m.guestHp); break;
    case 'dare': if (seriesOver && ['fight', 'result', 'rec'].includes(screen)) swapDare(m.dare); break; // the loser used their swap
    case 'again': friendWantsAgain = true; tryAgain(); break;
  }
}

// ---------- lock ----------
// Automatic: each phone locks once it has seen the friend steadily for LOCK_STEADY_MS.
// If it cannot see them by LOCK_GIVEUP_MS it plays without the colour check, so a match never gets stuck.
const LOCK_STEADY_MS = 800, LOCK_GIVEUP_MS = 10000;
let lockSeenSince = 0, lockDeadline = 0;
function goLock() {
  myLocked = false; friendLocked = practice; lockSig = null; selfSig = null;
  lockSeenSince = 0; lockDeadline = performance.now() + LOCK_GIVEUP_MS;
  $('lockMine').textContent = 'Looking for your friend... show the whole body';
  updateLock();
  show('lock');
}
// Called from the camera loop while the lock screen is open.
function autoLock(now) {
  if (myLocked) return;
  const seen = fresh() ? seenSig() : null;
  if (seen) {
    lockSeenSince ||= now;
    $('lockMine').textContent = 'Found! Hold steady...';
    if (now - lockSeenSince >= LOCK_STEADY_MS) return doLock(seen);
  } else { lockSeenSince = 0; $('lockMine').textContent = whyNot(now); }
  if (now >= lockDeadline) doLock(null);
}
function doLock(seen) {
  myLocked = true; lockSig = seen;
  $('lockMine').textContent = seen ? 'You: LOCKED ON' : 'You: ready (could not see clearly, target check off)';
  sound('confirm');
  send({ t: 'locked', sig: seen }); // tells the friend how they look, so their phone can ignore their own mirror image
  updateLock();
}
const QUALITY = { good: 'Target check: GOOD, you look different', ok: 'Target check: OK', weak: 'Target check: WEAK, you wear similar colours', unknown: '' };
function updateLock() {
  const q = lockQuality(lockSig, selfSig);
  $('lockStatus').textContent = practice ? 'Practice mode' : `${friendName}: ${friendLocked ? 'ready' : 'getting ready...'}` + (QUALITY[q] ? ' · ' + QUALITY[q] : '');
  if (myLocked && friendLocked && (isHost || practice)) setTimeout(() => { if (screen === 'lock') hostStart(false); }, 1200); // a moment to read the status
}
const pick = list => list[crypto.getRandomValues(new Uint8Array(1))[0] % list.length];
const pickDare = () => { const v = $('dareSel').value; return v === 'custom' ? cleanDare($('dareOwn').value) || pick(DARES.light) : DARES[v] ? pick(DARES[v]) : v; };
function hostStart(next) {
  if (!next) { dare = pickDare(); bo = practice ? 1 : +$('modeSel').value; }
  const theme = practice ? settings.theme : document.querySelector('input[name=matchTheme]:checked').value;
  applyTheme(theme);
  send({ t: 'start', dare, bo, next, theme });
  startRound(next);
}

// ---------- fight ----------
function startRound(next) {
  if (!next) { myWins = frWins = roundNo = seriesHeads = 0; }
  roundNo++; seriesOver = false;
  hp = friendHp = RULES.hp; ammo = gun.mag; reloading = false; lastShot = 0; guard = shotGuard(friendGun);
  shots = hits = heads = wrongs = 0; setStreak(0); wantAgain = friendWantsAgain = false; ending = false; fighting = false;
  clearInterval(timerId);
  hud(); show('fight');
  $('timer').textContent = '1:30';
  fightStart = performance.now() + RULES.countdownS * 1000; // planned FIGHT moment, set now so shot times are comparable on both phones
  let n = RULES.countdownS;
  const count = () => {
    if (screen !== 'fight') return;
    if (n > 0) { big(bo > 1 && n === RULES.countdownS ? `ROUND ${roundNo}` : String(n)); n--; sound('click'); setTimeout(count, 1000); return; }
    big('FIGHT!'); sound('wave');
    fighting = true; roundEnd = performance.now() + RULES.roundS * 1000;
    timerId = setInterval(tick, 200);
  };
  count();
}

function tick() {
  const left = Math.max(0, Math.ceil((roundEnd - performance.now()) / 1000));
  $('timer').textContent = `${left / 60 | 0}:${String(left % 60).padStart(2, '0')}`;
  if (left === 0 && (isHost || practice)) endSoon(0);
}

function hud() {
  if (solo) hp = solo.hp;
  $('myHp').textContent = hp; $('myBar').style.width = hp + '%';
  if (solo) { $('frName').textContent = 'WAVE ' + (solo.wave || 1); $('frHp').textContent = solo.score; }
  else { $('frHp').textContent = practice ? '-' : friendHp; $('frBar').style.width = (practice ? 100 : friendHp) + '%'; }
  $('ammo').firstElementChild.textContent = reloading ? '...' : `${ammo}/${gun.mag}`;
  $('ammo').classList.toggle('low', ammo <= 2 && !reloading);
}

function reload() {
  if (!fighting || reloading || ammo === gun.mag) return;
  reloading = true; hud(); play('reload') || sound('reload');
  send({ t: 'reload', at: since() });
  gunAnim('reload');
  setTimeout(() => { reloading = false; ammo = gun.mag; hud(); sound('click'); }, gun.reloadMs);
}

function shoot() {
  const now = performance.now();
  if (!fighting) return big(ending ? '' : 'WAIT...'); // taps never do nothing silently
  if (reloading) return big('RELOADING');
  if (now - lastShot < gun.fireGapMs) return;
  if (ammo === 0) return reload();
  lastShot = now; ammo--; shots++;
  if (solo) return soloShot();
  play('shot', 0.3) || sound('fire'); gunAnim('go'); muzzle(); // shortcut: 0.3 s slice of the burst file; swap for a single-shot file if it sounds off
  const cx = innerWidth / 2, cy = innerHeight / 2;
  let zone = fresh() ? hitZone(pose, { x: cx, y: cy }) : null;
  const check = zone ? targetCheck(seenSig(), lockSig, selfSig) : 'ok';
  if (check !== 'ok') { zone = null; wrongs++; big(check === 'self' ? "THAT'S YOU! (mirror)" : 'WRONG TARGET'); }
  setStreak(zone ? streak + 1 : 0);
  if (!zone) { if (check === 'ok') big(fresh() ? 'MISS' : 'LOST SIGHT'); parts.push(...Array.from({ length: 8 }, () => ({ x: cx, y: cy, vx: (Math.random() - .5) * 3, vy: (Math.random() - .5) * 3, life: .6, kind: 'powder', c: '#bbb', r: 3 }))); }
  send({ t: 'shot', zone, at: since() }); // misses too, so the friend's phone can count our magazine
  if (zone) {
    hits++; coins(zone);
    if (zone === 'head') { heads++; headshot(); } else { big('HIT! -' + gun.body); sound('hit'); }
    burst(cx, cy, zone === 'head'); pulse($('hitmark'));
    floats.push({ text: '-' + gun[zone], x: cx, y: cy - 40, c: zone === 'head' ? '#ffb020' : '#fff', at: now });
    if (!practice) {
      friendHp = Math.max(0, friendHp - gun[zone]); // we know our own damage; the friend cannot refuse it
      if (isHost && friendHp === 0) endSoon();
    }
  }
  if (ammo === 0) reload();
  hud();
}

// The target's phone owns its health; shots arrive already checked by validMsg and the shot guard.
function takeHit(zone) {
  if (hp <= 0) return;
  hp = Math.max(0, hp - friendGun[zone]);
  pulse($('flash')); pulse(document.body, 'shake'); vibrate(zone === 'head' ? 200 : 80); sound('hurt');
  if (zone === 'head') headshot();
  hud();
  if (isHost) { send({ t: 'hp', hp }); if (hp === 0) endSoon(); }
}

// Host decides. Short wait so near-simultaneous kills become a draw.
function endSoon(wait = 250) {
  if (ending) return;
  ending = true;
  setTimeout(() => {
    if (practice) return finish(hp, 0);
    send({ t: 'over', hostHp: hp, guestHp: friendHp });
    finish(hp, friendHp);
  }, wait);
}

function statTiles(acc, h, hd) { $('rsAcc').textContent = acc + '%'; $('rsHits').textContent = h; $('rsHeads').textContent = hd; }
// Hit streak: hits in a row, shown from 2 up; a miss resets it. Solo shows the points multiplier it earns.
let streak = 0;
function setStreak(n) { streak = n; $('streak').classList.toggle('hidden', n < 2); $('streak').firstElementChild.textContent = solo ? 'STREAK ' + n : 'STREAK'; $('streakN').textContent = 'x' + (solo ? bonus(n) : n); if (n >= 2) pulse($('streak')); }
function finish(hostHp, guestHp) {
  fighting = false; ending = false; clearInterval(timerId);
  const me = isHost || practice ? hostHp : guestHp, them = isHost ? guestHp : hostHp;
  const r = practice ? 'practice' : outcome(me, them);
  if (r === 'win') myWins++; if (r === 'lose') frWins++;
  seriesHeads += heads;
  seriesOver = practice || bo === 1 || myWins === 2 || frWins === 2;
  const final = practice ? 'practice' : bo === 1 ? r : outcome(myWins, frWins);
  const label = { win: 'VICTORY', lose: 'TAGGED OUT', draw: 'DRAW', practice: 'TIME UP' };
  $('resTitle').className = 'banner2 ' + (seriesOver ? final : r);
  $('resTitle').textContent = seriesOver ? label[final] : `ROUND ${roundNo}: ${label[r]}`;
  $('resScore').textContent = bo > 1 ? `You ${myWins} - ${frWins} ${friendName}` : '';
  const acc = shots ? Math.round(hits / shots * 100) : 0;
  statTiles(acc, hits, heads);
  $('resNote').textContent = [wrongs && `Wrong target ${wrongs}`, friendGone && friendName + ' left'].filter(Boolean).join(' · ');
  $('resDareBox').classList.toggle('hidden', !seriesOver);
  $('resDare').textContent = dare;
  $('btnSwap').classList.toggle('hidden', !(practice || final === 'lose' || (final === 'draw' && isHost))); // one phone only, so both show the same dare
  $('btnAgain').classList.toggle('hidden', friendGone);
  $('btnAgain').disabled = false; $('btnAgain').textContent = seriesOver ? 'REMATCH' : 'NEXT ROUND';
  if (seriesOver && !practice) {
    recordMatch(profile, { friend: friendName, result: final, dare, headshots: seriesHeads });
    save('profile', profile);
  }
  knockout(label[r], r, () => screen === 'fight' && show('result'));
}
// Opt-out: one swap a match for whoever has to do the dare, always to a light one.
function swapDare(d) {
  dare = $('resDare').textContent = $('recDare').textContent = d;
  if (!practice) { profile.history[0].dare = d; save('profile', profile); }
}
$('btnSwap').onclick = () => {
  $('btnSwap').classList.add('hidden'); sound('click');
  swapDare(pick(DARES.light.filter(d => d !== dare))); send({ t: 'dare', dare });
};
// Knockout: freeze ~400 ms, darken, stamp, then move on. No replay: camera frames are not buffered.
let koRid = 0;
function knockout(text, kind, then) {
  const rid = ++koRid;
  vibrate(kind === 'lose' ? [80, 40, 220] : 60);
  setTimeout(() => {
    if (rid !== koRid) return;
    $('koText').textContent = $('koText').dataset.text = text;
    $('ko').className = kind; sound(kind === 'lose' ? 'ko' : kind === 'win' ? 'win' : 'confirm');
  }, 400);
  setTimeout(() => { if (rid !== koRid) return; $('ko').className = 'hidden'; then(); }, 2300);
}
function clearKo() { koRid++; $('ko').className = 'hidden'; }

// Rematch keeps the lock and goes straight to the countdown.
function tryAgain() {
  if (practice) { dare = pickDare(); return startRound(false); }
  if (isHost && wantAgain && friendWantsAgain) hostStart(!seriesOver);
}
$('btnAgain').onclick = () => {
  if (solo) return startSolo();
  wantAgain = true; send({ t: 'again' });
  $('btnAgain').disabled = true; $('btnAgain').textContent = 'Waiting for ' + friendName + '...';
  tryAgain();
};

// ---------- solo ----------
// No friend, no pose model: targets on a canvas around the player, found by turning the phone (or dragging).
const SMOOTH = 14; // view smoothing per second: higher = snappier, lower = steadier
let solo = null, soloRid = 0, soloLast = 0, freezeUntil = 0, gyro = null, gyroBase = null, drag = null, soloTip = false;
const look = { yaw: 0, pitch: 0 }; // drag offset; the whole view when there is no gyro
const view = { yaw: 0, pitch: 0 };
addEventListener('deviceorientation', e => {
  if (e.alpha == null || e.beta == null) return; // desktops fire empty events
  gyro = viewFromOrientation(e.alpha, e.beta, e.gamma ?? 0);
});
// iPhone asks for motion access, and only straight from a tap. Denied = drag-to-look.
const askMotion = () => typeof DeviceOrientationEvent?.requestPermission === 'function' ? DeviceOrientationEvent.requestPermission().catch(() => 'denied') : Promise.resolve();

async function startSolo() {
  const motion = askMotion(); // first thing in the tap handler
  const rid = ++soloRid;
  solo = newRun(); isHost = false; practice = false;
  Object.assign(look, { yaw: 0, pitch: 0 }); Object.assign(view, { yaw: 0, pitch: gyro?.pitch ?? 0 }); gyroBase = null; floats = []; parts = []; freezeUntil = 0; soloLast = performance.now();
  drag = null; ammo = gun.mag; reloading = false; lastShot = 0; shots = hits = heads = wrongs = 0; setStreak(0); ending = false; fighting = false;
  $('pause').classList.add('hidden'); $('fight').classList.add('solo'); hud(); show('fight');
  await motion; await startCamera(false); // camera is only the backdrop: solo still plays if it is blocked
  if (rid !== soloRid || screen !== 'fight') return;
  soloTip = !load('soloTut', false); // first run: tips under the crosshair until wave 1 is cleared
  nextWave(rid);
}
function nextWave(rid) {
  if (rid !== soloRid || screen !== 'fight') return;
  if (solo.wave === 1) { soloTip = false; save('soloTut', true); }
  solo.wave++; solo.targets = []; solo.spawning = true; fighting = true; hud();
  big('WAVE ' + solo.wave); sound('wave');
  setTimeout(() => { if (rid === soloRid && solo.hp > 0) { solo.targets = makeWave(solo.wave, Math.random, view.yaw, view.pitch); solo.spawning = false; } }, SOLO.waveBannerMs);
}
function soloFrame(now) {
  const dt = Math.min(0.1, (now - soloLast) / 1000); soloLast = now;
  let yaw = look.yaw, pitch = look.pitch;
  if (gyro) { gyroBase ??= gyro.yaw; yaw += gyro.yaw - gyroBase; pitch += gyro.pitch; }
  // Smooth the view: sensors are noisy and a shaky view makes moving targets impossible to hit.
  const k = 1 - Math.exp(-dt * SMOOTH);
  view.yaw = wrap(view.yaw + wrap(yaw - view.yaw) * k); view.pitch += (Math.max(-80, Math.min(80, pitch)) - view.pitch) * k;
  const aimed = aimAt(solo, view, innerWidth);
  crosshair(aimed?.t.kind === 'target' && aimed.zone);
  $('hint').textContent = !soloTip ? '' : aimed ? 'Tap anywhere to FIRE' : 'Turn or drag: put the + on a monster';
  if (!fighting || now < freezeUntil || solo.spawning) return;
  const tags = step(solo, dt, Math.random, aimed?.t);
  if (tags) {
    hud(); pulse($('flash')); pulse(document.body, 'shake'); vibrate(120); sound('hurt');
    floats.push({ text: '-' + tags * SOLO.tagDmg, x: innerWidth / 2, y: innerHeight / 2 + 70, c: '#ff2e88', at: now });
    if (solo.hp === 0) return soloOver();
  }
  if (waveCleared(solo)) nextWave(soloRid);
}
function pauseSolo() {
  if (!solo || !fighting || screen !== 'fight') return;
  fighting = false; $('pause').classList.remove('hidden'); sound('click');
}
$('btnPause').onclick = pauseSolo;
$('btnResume').onclick = () => { $('pause').classList.add('hidden'); fighting = true; soloLast = performance.now(); };
$('btnRestart').onclick = () => startSolo();
$('btnPauseHome').onclick = () => goHome();
function soloShot() {
  const a = aimAt(solo, view, innerWidth), p = a && project(a.t, view, innerWidth); // aim assist may hit a target just off-centre
  const cx = p ? p.x : innerWidth / 2, cy = p ? innerHeight / 2 + p.y : innerHeight / 2, now = performance.now();
  play('shot', 0.3) || sound('fire'); gunAnim('go'); muzzle(); vibrate(15);
  const r = fire(solo, view, innerWidth, gun.body / GUNS[0].body * bonus(streak));
  if (r?.kind !== 'pickup') setStreak(r?.kind === 'target' ? streak + 1 : 0);
  if (r?.kind === 'pickup') { sound('pickup'); big(`+${SOLO.pickupHp} HEALTH`); }
  else if (r?.kind === 'decoy') { sound('hurt'); big('DECOY!'); missSparks(cx, cy); }
  else if (r) {
    hits++; burst(cx, cy, r.zone === 'head'); pulse($('hitmark')); coins(r.zone);
    floats.push({ text: '+' + r.pts, x: cx, y: cy - 40, c: r.zone === 'head' ? '#ffb020' : '#fff', at: now });
    if (r.zone === 'head') { heads++; headshot(); freezeUntil = now + 60; } else sound('hit'); // hit-stop
  } else { big('MISS'); missSparks(cx, cy); }
  if (ammo === 0) reload();
  hud();
}
function soloOver() {
  fighting = false; freezeUntil = Infinity; const rid = soloRid;
  knockout('TAGGED OUT', 'lose', () => rid === soloRid && screen === 'fight' && soloResult());
}
function soloResult() {
  const rec = load('solo', {}), best = solo.wave > (rec.bestWave ?? 0) || solo.score > (rec.bestScore ?? 0);
  rec.bestWave = Math.max(rec.bestWave ?? 0, solo.wave); rec.bestScore = Math.max(rec.bestScore ?? 0, solo.score);
  save('solo', rec); bumpDay(profile); save('profile', profile);
  $('resTitle').textContent = 'TAGGED OUT';
  $('resScore').textContent = `Wave ${solo.wave} · Score ${solo.score}`;
  statTiles(solo.shots ? Math.round(solo.hits / solo.shots * 100) : 0, solo.hits, solo.heads);
  $('resNote').textContent = (best ? 'NEW BEST! ' : '') + `Best wave ${rec.bestWave} · Best score ${rec.bestScore}`;
  $('resDareBox').classList.add('hidden');
  $('btnAgain').classList.remove('hidden'); $('btnAgain').disabled = false; $('btnAgain').textContent = 'PLAY AGAIN';
  $('resTitle').className = 'banner2 lose'; show('result');
}
// Dragons: 512px square, face in the middle. Purple wings drift, fire wings come in to tag you.
const dragon = n => Object.assign(new Image(), { src: `art/enemies/dragon-${n}.webp` });
const DRAGONS = { drift: [3, 6, 7].map(dragon), attack: [4, 5, 8, 9, 10, 12, 14, 15].map(dragon) };
const PAL = { holi: ['#ff4fa3', '#ffb51f', '#3ddc6e', '#3b8cff'], scifi: ['#22e6ff', '#ff2e88', '#b78cff'] };
function drawSolo(now) {
  const W = innerWidth, H = innerHeight, holi = settings.theme === 'holi', pal = PAL[holi ? 'holi' : 'scifi'];
  const hudBottom = Math.max($('hudTop').getBoundingClientRect().bottom, $('streak').getBoundingClientRect().bottom); let behind = false;
  for (const t of solo.targets) {
    const p = project(t, view, W); p.y += H / 2;
    t.c ??= t.kind === 'pickup' ? '#3dff8f' : pal[Math.random() * pal.length | 0];
    const close = t.dist === 0, coming = t.approachIn <= 0;
    if (p.x < -p.r || p.x > W + p.r || p.y < -p.r || p.y > H + p.r) { if (t.kind !== 'decoy') edgeArrow(p, W, H, close ? '#ff2e88' : t.c, close); continue; }
    behind ||= p.y - p.r * 1.3 < hudBottom;
    const bob = Math.sin(now / 600 + t.yaw) * p.r * 0.03, y = p.y + bob; // gentle: a big bob reads as jitter
    ctx.lineWidth = Math.max(2, p.r * 0.1);
    if (t.kind === 'pickup') {
      ctx.fillStyle = t.c; const a = p.r * 0.9, b = p.r * 0.32;
      ctx.fillRect(p.x - a, y - b, a * 2, b * 2); ctx.fillRect(p.x - b, y - a, b * 2, a * 2);
    } else if (holi) { // balloon of colour powder
      ctx.fillStyle = t.c; ctx.beginPath(); ctx.ellipse(p.x, y, p.r * 0.85, p.r, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(p.x, y + p.r); ctx.quadraticCurveTo(p.x + p.r * 0.2, y + p.r * 1.4, p.x, y + p.r * 1.8); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.beginPath(); ctx.arc(p.x, y, p.r * SOLO.core, 0, 7); ctx.fill();
    } else {
      const kinds = DRAGONS[t.approachIn === Infinity ? 'drift' : 'attack'], img = t.img ??= kinds[Math.random() * kinds.length | 0];
      if (img.complete && img.naturalWidth) {
        const h = p.r * 3.6, w = h * (0.95 + 0.05 * Math.sin(now / 130 + t.yaw)); // the wings beat: the picture narrows and widens
        ctx.drawImage(img, p.x - w / 2, y - h / 2, w, h);
      }
      ctx.strokeStyle = t.c; ctx.lineWidth = 2; ctx.globalAlpha = 0.6; // faint headshot ring
      ctx.beginPath(); ctx.arc(p.x, y, p.r * SOLO.core, 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
    }
    if (t.kind === 'decoy') { // big X: do not shoot
      const a = p.r * 0.7;
      ctx.beginPath(); ctx.moveTo(p.x - a, y - a); ctx.lineTo(p.x + a, y + a); ctx.moveTo(p.x + a, y - a); ctx.lineTo(p.x - a, y + a);
      ctx.lineCap = 'round'; ctx.strokeStyle = '#000'; ctx.lineWidth = 14; ctx.stroke(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 7; ctx.stroke();
    }
    if (coming && t.kind === 'target') { // warning ring: amber while coming in, magenta countdown when about to tag
      ctx.strokeStyle = close ? '#ff2e88' : '#ffb020'; ctx.lineWidth = close ? 5 : 3;
      ctx.beginPath(); ctx.arc(p.x, y, p.r * 1.3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (close ? 1 - t.closeMs / SOLO.tagMs : 1)); ctx.stroke();
    }
  }
  $('fight').classList.toggle('seethru', behind); // score panels drop their backing while a monster is behind them
}
function edgeArrow(p, W, H, c, urgent) {
  const dx = p.x - W / 2, dy = p.y - H / 2, s = Math.min((W / 2 - 26) / Math.abs(dx || 1), (H / 2 - 90) / Math.abs(dy || 1));
  ctx.save(); ctx.translate(W / 2 + dx * s, H / 2 + dy * s); ctx.rotate(Math.atan2(dy, dx));
  ctx.fillStyle = c; ctx.beginPath(); const k = urgent ? 1.5 : 1; ctx.moveTo(14 * k, 0); ctx.lineTo(-8 * k, -11 * k); ctx.lineTo(-8 * k, 11 * k); ctx.fill(); ctx.restore();
}

// ---------- dare recording ----------
let recorder, recChunks, recAudio, recUrl, recFile, recTimer;
async function startRec() {
  if (typeof MediaRecorder === 'undefined') return big('NO RECORDER HERE');
  $('recDare').textContent = dare;
  $('recDone').classList.add('hidden'); $('btnStop').classList.remove('hidden');
  show('rec');
  try { recAudio = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { recAudio = null; } // video-only if mic refused
  const stream = new MediaStream([...camStream.getVideoTracks(), ...(recAudio?.getAudioTracks() ?? [])]);
  const type = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) ?? '';
  recorder = new MediaRecorder(stream, type ? { mimeType: type } : {});
  recChunks = [];
  recorder.ondataavailable = e => e.data.size && recChunks.push(e.data);
  recorder.onstop = () => {
    recAudio?.getTracks().forEach(t => t.stop());
    const mime = recorder.mimeType || 'video/webm', ext = mime.includes('mp4') ? 'mp4' : 'webm';
    const blob = new Blob(recChunks, { type: mime });
    if (recUrl) URL.revokeObjectURL(recUrl);
    recUrl = URL.createObjectURL(blob);
    recFile = new File([blob], `glowtag-dare.${ext}`, { type: mime });
    $('btnSave').href = recUrl; $('btnSave').download = recFile.name;
    $('btnShare').classList.toggle('hidden', !navigator.canShare?.({ files: [recFile] }));
    $('btnStop').classList.add('hidden'); $('recDone').classList.remove('hidden');
    profile.dares = (profile.dares ?? 0) + 1; save('profile', profile);
  };
  recorder.start(1000);
  const t0 = Date.now();
  recTimer = setInterval(() => { const s = (Date.now() - t0) / 1000 | 0; $('recTime').textContent = `${String(s / 60 | 0).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }, 500);
}
$('btnFilm').onclick = startRec;
$('btnStop').onclick = () => { clearInterval(recTimer); recorder.stop(); };
$('btnShare').onclick = () => navigator.share({ files: [recFile], title: 'GlowTag dare' }).catch(() => {});
$('btnRecAgain').onclick = startRec;
$('btnRecBack').onclick = () => show('result');

// ---------- profile ----------
function showProfile() {
  $('pfName').textContent = settings.name || 'You';
  const sr = load('solo', {});
  for (const [id, v] of [['pfWins', profile.wins], ['pfLosses', profile.losses], ['pfDays', profile.dayStreak], ['pfWinStreak', profile.winStreak], ['pfBestWave', sr.bestWave], ['pfBestScore', sr.bestScore]]) $(id).textContent = v ?? 0;
  const t = titles(profile);
  $('pfTitles').textContent = t.length ? 'Titles: ' + t.join(', ') : 'Titles: none yet (Sharpshooter: 10 headshots · Dare Master: film 20 dares)';
  const ul = $('pfHistory'); ul.replaceChildren();
  for (const h of profile.history ?? []) {
    const li = document.createElement('li');
    li.textContent = `${h.friend} · ${h.result.toUpperCase()} · ${h.dare}`; // textContent: names from other phones are never parsed as HTML
    ul.append(li);
  }
  if (!ul.children.length) ul.append(Object.assign(document.createElement('li'), { textContent: 'No matches yet' }));
  show('profile');
}

// ---------- home / wiring ----------
function goHome() {
  fighting = false; ending = false; clearInterval(timerId); clearTimeout(connectTimer);
  clearKo(); applyTheme(); $('pause').classList.add('hidden'); solo = null; soloRid++; $('fight').classList.remove('solo');
  conn?.close(); peer?.destroy(); conn = peer = null; practice = false; helloSeen = false; friendName = 'Friend';
  history.replaceState(null, '', location.pathname);
  if (recorder?.state === 'recording') recorder.stop();
  stopCamera();
  show('home');
}
// The safety note sits above the play buttons until the first game starts: playing is agreeing, so there is no extra screen.
function safeFirst(action) {
  settings.name = cleanName($('name').value); $('name').value = settings.name;
  settings.safe = true; saveSettings(); $('safenote').classList.add('hidden');
  action();
}
let safetyBack = 'home';
$('btnRules').onclick = $('btnNoteRules').onclick = () => { safetyBack = screen; show('safety'); };
$('btnSafeBack').onclick = () => show(safetyBack);
document.querySelectorAll('[data-back]').forEach(b => { b.onclick = () => show('home'); });
$('btnDuel').onclick = () => show('duel');
$('btnSolo').onclick = () => safeFirst(startSolo);
$('btnSettings').onclick = () => show('settings');
function homeStats() {
  const best = load('solo', {}).bestWave ?? 0;
  $('homeStreak').textContent = profile.dayStreak ?? 0; $('homeWins').textContent = profile.wins ?? 0;
  $('homeCoins').textContent = profile.coins ?? 0;
  showGun();
  $('homeBest').textContent = best;
}
// Gun picker: the arrows browse; a gun you own is in use as soon as you see it, a locked one can be bought.
let shown = 0;
function showGun() {
  const g = GUNS[shown], mine = owns(profile, g), short = g.price - (profile.coins ?? 0);
  $('homeGun').src = `art/gun-${g.id}.webp`;
  $('weapon').classList.toggle('locked', !mine); $('weapon').style.setProperty('--beam', g.c);
  $('gunName').textContent = g.name; $('gunPrice').textContent = mine ? 'OWNED' : `🔒 ${g.price} COINS`;
  $('gunPower').textContent = g.body; $('gunMag').textContent = g.mag; $('gunRate').textContent = (1000 / g.fireGapMs).toFixed(1); $('gunReload').textContent = g.reloadMs / 1000 + ' s';
  $('btnGun').classList.toggle('hidden', mine); $('btnGun').disabled = short > 0;
  $('btnGun').textContent = short > 0 ? `${short} MORE COINS TO UNLOCK` : 'UNLOCK ' + g.name;
}
function useGun() { gun = gunOf(profile); save('profile', profile); applyTheme(); homeStats(); }
function browse(d) {
  shown = (shown + d + GUNS.length) % GUNS.length; sound('click');
  if (owns(profile, GUNS[shown])) { profile.gun = GUNS[shown].id; useGun(); } else showGun();
}
$('gunPrev').onclick = () => browse(-1); $('gunNext').onclick = () => browse(1);
$('btnGun').onclick = () => { buyGun(profile, GUNS[shown]); useGun(); sound('confirm'); };
$('btnCreate').onclick = () => safeFirst(async () => { if (await startCamera()) { await loadRelay(); host(); } });
$('btnJoin').onclick = () => {
  const room = $('joinCode').value.trim().toUpperCase();
  if (!ROOM_RE.test(room)) return big('ENTER THE 6-LETTER CODE');
  safeFirst(async () => { if (await startCamera()) { await loadRelay(); join(room); } });
};
$('btnPractice').onclick = () => safeFirst(async () => { if (await startCamera()) { practice = true; isHost = false; friendName = 'Practice'; goLock(); } });
$('btnProfile').onclick = showProfile;
$('btnLeave').onclick = $('btnHome').onclick = $('btnMsgHome').onclick = goHome;
$('btnPfBack').onclick = () => show('home');
$('tabProfile').onclick = showProfile;
$('tabSettings').onclick = () => show('settings');
const link = () => `${location.origin}${location.pathname}?room=${$('roomCode').textContent}`;
// In-app browsers often lack the clipboard API: fall back to copying from a text box.
const copy = text => (navigator.clipboard?.writeText(text) ?? Promise.reject()).catch(() => {
  const box = Object.assign(document.createElement('textarea'), { value: text, readOnly: true });
  box.style.webkitUserSelect = 'text'; document.body.append(box); box.select();
  const ok = document.execCommand('copy'); box.remove();
  if (!ok) throw new Error('copy');
}).then(() => big('COPIED'), () => big('COPY FAILED'));
$('btnCopy').onclick = () => copy(link());
$('btnCopyHere').onclick = () => copy(location.href);
$('btnWa').onclick = () => navigator.share
  ? navigator.share({ text: 'Laser tag me on GlowTag!', url: link() }).catch(() => {})
  : open('https://wa.me/?text=' + encodeURIComponent('Laser tag me on GlowTag: ' + link()), '_blank', 'noopener');
$('btnQr').onclick = () => {
  const q = qrcode(0, 'M'); q.addData(link()); q.make();
  $('qr').src = q.createDataURL(6, 2); $('qr').classList.toggle('hidden');
};
// Tap anywhere on the fight screen except its buttons to shoot.
// Solo: dragging looks around. Without motion aiming a shot waits for the finger to lift, so a drag does not fire.
$('fight').addEventListener('pointerdown', e => {
  if (e.target.closest('#btnPause')) return;
  e.preventDefault();
  if (e.target.closest('#ammo')) return reload();
  if (solo && !drag) {
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: 0 };
    if (!gyro) return;
  }
  shoot(); // a second finger fires while the first one drags
});
$('fight').addEventListener('pointermove', e => {
  if (drag?.id !== e.pointerId) return;
  const k = SOLO.fov / innerWidth; // one screen width = one field of view
  look.yaw -= (e.clientX - drag.x) * k; look.pitch = Math.max(-60, Math.min(60, look.pitch + (e.clientY - drag.y) * k));
  drag.moved += Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
  drag.x = e.clientX; drag.y = e.clientY;
});
addEventListener('pointerup', e => {
  if (drag?.id !== e.pointerId) return;
  const tap = !gyro && drag.moved < 10; drag = null;
  if (tap && solo && screen === 'fight') shoot();
});
addEventListener('pointercancel', e => { if (drag?.id === e.pointerId) drag = null; });
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { if (solo) pauseSolo(); else if (fighting && !practice) big('KEEP THE SCREEN ON'); return; }
  rejoinServer();
  // iPhone can stop the camera while the page is in the background: restart it on return.
  if (camStream && camStream.getVideoTracks().some(t => t.readyState === 'ended')) { stopCamera(); await startCamera(); }
  else if (camStream && video.paused) video.play().catch(() => {});
});

// Settings
function applyTheme(theme = settings.theme) {
  const holi = theme === 'holi';
  document.body.classList.toggle('theme-holi', holi); document.body.classList.toggle('theme-scifi', !holi);
  document.body.classList.toggle('noflash', settings.noflash);
  $('gunImg').src = `art/gun-${gun.id}.webp`; $('gun').style.setProperty('--reload', gun.reloadMs + 'ms');
}
document.querySelectorAll('input[name=theme]').forEach(r => {
  r.checked = r.value === settings.theme;
  r.onchange = () => { settings.theme = r.value; applyTheme(); saveSettings(); };
});
$('optSound').checked = settings.sound; $('optSound').onchange = e => { settings.sound = e.target.checked; saveSettings(); };
$('optVibe').checked = settings.vibe; $('optVibe').onchange = e => { settings.vibe = e.target.checked; saveSettings(); };
$('name').value = settings.name;
$('optVol').value = settings.vol; $('optVol').oninput = e => { settings.vol = +e.target.value; saveSettings(); }; $('optVol').onchange = () => sound('click');
$('optNoFlash').checked = settings.noflash; $('optNoFlash').onchange = e => { settings.noflash = e.target.checked; applyTheme(); saveSettings(); };
$('optLang').value = settings.lang; $('optLang').onchange = e => { settings.lang = e.target.value; saveSettings(); }; // strings arrive in phase 4
applyTheme();

$('ver').textContent = VERSION;
for (const [tier, list] of Object.entries(DARES)) {
  const g = Object.assign(document.createElement('optgroup'), { label: tier.toUpperCase() });
  g.append(...list.map(d => new Option(d))); $('dareSel').append(g);
}
$('dareSel').onchange = e => $('dareOwn').classList.toggle('hidden', e.target.value !== 'custom');
if (/Instagram|FBAN|FBAV|Snapchat|Line\/|LinkedInApp|WhatsApp|; wv\)/i.test(navigator.userAgent)) {
  $('inapp').classList.remove('hidden');
  if (/Android/i.test(navigator.userAgent)) { // iPhone has no such link: COPY LINK is the way out there
    $('btnChrome').href = `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=https;package=com.android.chrome;end`;
    $('btnChrome').classList.remove('hidden');
  }
}
$('safenote').classList.toggle('hidden', settings.safe);
const roomParam = (new URLSearchParams(location.search).get('room') ?? '').toUpperCase();
if (ROOM_RE.test(roomParam)) $('joinCode').value = roomParam; // camera needs a tap, so the player still taps JOIN
requestAnimationFrame(loop);
// Test hook (?test): game state, a fake pose (the fake camera has no person), and a local PeerJS server (?test&peer=PORT).
const QS = new URLSearchParams(location.search);
if (QS.has('test')) {
  window.gt = { get solo() { return solo; }, get fighting() { return fighting; }, get hp() { return hp; }, look, view, SOLO, pose: null, get tracer() { return tracer; } };
  if (QS.get('peer')) Object.assign(PEER_OPTS, { host: 'localhost', port: +QS.get('peer'), path: '/', secure: false, config: { iceServers: [] } });
}
show(ROOM_RE.test(roomParam) ? 'duel' : 'home');

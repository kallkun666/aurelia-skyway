// Aurelia Skyway — Ring Runner of the Ember Coast.
// An original arcade flight game: take off from the coastal strip, thread
// twelve glowing rings over beach, river, town and mountain spine, then
// bring her home and grease the landing. Keyboard + mouse, offline, canvas.

import { WORLD, RINGS, BUILDINGS, CLOUDS, terrainHeight, groundColor, treesNear, noise2 } from './world.js';
import { initAudio, setEngine, sfx, toggleMute, isMuted } from './audio.js';

const W = 1280, H = 800;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

function fitCanvas() {
  const s = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.style.width = Math.floor(W * s) + 'px';
  canvas.style.height = Math.floor(H * s) + 'px';
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function angLerp(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

// ---------------------------------------------------------------- state
const DIFFS = [
  { name: 'CALM', wind: 0.0, desc: 'Glassy evening air' },
  { name: 'BREEZE', wind: 0.45, desc: 'A friendly crosswind' },
  { name: 'GALE', wind: 1.0, desc: 'Gusts off the spine' },
];

const S = {
  screen: 'title',           // title | fly | pause | end
  diff: 1,
  time: 0,                   // global anim clock
  raceTime: 0,               // since wheels-up
  started: false,            // wheels have left the ground
  finished: false,
  result: null,
  score: 0, combo: 0, bestCombo: 0,
  ringIndex: 0, ringsHit: 0, ringsMissed: 0, ringMin: 1e9,
  ringState: RINGS.map(() => 'pending'), // pending | hit | missed
  message: '', messageT: 0, subMessage: '',
  camera: 'chase',           // chase | cockpit
  shake: 0,
  trail: [],
  particles: [],
  shot: null,
};

const plane = {
  x: 0, y: 16, z: 380,      // on the runway, facing north
  heading: 0, pitch: 0, roll: 0,
  speed: 0, throttle: 0, vy: 0,
  gear: true, flaps: 0,      // flaps 0 | 1 | 2
  onGround: true, stalled: false, crashed: false, airTime: 0,
  pitchIn: 0, rollIn: 0,
};

const cam = { x: 0, y: 30, z: 430, yaw: 0, pitch: 0, roll: 0 };

function resetFlight() {
  plane.x = 0; plane.y = terrainHeight(0, 380) + 2.2; plane.z = 380;
  plane.heading = 0; plane.pitch = 0; plane.roll = 0;
  plane.speed = 0; plane.throttle = 0; plane.vy = 0;
  plane.gear = true; plane.flaps = 0;
  plane.onGround = true; plane.stalled = false; plane.crashed = false; plane.airTime = 0;
  S.raceTime = 0; S.started = false; S.finished = false; S.result = null;
  S.score = 0; S.combo = 0; S.bestCombo = 0;
  S.ringIndex = 0; S.ringsHit = 0; S.ringsMissed = 0; S.ringMin = 1e9;
  S.ringState = RINGS.map(() => 'pending');
  S.trail = []; S.particles = []; S.shake = 0;
  cam.x = plane.x; cam.y = plane.y + 14; cam.z = plane.z + 52;
  cam.yaw = 0; cam.pitch = 0; cam.roll = 0;
  say('Runway 36 — clear for takeoff', 'Throttle up with W or Shift, rotate at 120 km/h');
}

function say(msg, sub = '') { S.message = msg; S.subMessage = sub; S.messageT = 3.6; }

// ---------------------------------------------------------------- input
const keys = new Set();
const mouse = { x: W / 2, y: H / 2, down: false, seen: false };
let clickRegions = [];

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (e.repeat) return;
  keys.add(k);
  initAudio();
  if (S.screen === 'title') {
    if (k === '1') S.diff = 0; if (k === '2') S.diff = 1; if (k === '3') S.diff = 2;
    if (k === 'enter' || k === ' ') startFlight();
  } else if (S.screen === 'fly') {
    if (k === 'g') { plane.gear = !plane.gear; sfx.gear(); say(plane.gear ? 'Gear down' : 'Gear up'); }
    if (k === 'f') { plane.flaps = (plane.flaps + 1) % 3; sfx.click(); say('Flaps ' + ['up', 'takeoff', 'landing'][plane.flaps]); }
    if (k === 'c') { S.camera = S.camera === 'chase' ? 'cockpit' : 'chase'; sfx.click(); }
    if (k === 'm') say(toggleMute() ? 'Sound off' : 'Sound on');
    if (k === 'p' || k === 'escape') S.screen = 'pause';
    if (k === 'r') { resetFlight(); }
  } else if (S.screen === 'pause') {
    if (k === 'p' || k === 'escape' || k === 'enter') S.screen = 'fly';
    if (k === 'r') { resetFlight(); S.screen = 'fly'; }
    if (k === 'q') S.screen = 'title';
  } else if (S.screen === 'end') {
    if (k === 'enter' || k === 'r') startFlight();
    if (k === 'q' || k === 'escape') S.screen = 'title';
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
canvas.addEventListener('mousemove', (e) => { const p = canvasPos(e); mouse.x = p.x; mouse.y = p.y; mouse.seen = true; });
canvas.addEventListener('mousedown', (e) => {
  initAudio();
  const p = canvasPos(e); mouse.down = true;
  for (const r of clickRegions) {
    if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) { r.fn(); return; }
  }
});
window.addEventListener('mouseup', () => { mouse.down = false; });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (S.screen === 'fly') plane.throttle = clamp(plane.throttle - Math.sign(e.deltaY) * 0.06, 0, 1);
}, { passive: false });

function startFlight() {
  initAudio(); sfx.click();
  resetFlight();
  S.screen = 'fly';
}

// ---------------------------------------------------------------- physics
function stepFlight(dt) {
  const windAmp = DIFFS[S.diff].wind;
  const gust = windAmp * (noise2(S.time * 0.35, 4.4) - 0.5) * 2;

  // Controls: keyboard, plus mouse-drag steering around screen centre.
  let pitchIn = 0, rollIn = 0;
  if (keys.has('arrowup')) pitchIn -= 1;         // push: nose down
  if (keys.has('arrowdown')) pitchIn += 1;       // pull: nose up
  if (keys.has('arrowleft') || keys.has('a')) rollIn -= 1;
  if (keys.has('arrowright') || keys.has('d')) rollIn += 1;
  if (mouse.down && S.screen === 'fly') {
    rollIn += clamp((mouse.x - W / 2) / 260, -1, 1);
    pitchIn += clamp((mouse.y - H / 2) / 220, -1, 1);
  }
  plane.pitchIn = lerp(plane.pitchIn, clamp(pitchIn, -1, 1), 1 - Math.exp(-dt * 7));
  plane.rollIn = lerp(plane.rollIn, clamp(rollIn, -1, 1), 1 - Math.exp(-dt * 7));

  if (keys.has('w') || keys.has('shift')) plane.throttle = clamp(plane.throttle + dt * 0.55, 0, 1);
  if (keys.has('s') || keys.has('control')) plane.throttle = clamp(plane.throttle - dt * 0.55, 0, 1);
  if (keys.has('q')) plane.heading -= dt * 0.22;
  if (keys.has('e')) plane.heading += dt * 0.22;

  const stallSpeed = 27 - plane.flaps * 3.5;
  const groundH = terrainHeight(plane.x, plane.z);

  if (plane.onGround) {
    const accel = plane.throttle * 13 - plane.speed * 0.045 - (keys.has('b') ? 9 : 0);
    plane.speed = Math.max(0, plane.speed + accel * dt);
    plane.roll = lerp(plane.roll, 0, dt * 4);
    plane.pitch = lerp(plane.pitch, plane.speed > stallSpeed && plane.pitchIn > 0.25 ? 0.16 : 0, dt * 3);
    const fx = Math.sin(plane.heading), fz = -Math.cos(plane.heading);
    plane.x += fx * plane.speed * dt;
    plane.z += fz * plane.speed * dt;
    plane.y = terrainHeight(plane.x, plane.z) + 2.2;
    plane.vy = 0;
    if (plane.speed > stallSpeed + 4 && plane.pitchIn > 0.25) {
      plane.onGround = false; plane.airTime = 0; plane.pitch = Math.max(plane.pitch, 0.13);
      if (!S.started) { S.started = true; say('Wheels up — good hunting', 'Thread the gold rings, then land back on runway 36'); }
      else if (S.finished) { /* touch-and-go after finish: keep flying */ }
    }
    // Rolling off the strip into rough ground at speed ends badly.
    const onStrip = Math.abs(plane.x - WORLD.runway.x) < WORLD.runway.width &&
      Math.abs(plane.z - WORLD.runway.z) < WORLD.runway.length / 2 + 60;
    if (!onStrip && plane.speed > 34 && groundH < 2) return crash('You ran off the strip into the sea');
    if (!onStrip && plane.speed > 46) return crash('Rough ground tore the gear off');
  } else {
    plane.airTime += dt;
    // Airborne: energy, drag, gravity along the flight path.
    const thrust = plane.throttle * 15;
    const drag = 0.0016 * plane.speed * plane.speed * (plane.gear ? 1.35 : 1) * (1 + plane.flaps * 0.35);
    plane.speed += (thrust - drag - 9.8 * Math.sin(plane.pitch)) * dt;
    plane.speed = clamp(plane.speed, 6, 118);

    plane.stalled = plane.speed < stallSpeed;
    const authority = clamp(plane.speed / 55, 0.35, 1.15);
    plane.roll += plane.rollIn * dt * 2.4 * authority;
    plane.roll = clamp(plane.roll, -1.25, 1.25);
    if (Math.abs(plane.rollIn) < 0.05) plane.roll = lerp(plane.roll, 0, dt * 0.7);
    plane.pitch += plane.pitchIn * dt * 0.85 * authority;
    if (plane.stalled) plane.pitch -= dt * 0.55;               // nose drops
    plane.pitch = clamp(plane.pitch, -0.85, 0.75);
    plane.heading += Math.sin(plane.roll) * dt * (9.8 / Math.max(plane.speed, 22)) * 2.1;

    const cp = Math.cos(plane.pitch);
    let vx = Math.sin(plane.heading) * cp * plane.speed;
    let vz = -Math.cos(plane.heading) * cp * plane.speed;
    let vy = Math.sin(plane.pitch) * plane.speed;
    if (plane.stalled) vy -= (stallSpeed - plane.speed) * 0.55;
    vy += gust * 2.4;                                          // thermal bumps
    vx += windAmp * 5.5;                                       // steady westerly
    plane.x += vx * dt; plane.z += vz * dt; plane.y += vy * dt;
    plane.vy = vy;
    if (plane.y > 1500) { plane.y = 1500; plane.pitch = Math.min(plane.pitch, 0); }

    // Ground contact (only while settling, never while climbing away).
    const gh = terrainHeight(plane.x, plane.z);
    if (plane.y <= gh + 2.2 && vy < 0.6 && plane.airTime > 1.0) {
      plane.y = gh + 2.2;
      const onStrip = Math.abs(plane.x - WORLD.runway.x) < WORLD.runway.width * 0.9 &&
        Math.abs(plane.z - WORLD.runway.z) < WORLD.runway.length / 2;
      const hdgDeg = ((plane.heading * 180 / Math.PI) % 360 + 360) % 360;
      const aligned = hdgDeg < 14 || hdgDeg > 346 || Math.abs(hdgDeg - 180) < 14;
      if (gh < 1) return crash('You ditched in the Ember Sea');
      if (!plane.gear) return crash('Belly landing — the prop dug in');
      if (vy < -7.5) return crash('You arrived far too fast vertically');
      if (!onStrip && plane.speed > 40) return crash('The rough field flipped you over');
      if (onStrip && aligned) return touchdown(vy);
      plane.onGround = true; plane.pitch = 0; plane.roll = 0;
      say('Down in a field', 'Take off again and find runway 36');
    }
  }

  // Ring course.
  if (S.started && !S.finished && S.ringIndex < RINGS.length) {
    const ring = RINGS[S.ringIndex];
    const d = Math.hypot(plane.x - ring.x, plane.y - ring.y, plane.z - ring.z);
    S.ringMin = Math.min(S.ringMin, d);
    if (d < ring.r) {
      S.ringState[S.ringIndex] = 'hit';
      S.ringsHit++; S.combo++; S.bestCombo = Math.max(S.bestCombo, S.combo);
      const pts = 1000 + (S.combo - 1) * 150;
      S.score += pts;
      sfx.ring(S.combo);
      burst(ring.x, ring.y, ring.z, '#ffd76a', 42);
      S.ringIndex++; S.ringMin = 1e9;
      if (S.ringIndex >= RINGS.length) say('Course complete!', 'Bring her home — land on runway 36, gear down');
      else say(`Ring ${S.ringsHit} threaded  +${pts}`, S.combo > 2 ? `Combo x${S.combo} — keep it smooth` : '');
    } else if (S.ringMin < 460 && d > S.ringMin + 520) {
      // Came close, then flew well past it: count the miss and move on.
      S.ringState[S.ringIndex] = 'missed';
      S.ringsMissed++; S.combo = 0;
      sfx.miss();
      say('Ring missed', 'The next gate is lit — chase the gold marker');
      S.ringIndex++; S.ringMin = 1e9;
    }
  }

  if (S.started && !S.finished) S.raceTime += dt;
  if (plane.stalled && Math.floor(S.time * 2) !== Math.floor((S.time - dt) * 2)) sfx.stall();
  S.shake = lerp(S.shake, plane.stalled ? 3.2 : Math.abs(gust) * 1.6, dt * 5);

  // Wingtip trails.
  if (!plane.onGround && plane.speed > 30) {
    const rx = Math.cos(plane.heading), rz = Math.sin(plane.heading);
    S.trail.push({ lx: plane.x - rx * 11, ly: plane.y, lz: plane.z - rz * 11,
                   rx: plane.x + rx * 11, ry: plane.y, rz: plane.z + rz * 11, t: S.time });
    if (S.trail.length > 90) S.trail.shift();
  } else if (S.trail.length) S.trail.shift();

  setEngine(plane.throttle, clamp(plane.speed / 100, 0, 1), S.screen === 'fly');
}

function burst(x, y, z, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, b = Math.random() * Math.PI - Math.PI / 2;
    const sp = 14 + Math.random() * 30;
    S.particles.push({ x, y, z, vx: Math.cos(a) * Math.cos(b) * sp, vy: Math.sin(b) * sp + 6,
                       vz: Math.sin(a) * Math.cos(b) * sp, t: 0, life: 0.9 + Math.random() * 0.7, color });
  }
}

function touchdown(vy) {
  const sink = Math.abs(vy);
  const grade = sink < 1.2 ? 'BUTTER' : sink < 2.6 ? 'SMOOTH' : sink < 4.5 ? 'FIRM' : 'HARD';
  const bonus = grade === 'BUTTER' ? 2500 : grade === 'SMOOTH' ? 1800 : grade === 'FIRM' ? 1000 : 400;
  plane.onGround = true; plane.pitch = 0; plane.roll = 0;
  sfx.thump(sink > 4);
  if (S.ringIndex >= RINGS.length && !S.finished) {
    S.finished = true;
    const timeBonus = Math.max(0, Math.round(6000 - S.raceTime * 14));
    S.score += bonus + timeBonus;
    S.result = { win: true, grade, sink, bonus, timeBonus };
    sfx.fanfare();
    say(`${grade} landing!`, 'Roll out and brake with B');
    setTimeout(() => { if (S.screen === 'fly') S.screen = 'end'; }, 2600);
  } else {
    say(`${grade} touchdown`, S.started ? 'Not the finish yet — the rings still wait' : '');
  }
}

function crash(reason) {
  if (plane.crashed) return;
  if (S.finished && S.result && S.result.win) return; // the win is banked
  plane.crashed = true;
  sfx.crash(); setEngine(0, 0, false);
  burst(plane.x, plane.y + 3, plane.z, '#ff9a4d', 70);
  burst(plane.x, plane.y + 3, plane.z, '#5a5a5a', 40);
  S.result = { win: false, reason };
  S.finished = true;
  setTimeout(() => { if (S.screen === 'fly') S.screen = 'end'; }, 1500);
}

// ---------------------------------------------------------------- camera
function updateCamera(dt) {
  if (S.camera === 'cockpit') {
    cam.x = plane.x; cam.y = plane.y + 1.6; cam.z = plane.z;
    cam.yaw = plane.heading; cam.pitch = plane.pitch; cam.roll = plane.roll * 0.92;
    return;
  }
  const dist = 46 + plane.speed * 0.12;
  const back = { x: plane.x - Math.sin(plane.heading) * dist,
                 y: plane.y + 13 - Math.sin(plane.pitch) * dist * 0.55,
                 z: plane.z + Math.cos(plane.heading) * dist };
  const k = 1 - Math.exp(-dt * 3.2);
  cam.x = lerp(cam.x, back.x, k); cam.y = lerp(cam.y, back.y, k); cam.z = lerp(cam.z, back.z, k);
  const gh = terrainHeight(cam.x, cam.z) + 4;
  if (cam.y < gh) cam.y = gh;
  cam.yaw = angLerp(cam.yaw, plane.heading, 1 - Math.exp(-dt * 3.6));
  cam.pitch = lerp(cam.pitch, plane.pitch * 0.72 - 0.045, 1 - Math.exp(-dt * 3.6));
  cam.roll = lerp(cam.roll, plane.roll * 0.55, 1 - Math.exp(-dt * 3.6));
}

let basis = null;
function computeBasis() {
  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const cr = Math.cos(cam.roll), sr = Math.sin(cam.roll);
  const F = { x: sy * cp, y: sp, z: -cy * cp };
  const R0 = { x: cy, y: 0, z: sy };
  const U0 = { x: -sy * sp, y: cp, z: cy * sp };
  const R = { x: R0.x * cr + U0.x * sr, y: R0.y * cr + U0.y * sr, z: R0.z * cr + U0.z * sr };
  const U = { x: -R0.x * sr + U0.x * cr, y: -R0.y * sr + U0.y * cr, z: -R0.z * sr + U0.z * cr };
  basis = { F, R, U, focal: (H / 2) / Math.tan(31 * DEG) };
}
function project(x, y, z) {
  const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
  const cz = dx * basis.F.x + dy * basis.F.y + dz * basis.F.z;
  if (cz < 2) return null;
  const cx = dx * basis.R.x + dy * basis.R.y + dz * basis.R.z;
  const cyy = dx * basis.U.x + dy * basis.U.y + dz * basis.U.z;
  return { x: W / 2 + cx / cz * basis.focal, y: H / 2 - cyy / cz * basis.focal, z: cz,
           scale: basis.focal / cz };
}

// ---------------------------------------------------------------- world render
function drawSky() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#2a5d8f'); g.addColorStop(0.42, '#7db3d9');
  g.addColorStop(0.62, '#f6c98b'); g.addColorStop(0.78, '#f2a56b'); g.addColorStop(1, '#e88a5a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // Sun low in the west-northwest, golden hour.
  const sunDir = { x: -0.72, y: 0.16, z: -0.68 };
  const p = project(cam.x + sunDir.x * 9000, cam.y + sunDir.y * 9000, cam.z + sunDir.z * 9000);
  if (p) {
    const glow = ctx.createRadialGradient(p.x, p.y, 10, p.x, p.y, 340);
    glow.addColorStop(0, 'rgba(255,236,190,0.95)');
    glow.addColorStop(0.25, 'rgba(255,205,130,0.45)');
    glow.addColorStop(1, 'rgba(255,180,110,0)');
    ctx.fillStyle = glow; ctx.fillRect(p.x - 340, p.y - 340, 680, 680);
    ctx.fillStyle = '#fff3d0';
    ctx.beginPath(); ctx.arc(p.x, p.y, 34, 0, Math.PI * 2); ctx.fill();
  }
  // Distant mountain silhouette ring.
  ctx.beginPath();
  let started = false;
  for (let i = 0; i <= 72; i++) {
    const a = cam.yaw + (i / 72 - 0.5) * 2.4;
    const ridge = 260 + 420 * noise2(Math.cos(a) * 3 + 9, Math.sin(a) * 3 - 4);
    const p = project(cam.x + Math.sin(a) * 9500, ridge, cam.z - Math.cos(a) * 9500);
    if (!p) continue;
    if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
  }
  ctx.lineTo(W + 200, H); ctx.lineTo(-200, H); ctx.closePath();
  ctx.fillStyle = 'rgba(74,92,124,0.55)'; ctx.fill();
}

function drawTerrain() {
  const cell = 95, ext = 2850;
  const cx0 = Math.round(cam.x / cell) * cell, cz0 = Math.round(cam.z / cell) * cell;
  const quads = [];
  for (let gx = -ext; gx < ext; gx += cell) {
    for (let gz = -ext; gz < ext; gz += cell) {
      const x = cx0 + gx, z = cz0 + gz;
      const h00 = terrainHeight(x, z), h10 = terrainHeight(x + cell, z);
      const h01 = terrainHeight(x, z + cell), h11 = terrainHeight(x + cell, z + cell);
      const hm = (h00 + h10 + h01 + h11) / 4;
      const p00 = project(x, Math.max(h00, 0), z), p10 = project(x + cell, Math.max(h10, 0), z);
      const p11 = project(x + cell, Math.max(h11, 0), z + cell), p01 = project(x, Math.max(h01, 0), z + cell);
      if (!p00 || !p10 || !p11 || !p01) continue;
      const depth = (p00.z + p11.z) / 2;
      if (depth > 6200) continue;
      if (p00.x < -500 && p10.x < -500 && p11.x < -500 && p01.x < -500) continue;
      if (p00.x > W + 500 && p10.x > W + 500 && p11.x > W + 500 && p01.x > W + 500) continue;
      quads.push({ p00, p10, p11, p01, hm, x: x + cell / 2, z: z + cell / 2, depth,
                   slope: Math.abs(h10 - h00) + Math.abs(h01 - h00) });
    }
  }
  quads.sort((a, b) => b.depth - a.depth);
  for (const q of quads) {
    let fill;
    if (q.hm < 0.4) {
      // Ember Sea: deep teal near shore to sunset glitter far out.
      const sparkle = noise2(q.x / 160 + S.time * 0.22, q.z / 160);
      const t = clamp(q.depth / 4200, 0, 1);
      const r = lerp(24, 238, t * t * (0.35 + sparkle * 0.5));
      const g = lerp(92, 168, t * t * 0.8);
      const b = lerp(128, 110, t * 0.75);
      fill = `rgb(${r | 0},${g | 0},${b | 0})`;
    } else {
      const [r, g, b] = groundColor(q.x, q.z, q.hm);
      const fog = clamp((q.depth - 1600) / 4200, 0, 0.72);
      const shade = clamp(1 - q.slope / 260, 0.68, 1.05);
      fill = `rgb(${lerp(r * shade, 246, fog) | 0},${lerp(g * shade, 196, fog) | 0},${lerp(b * shade, 150, fog) | 0})`;
    }
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(q.p00.x, q.p00.y); ctx.lineTo(q.p10.x, q.p10.y);
    ctx.lineTo(q.p11.x, q.p11.y); ctx.lineTo(q.p01.x, q.p01.y);
    ctx.closePath(); ctx.fill();
  }
}

function drawRunway() {
  const rw = WORLD.runway, hl = rw.length / 2, hw = rw.width / 2;
  const y = terrainHeight(rw.x, rw.z) + 0.6;
  const corners = [[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]].map(([dx, dz]) => project(rw.x + dx, y, rw.z + dz));
  if (corners.some(c => !c)) return;
  ctx.fillStyle = '#3c4148';
  ctx.beginPath(); corners.forEach((c, i) => i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y));
  ctx.closePath(); ctx.fill();
  // Threshold bars, centreline dashes, edge lights.
  ctx.fillStyle = '#e8e4d8';
  for (let i = -3; i <= 3; i++) {
    if (!i) continue;
    for (const end of [-hl + 26, hl - 26]) {
      const a = project(rw.x + i * 5.4 - 1.6, y + 0.2, rw.z + end - 14);
      const b = project(rw.x + i * 5.4 + 1.6, y + 0.2, rw.z + end + 14);
      if (a && b) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
        ctx.lineWidth = Math.max(1, a.scale * 3); ctx.strokeStyle = '#e8e4d8'; ctx.stroke(); }
    }
  }
  for (let z = -hl + 70; z < hl - 50; z += 62) {
    const a = project(rw.x, y + 0.2, rw.z + z), b = project(rw.x, y + 0.2, rw.z + z + 30);
    if (a && b) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      ctx.lineWidth = Math.max(1, a.scale * 1.6); ctx.strokeStyle = 'rgba(240,236,220,0.9)'; ctx.stroke(); }
  }
  const blink = (S.time * 1.4) % 1 < 0.6;
  for (let z = -hl; z <= hl; z += 75) {
    for (const side of [-hw - 3, hw + 3]) {
      const p = project(rw.x + side, y + 1, rw.z + z);
      if (!p) continue;
      ctx.fillStyle = blink ? '#ffe9a8' : '#c9a95e';
      ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.scale * 1.1, 1, 5), 0, Math.PI * 2); ctx.fill();
    }
  }
  // Hangar + windsock beside the strip.
  drawBox(rw.x + 95, terrainHeight(rw.x + 95, rw.z + 190), rw.z + 190, 56, 20, 40, '#8a4f3a', '#6e3e2d');
  drawBox(rw.x + 95, terrainHeight(rw.x + 95, rw.z + 90), rw.z + 90, 40, 15, 30, '#7d7468', '#5f574c');
  const sockBase = project(rw.x - 60, y, rw.z - 60), sockTop = project(rw.x - 60, y + 13, rw.z - 60);
  if (sockBase && sockTop) {
    ctx.strokeStyle = '#ddd'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(sockBase.x, sockBase.y); ctx.lineTo(sockTop.x, sockTop.y); ctx.stroke();
    const sway = Math.sin(S.time * 2.2) * 0.3;
    const tip = project(rw.x - 60 + 11, y + 12 + sway, rw.z - 60);
    if (tip) { ctx.fillStyle = '#ff7a3c'; ctx.beginPath();
      ctx.moveTo(sockTop.x, sockTop.y - 3); ctx.lineTo(tip.x, tip.y); ctx.lineTo(sockTop.x, sockTop.y + 3);
      ctx.closePath(); ctx.fill(); }
  }
}

function drawBox(x, base, z, w, h, d, wall, roof) {
  const hw = w / 2, hd = d / 2;
  const c = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
  const top = c.map(([dx, dz]) => project(x + dx, base + h, z + dz));
  const bot = c.map(([dx, dz]) => project(x + dx, base, z + dz));
  if (top.some(p => !p) || bot.some(p => !p)) return;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    ctx.fillStyle = i % 2 ? wall : shadeColor(wall, 0.78);
    ctx.beginPath();
    ctx.moveTo(bot[i].x, bot[i].y); ctx.lineTo(bot[j].x, bot[j].y);
    ctx.lineTo(top[j].x, top[j].y); ctx.lineTo(top[i].x, top[i].y);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = roof;
  ctx.beginPath(); top.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.closePath(); ctx.fill();
}
function shadeColor(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${((n >> 16) & 255) * f | 0},${((n >> 8) & 255) * f | 0},${(n & 255) * f | 0})`;
}

function drawTownAndTrees() {
  const items = [];
  for (const b of BUILDINGS) {
    const d = Math.hypot(b.x - cam.x, b.z - cam.z);
    if (d < 3800) items.push({ d, kind: 'b', b });
  }
  for (const t of treesNear(cam.x, cam.z, 1500)) {
    const d = Math.hypot(t.x - cam.x, t.z - cam.z);
    if (d > 90) items.push({ d, kind: 't', t });
  }
  // Lighthouse on the point, sweeping beam.
  const lh = WORLD.lighthouse, lhBase = terrainHeight(lh.x, lh.z);
  const lhD = Math.hypot(lh.x - cam.x, lh.z - cam.z);
  if (lhD < 5200) items.push({ d: lhD, kind: 'lh', base: lhBase });
  items.sort((a, b) => b.d - a.d);
  for (const it of items) {
    if (it.kind === 'b') {
      const b = it.b;
      const wall = b.tone > 0.6 ? '#cbb59a' : b.tone > 0.3 ? '#b8a58e' : '#9d8f7c';
      drawBox(b.x, b.base, b.z, b.w, b.h, b.d, wall, '#7a4a38');
      // Lit windows on the camera side.
      const p = project(b.x, b.base + b.h * 0.55, b.z);
      if (p && p.scale > 0.05) {
        ctx.fillStyle = 'rgba(255,214,130,0.9)';
        const s = clamp(p.scale * 3.2, 1, 4);
        for (let wy = 0; wy < 3; wy++) for (let wx = 0; wx < 3; wx++) {
          if (noise2(b.x + wx * 7, b.z + wy * 7) > 0.45)
            ctx.fillRect(p.x + (wx - 1) * s * 2.4, p.y + (wy - 1) * s * 2.6, s, s * 1.3);
        }
      }
    } else if (it.kind === 't') {
      const t = it.t;
      const base = project(t.x, t.h, t.z), tip = project(t.x, t.h + t.s * 1.7, t.z);
      if (!base || !tip) continue;
      const w = clamp(base.scale * t.s * 0.62, 1, 60);
      ctx.fillStyle = '#2e5d3a';
      ctx.beginPath(); ctx.moveTo(base.x - w, base.y); ctx.lineTo(tip.x, tip.y); ctx.lineTo(base.x + w, base.y);
      ctx.closePath(); ctx.fill();
    } else {
      const base = it.base;
      drawBox(lh.x, base, lh.z, 17, 64, 17, '#e8e2d4', '#c33f2e');
      const lamp = project(lh.x, base + 68, lh.z);
      if (lamp) {
        const glow = ctx.createRadialGradient(lamp.x, lamp.y, 2, lamp.x, lamp.y, 60);
        glow.addColorStop(0, 'rgba(255,240,190,0.95)'); glow.addColorStop(1, 'rgba(255,240,190,0)');
        ctx.fillStyle = glow; ctx.fillRect(lamp.x - 60, lamp.y - 60, 120, 120);
      }
    }
  }
}

function drawClouds() {
  const drift = S.time * 7;
  const sorted = CLOUDS.map(c => ({ c, d: Math.hypot(c.x + drift % 400 - cam.x, c.z - cam.z) }))
    .filter(o => o.d < 9000).sort((a, b) => b.d - a.d);
  for (const { c } of sorted) {
    const x = c.x + (drift % 11000) - 0; // slow eastward drift, wraps far away
    const p = project(x > 6200 ? x - 11000 : x, c.y, c.z);
    if (!p) continue;
    const s = c.s * p.scale;
    if (s < 6 || p.x < -s * 2 || p.x > W + s * 2) continue;
    for (let i = 0; i < c.puffs; i++) {
      const ox = (noise2(c.seed + i, 1) - 0.5) * s * 1.5;
      const oy = (noise2(c.seed + i, 2) - 0.5) * s * 0.34;
      const r = s * (0.32 + noise2(c.seed + i, 3) * 0.3);
      const g = ctx.createRadialGradient(p.x + ox, p.y + oy - r * 0.3, r * 0.1, p.x + ox, p.y + oy, r);
      g.addColorStop(0, 'rgba(255,246,235,0.82)');
      g.addColorStop(0.7, 'rgba(250,225,205,0.42)');
      g.addColorStop(1, 'rgba(250,225,205,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x + ox, p.y + oy, r, 0, Math.PI * 2); ctx.fill();
    }
  }
}

function drawRings() {
  const order = RINGS.map((r, i) => ({ r, i, d: Math.hypot(r.x - cam.x, r.y - cam.y, r.z - cam.z) }))
    .sort((a, b) => b.d - a.d);
  for (const { r, i } of order) {
    if (S.ringState[i] === 'hit') continue;
    const p = project(r.x, r.y, r.z);
    if (!p) continue;
    const isNext = i === S.ringIndex && S.started && !S.finished;
    const missed = S.ringState[i] === 'missed';
    const rad = r.r * p.scale;
    if (rad < 2) continue;
    const pulse = isNext ? 1 + Math.sin(S.time * 5) * 0.05 : 1;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-cam.roll * 0.55);
    const prev = i > 0 ? RINGS[i - 1] : { x: 0, z: 380 };
    ctx.scale(1, clamp(Math.abs(Math.cos(cam.yaw - Math.atan2(
      r.x - prev.x, -(r.z - prev.z)))) * 0.8 + 0.2, 0.28, 1));
    const col = missed ? 'rgba(150,150,160,0.35)' : isNext ? '#ffd76a' : 'rgba(255,190,90,0.55)';
    ctx.strokeStyle = col;
    ctx.lineWidth = clamp(rad * 0.09, 2, 15);
    ctx.shadowColor = isNext ? 'rgba(255,190,60,0.9)' : 'transparent';
    ctx.shadowBlur = isNext ? 26 : 0;
    ctx.beginPath(); ctx.arc(0, 0, rad * pulse, 0, Math.PI * 2); ctx.stroke();
    ctx.shadowBlur = 0;
    // Chevrons on the next ring, pointing the way through.
    if (isNext) {
      ctx.fillStyle = '#fff2c4';
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2 + S.time * 1.6;
        const cxp = Math.cos(a) * rad * pulse, cyp = Math.sin(a) * rad * pulse;
        ctx.beginPath(); ctx.arc(cxp, cyp, clamp(rad * 0.07, 2, 9), 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
    if (isNext) {
      const dist = Math.round(Math.hypot(plane.x - r.x, plane.y - r.y, plane.z - r.z));
      ctx.font = 'bold 15px "Segoe UI", Arial';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(20,26,38,0.55)';
      const label = `${dist} m`;
      ctx.fillRect(p.x - 34, p.y - rad - 34, 68, 22);
      ctx.fillStyle = '#ffe9a8'; ctx.fillText(label, p.x, p.y - rad - 18);
    }
  }
}

function drawTrailAndParticles(dt) {
  if (S.trail.length > 2) {
    for (const side of ['l', 'r']) {
      ctx.beginPath();
      let started = false;
      S.trail.forEach((t, i) => {
        const p = project(t[side + 'x'], t[side + 'y'], t[side + 'z']);
        if (!p) return;
        if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 3; ctx.stroke();
    }
  }
  for (let i = S.particles.length - 1; i >= 0; i--) {
    const p = S.particles[i];
    p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vy -= 9 * dt;
    if (p.t > p.life) { S.particles.splice(i, 1); continue; }
    const s = project(p.x, p.y, p.z);
    if (!s) continue;
    ctx.globalAlpha = 1 - p.t / p.life;
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(s.x, s.y, clamp(s.scale * 2.2, 1, 7), 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------- the aircraft
function drawPlaneChase() {
  const p = project(plane.x, plane.y, plane.z);
  if (!p) return;
  const s = clamp(p.scale * 11, 60, 460) / 100; // wingspan ~22 m at chase distance
  const bank = plane.roll - cam.roll;
  const pitchOff = (plane.pitch - cam.pitch) * 130;
  ctx.save();
  ctx.translate(p.x, p.y + pitchOff * 0.35);
  ctx.rotate(bank * 0.92);
  ctx.scale(s, s);
  // Shadow-side wing, then fuselage, then lit wing (simple painter order).
  const wingGrad = ctx.createLinearGradient(-110, 0, 110, 0);
  wingGrad.addColorStop(0, '#b8432f'); wingGrad.addColorStop(0.5, '#e8e0cc'); wingGrad.addColorStop(1, '#c94f36');
  ctx.fillStyle = wingGrad;
  ctx.beginPath(); // main wing, slight dihedral and taper
  ctx.moveTo(-112, 16); ctx.lineTo(-38, 2); ctx.lineTo(38, 2); ctx.lineTo(112, 16);
  ctx.lineTo(104, 30); ctx.lineTo(30, 20); ctx.lineTo(-30, 20); ctx.lineTo(-104, 30);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(90,40,30,0.5)'; ctx.lineWidth = 1.4; ctx.stroke();
  // Wing stripes + roundels.
  ctx.fillStyle = '#2a5d8f';
  ctx.fillRect(-104, 15, 16, 13); ctx.fillRect(88, 15, 16, 13);
  for (const sx of [-66, 66]) {
    ctx.fillStyle = '#f4ecd8'; ctx.beginPath(); ctx.arc(sx, 15, 10, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#c94f36'; ctx.beginPath(); ctx.arc(sx, 15, 6.4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2a5d8f'; ctx.beginPath(); ctx.arc(sx, 15, 3, 0, Math.PI * 2); ctx.fill();
  }
  // Tailplane + fin.
  ctx.fillStyle = '#d8cdb2';
  ctx.beginPath(); ctx.moveTo(-40, 66); ctx.lineTo(40, 66); ctx.lineTo(34, 78); ctx.lineTo(-34, 78);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c94f36';
  ctx.beginPath(); ctx.moveTo(-3, 40); ctx.lineTo(4, 18); ctx.lineTo(9, 66); ctx.lineTo(2, 80); ctx.lineTo(-4, 80);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f4ecd8'; ctx.font = 'bold 11px Arial'; ctx.textAlign = 'center';
  ctx.fillText('AS-7', 3, 58);
  // Fuselage: tapered body from prop to tail, warm cream with red cheatline.
  const body = ctx.createLinearGradient(-16, 0, 16, 0);
  body.addColorStop(0, '#b8ab90'); body.addColorStop(0.45, '#f6efdc'); body.addColorStop(1, '#c9bb9c');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(0, -64);
  ctx.bezierCurveTo(15, -58, 17, -30, 14, 4);
  ctx.bezierCurveTo(11, 38, 6, 66, 3, 82);
  ctx.lineTo(-3, 82);
  ctx.bezierCurveTo(-6, 66, -11, 38, -14, 4);
  ctx.bezierCurveTo(-17, -30, -15, -58, 0, -64);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(90,70,50,0.45)'; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.fillStyle = '#c94f36';
  ctx.beginPath(); ctx.moveTo(-14.5, -6); ctx.lineTo(14.5, -6); ctx.lineTo(13, 6); ctx.lineTo(-13, 6);
  ctx.closePath(); ctx.fill();
  // Canopy glass with sky reflection and pilot silhouette.
  const glass = ctx.createLinearGradient(0, -38, 0, 2);
  glass.addColorStop(0, '#bfe3f2'); glass.addColorStop(0.55, '#5d94b8'); glass.addColorStop(1, '#2e5a7c');
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.moveTo(0, -40);
  ctx.bezierCurveTo(10, -36, 11, -14, 8, 0);
  ctx.bezierCurveTo(4, 6, -4, 6, -8, 0);
  ctx.bezierCurveTo(-11, -14, -10, -36, 0, -40);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(40,32,28,0.85)';
  ctx.beginPath(); ctx.arc(0, -16, 5.2, 0, Math.PI * 2); ctx.fill(); // pilot helmet
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath(); ctx.ellipse(-4, -28, 3, 9, 0.35, 0, Math.PI * 2); ctx.fill();
  // Engine cowl + spinning prop disc.
  ctx.fillStyle = '#a63d2a';
  ctx.beginPath(); ctx.ellipse(0, -58, 13, 10, 0, 0, Math.PI * 2); ctx.fill();
  if (plane.throttle > 0.03 || plane.speed > 4) {
    ctx.fillStyle = 'rgba(240,240,235,0.20)';
    ctx.beginPath(); ctx.ellipse(0, -66, 44, 7.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.ellipse(0, -66, 44, 7.5, 0, 0, Math.PI * 2); ctx.stroke();
    const a = S.time * 46;
    ctx.strokeStyle = 'rgba(60,50,45,0.55)'; ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * -42, -66 + Math.sin(a) * 6.5);
    ctx.lineTo(Math.cos(a) * 42, -66 - Math.sin(a) * 6.5);
    ctx.stroke();
  }
  ctx.fillStyle = '#e8e0cc';
  ctx.beginPath(); ctx.arc(0, -66, 4.6, 0, Math.PI * 2); ctx.fill();
  // Landing gear.
  if (plane.gear) {
    ctx.strokeStyle = '#4a4a4a'; ctx.lineWidth = 3.4;
    for (const sx of [-26, 26]) {
      ctx.beginPath(); ctx.moveTo(sx * 0.55, 18); ctx.lineTo(sx, 42); ctx.stroke();
      ctx.fillStyle = '#26262a';
      ctx.beginPath(); ctx.ellipse(sx, 48, 6.5, 9, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#cfd4d8';
      ctx.beginPath(); ctx.arc(sx, 48, 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = '#4a4a4a';
    ctx.beginPath(); ctx.moveTo(0, 74); ctx.lineTo(0, 88); ctx.stroke();
    ctx.fillStyle = '#26262a';
    ctx.beginPath(); ctx.ellipse(0, 92, 4.4, 6.4, 0, 0, Math.PI * 2); ctx.fill();
  }
  // Nav lights: red left, green right, white strobe.
  const strobe = (S.time * 1.6) % 1 < 0.07;
  ctx.fillStyle = '#ff4444'; ctx.beginPath(); ctx.arc(-110, 20, 3.6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#37e08b'; ctx.beginPath(); ctx.arc(110, 20, 3.6, 0, Math.PI * 2); ctx.fill();
  if (strobe) { ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath(); ctx.arc(0, 84, 4.4, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}

function drawCockpit() {
  // Nose cowl + prop arc.
  ctx.fillStyle = '#a63d2a';
  ctx.beginPath(); ctx.ellipse(W / 2, H - 128, 190, 74, 0, Math.PI, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(240,240,235,0.14)';
  ctx.beginPath(); ctx.ellipse(W / 2, H - 196, 330, 120, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(W / 2, H - 196, 330, 120, 0, 0, Math.PI * 2); ctx.stroke();
  // Panel with lit gauges.
  const panel = ctx.createLinearGradient(0, H - 190, 0, H);
  panel.addColorStop(0, '#2c3138'); panel.addColorStop(1, '#171b20');
  ctx.fillStyle = panel;
  ctx.beginPath();
  ctx.moveTo(90, H); ctx.lineTo(150, H - 168); ctx.quadraticCurveTo(W / 2, H - 208, W - 150, H - 168);
  ctx.lineTo(W - 90, H); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,214,130,0.35)'; ctx.lineWidth = 2; ctx.stroke();
  gauge(W / 2 - 300, H - 92, 56, 'km/h', plane.speed * 3.6, 0, 420);
  gauge(W / 2 - 150, H - 92, 56, 'ALT m', Math.max(0, plane.y - terrainHeight(plane.x, plane.z)), 0, 1200);
  gauge(W / 2 + 150, H - 92, 56, 'RPM', plane.throttle * 26, 0, 28);
  gauge(W / 2 + 300, H - 92, 56, 'VSI', plane.vy, -12, 12);
  drawHorizon(W / 2, H - 96, 64);
  // Windscreen posts.
  ctx.strokeStyle = 'rgba(24,28,34,0.9)'; ctx.lineWidth = 16;
  ctx.beginPath(); ctx.moveTo(120, H - 150); ctx.lineTo(300, 40); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W - 120, H - 150); ctx.lineTo(W - 300, 40); ctx.stroke();
}

function gauge(x, y, r, label, value, min, max) {
  ctx.fillStyle = '#10141a';
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#8b93a0'; ctx.lineWidth = 2.4; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,225,170,0.85)'; ctx.lineWidth = 1.6;
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + i / 10 * Math.PI * 1.5;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * (r - 9), y + Math.sin(a) * (r - 9));
    ctx.lineTo(x + Math.cos(a) * (r - 3), y + Math.sin(a) * (r - 3));
    ctx.stroke();
  }
  const t = clamp((value - min) / (max - min), 0, 1);
  const a = Math.PI * 0.75 + t * Math.PI * 1.5;
  ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 3.4;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * (r - 13), y + Math.sin(a) * (r - 13)); ctx.stroke();
  ctx.fillStyle = '#e8e4d8'; ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
  ctx.font = 'bold 13px Arial'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffd9a0';
  ctx.fillText(label, x, y + r * 0.62);
}

function drawHorizon(x, y, r) {
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.clip();
  ctx.translate(x, y); ctx.rotate(-plane.roll);
  const pitchPx = plane.pitch * r * 1.5;
  ctx.fillStyle = '#4d94c4'; ctx.fillRect(-r * 1.6, -r * 1.6 + pitchPx, r * 3.2, r * 1.6);
  ctx.fillStyle = '#8a6a48'; ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 1.6);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-r * 1.6, pitchPx); ctx.lineTo(r * 1.6, pitchPx); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.4;
  for (const d of [-20, -10, 10, 20]) {
    const yy = pitchPx - d * DEG * r * 1.5;
    ctx.beginPath(); ctx.moveTo(-r * 0.32, yy); ctx.lineTo(r * 0.32, yy); ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = '#8b93a0'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(x - r * 0.55, y); ctx.lineTo(x - r * 0.18, y); ctx.lineTo(x, y + 7);
  ctx.lineTo(x + r * 0.18, y); ctx.lineTo(x + r * 0.55, y);
  ctx.stroke();
}

// ---------------------------------------------------------------- HUD
let minimapCache = null;
function buildMinimap() {
  const size = 190, c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  const span = 11500, step = span / size;
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    const x = -4200 + px * step, z = -6800 + py * step;
    const h = terrainHeight(x, z);
    if (h < 0.4) g.fillStyle = '#1d5f7e';
    else {
      const [r, gg, b] = groundColor(x, z, h);
      g.fillStyle = `rgb(${r | 0},${gg | 0},${b | 0})`;
    }
    g.fillRect(px, py, 1, 1);
  }
  minimapCache = { canvas: c, size, span };
}
const mapX = (x) => (x + 4200) / minimapCache.span * minimapCache.size;
const mapY = (z) => (z + 6800) / minimapCache.span * minimapCache.size;

function panelBox(x, y, w, h) {
  ctx.fillStyle = 'rgba(14,22,34,0.62)';
  ctx.strokeStyle = 'rgba(255,214,130,0.4)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 9); ctx.fill(); ctx.stroke();
}

function drawHUD() {
  const kmh = Math.round(plane.speed * 3.6);
  const altAgl = Math.max(0, Math.round(plane.y - terrainHeight(plane.x, plane.z)));
  const hdg = ((plane.heading / DEG) % 360 + 360) % 360;

  // Compass tape.
  panelBox(W / 2 - 230, 14, 460, 44);
  ctx.save();
  ctx.beginPath(); ctx.rect(W / 2 - 222, 16, 444, 40); ctx.clip();
  ctx.font = 'bold 16px Arial'; ctx.textAlign = 'center';
  for (let d = -60; d <= 60; d += 5) {
    const bearing = Math.round((hdg + d) / 5) * 5;
    const x = W / 2 + (bearing - hdg) * 3.6;
    const norm = ((bearing % 360) + 360) % 360;
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(x, 44); ctx.lineTo(x, norm % 30 === 0 ? 32 : 38); ctx.stroke();
    if (norm % 30 === 0) {
      const label = norm === 0 ? 'N' : norm === 90 ? 'E' : norm === 180 ? 'S' : norm === 270 ? 'W' : String(norm / 10).padStart(2, '0');
      ctx.fillStyle = norm === 0 ? '#ffd76a' : '#eef2f6';
      ctx.fillText(label, x, 30);
    }
  }
  ctx.restore();
  ctx.fillStyle = '#ffd76a';
  ctx.beginPath(); ctx.moveTo(W / 2 - 8, 58); ctx.lineTo(W / 2 + 8, 58); ctx.lineTo(W / 2, 68);
  ctx.closePath(); ctx.fill();
  ctx.font = 'bold 15px Arial'; ctx.textAlign = 'center';
  ctx.fillText(String(Math.round(hdg)).padStart(3, '0') + '°', W / 2, 88);

  // Speed + altitude tapes.
  tape(26, H / 2 - 150, 86, 300, kmh, 40, 'km/h', plane.stalled ? '#ff6b5e' : '#eef2f6');
  tape(W - 112, H / 2 - 150, 86, 300, altAgl, 50, 'ALT m', '#eef2f6');
  ctx.font = 'bold 14px Arial'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffd9a0';
  ctx.fillText('VS ' + (plane.vy >= 0 ? '+' : '') + plane.vy.toFixed(1) + ' m/s', W - 69, H / 2 + 178);

  // Score block.
  panelBox(22, 16, 218, 104);
  ctx.textAlign = 'left';
  ctx.font = 'bold 26px Arial'; ctx.fillStyle = '#ffd76a';
  ctx.fillText(S.score.toLocaleString('en-US'), 38, 50);
  ctx.font = 'bold 14px Arial'; ctx.fillStyle = '#eef2f6';
  ctx.fillText(`RINGS  ${S.ringsHit} / ${RINGS.length}`, 38, 76);
  ctx.fillStyle = S.combo > 1 ? '#ffb347' : 'rgba(238,242,246,0.6)';
  ctx.fillText(S.combo > 1 ? `COMBO  x${S.combo}` : 'COMBO  —', 38, 98);
  // Ring pips.
  RINGS.forEach((r, i) => {
    ctx.fillStyle = S.ringState[i] === 'hit' ? '#ffd76a' : S.ringState[i] === 'missed' ? '#6b7280'
      : i === S.ringIndex ? '#fff2c4' : 'rgba(255,255,255,0.35)';
    ctx.beginPath(); ctx.arc(150 + (i % 6) * 16, 70 + Math.floor(i / 6) * 18, 5.4, 0, Math.PI * 2); ctx.fill();
  });

  // Timer + difficulty.
  panelBox(W - 240, 16, 218, 62);
  ctx.textAlign = 'right';
  ctx.font = 'bold 26px Arial'; ctx.fillStyle = '#eef2f6';
  const t = S.raceTime;
  ctx.fillText(`${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}.${Math.floor(t * 10) % 10}`, W - 40, 50);
  ctx.font = 'bold 13px Arial'; ctx.fillStyle = '#ffd9a0';
  ctx.fillText(DIFFS[S.diff].name + '  ·  ' + (S.camera === 'chase' ? 'CHASE CAM' : 'COCKPIT'), W - 40, 70);

  // Throttle + configuration.
  panelBox(22, H - 128, 196, 106);
  ctx.textAlign = 'left'; ctx.font = 'bold 13px Arial'; ctx.fillStyle = '#ffd9a0';
  ctx.fillText('THROTTLE', 38, H - 104);
  ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(38, H - 96, 164, 13);
  const tg = ctx.createLinearGradient(38, 0, 202, 0);
  tg.addColorStop(0, '#37e08b'); tg.addColorStop(0.75, '#ffd76a'); tg.addColorStop(1, '#ff6b5e');
  ctx.fillStyle = tg; ctx.fillRect(38, H - 96, 164 * plane.throttle, 13);
  ctx.font = 'bold 15px Arial';
  ctx.fillStyle = plane.gear ? '#37e08b' : 'rgba(238,242,246,0.55)';
  ctx.fillText(plane.gear ? '● GEAR DOWN' : '○ GEAR UP', 38, H - 58);
  ctx.fillStyle = plane.flaps ? '#ffd76a' : 'rgba(238,242,246,0.55)';
  ctx.fillText('FLAPS ' + ['UP', 'T/O', 'LAND'][plane.flaps], 38, H - 36);

  // Artificial horizon, bottom centre-left of the minimap.
  drawHorizon(W - 300, H - 118, 62);
  ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffd9a0';
  ctx.fillText('ATTITUDE', W - 300, H - 38);

  // Minimap.
  if (!minimapCache) buildMinimap();
  const mx = W - 222, my = H - 222;
  panelBox(mx - 6, my - 6, 202, 202);
  ctx.drawImage(minimapCache.canvas, mx, my);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(mx + mapX(WORLD.runway.x), my + mapY(WORLD.runway.z - 450));
  ctx.lineTo(mx + mapX(WORLD.runway.x), my + mapY(WORLD.runway.z + 450));
  ctx.stroke();
  RINGS.forEach((r, i) => {
    ctx.fillStyle = S.ringState[i] === 'hit' ? '#37e08b' : S.ringState[i] === 'missed' ? '#6b7280'
      : i === S.ringIndex ? '#ffd76a' : 'rgba(255,220,150,0.8)';
    ctx.beginPath(); ctx.arc(mx + mapX(r.x), my + mapY(r.z), i === S.ringIndex ? 5 : 3.4, 0, Math.PI * 2); ctx.fill();
  });
  ctx.save();
  ctx.translate(mx + mapX(plane.x), my + mapY(plane.z));
  ctx.rotate(plane.heading);
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3.4); ctx.lineTo(-6, 7);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.font = 'bold 12px Arial'; ctx.fillStyle = '#ffd9a0'; ctx.textAlign = 'left';
  ctx.fillText('EMBER COAST', mx + 4, my + 16);

  // Centre reticle + flight-path marker.
  ctx.strokeStyle = 'rgba(255,242,196,0.9)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(W / 2, H / 2, 15, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(W / 2 - 34, H / 2); ctx.lineTo(W / 2 - 19, H / 2);
  ctx.moveTo(W / 2 + 19, H / 2); ctx.lineTo(W / 2 + 34, H / 2);
  ctx.stroke();

  // Next-ring guide arrow when it is off-screen.
  if (S.started && !S.finished && S.ringIndex < RINGS.length) {
    const r = RINGS[S.ringIndex];
    const p = project(r.x, r.y, r.z);
    const off = !p || p.x < 60 || p.x > W - 60 || p.y < 90 || p.y > H - 90;
    if (off) {
      const bearing = Math.atan2(r.x - plane.x, -(r.z - plane.z));
      let rel = bearing - plane.heading;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      const ax = W / 2 + Math.sin(rel) * 300;
      const ay = H / 2 - Math.cos(rel) * 190 - clamp((r.y - plane.y) / 6, -60, 60);
      ctx.save(); ctx.translate(ax, ay); ctx.rotate(rel);
      ctx.fillStyle = '#ffd76a';
      ctx.beginPath(); ctx.moveTo(0, -20); ctx.lineTo(13, 12); ctx.lineTo(0, 5); ctx.lineTo(-13, 12);
      ctx.closePath(); ctx.fill(); ctx.restore();
      ctx.font = 'bold 14px Arial'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffe9a8';
      ctx.fillText(Math.round(Math.hypot(plane.x - r.x, plane.y - r.y, plane.z - r.z)) + ' m', ax, ay + 34);
    }
  }

  // Warnings.
  const warn = plane.stalled && !plane.onGround ? 'STALL — NOSE DOWN, ADD POWER'
    : !plane.gear && altAgl < 90 && plane.vy < -1 && S.ringIndex >= RINGS.length ? 'GEAR UP — PRESS G'
    : altAgl < 55 && plane.vy < -6 ? 'SINK RATE' : '';
  if (warn && (S.time * 2.4) % 1 < 0.72) {
    ctx.font = 'bold 24px Arial'; ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(120,20,10,0.72)';
    ctx.fillRect(W / 2 - 250, 108, 500, 40);
    ctx.fillStyle = '#ffe2d8'; ctx.fillText(warn, W / 2, 136);
  }

  // Banner message.
  if (S.messageT > 0) {
    ctx.globalAlpha = clamp(S.messageT / 0.7, 0, 1);
    ctx.font = 'bold 34px Arial'; ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = 10;
    ctx.fillStyle = '#fff6e0'; ctx.fillText(S.message, W / 2, 196);
    if (S.subMessage) {
      ctx.font = '17px Arial'; ctx.fillStyle = '#ffe9c4';
      ctx.fillText(S.subMessage, W / 2, 226);
    }
    ctx.shadowBlur = 0; ctx.globalAlpha = 1;
  }
}

function tape(x, y, w, h, value, step, label, color) {
  panelBox(x, y, w, h);
  ctx.save();
  ctx.beginPath(); ctx.rect(x + 2, y + 2, w - 4, h - 4); ctx.clip();
  ctx.font = 'bold 15px Arial'; ctx.textAlign = 'center';
  const base = Math.round(value / step) * step;
  for (let d = -4; d <= 4; d++) {
    const v = base + d * step;
    if (v < 0) continue;
    const yy = y + h / 2 - (v - value) * (h / (step * 7));
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(x + w - 16, yy); ctx.lineTo(x + w - 5, yy); ctx.stroke();
    ctx.fillStyle = 'rgba(238,242,246,0.85)';
    ctx.fillText(String(v), x + w / 2 - 6, yy + 5);
  }
  ctx.restore();
  ctx.fillStyle = '#ffd76a';
  ctx.beginPath();
  ctx.moveTo(x + w + 2, y + h / 2 - 9); ctx.lineTo(x + w + 14, y + h / 2); ctx.lineTo(x + w + 2, y + h / 2 + 9);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(14,22,34,0.88)';
  ctx.fillRect(x + 6, y + h / 2 - 17, w - 12, 34);
  ctx.strokeStyle = 'rgba(255,214,130,0.7)'; ctx.strokeRect(x + 6, y + h / 2 - 17, w - 12, 34);
  ctx.font = 'bold 22px Arial'; ctx.textAlign = 'center'; ctx.fillStyle = color;
  ctx.fillText(String(Math.round(value)), x + w / 2, y + h / 2 + 8);
  ctx.font = 'bold 12px Arial'; ctx.fillStyle = '#ffd9a0';
  ctx.fillText(label, x + w / 2, y + 20);
}

// ---------------------------------------------------------------- screens
function button(x, y, w, h, label, fn, active = false) {
  const hover = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
  ctx.fillStyle = active ? 'rgba(201,79,54,0.92)' : hover ? 'rgba(42,93,143,0.92)' : 'rgba(20,34,52,0.82)';
  ctx.strokeStyle = active || hover ? '#ffd76a' : 'rgba(255,214,130,0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 11); ctx.fill(); ctx.stroke();
  ctx.font = 'bold 19px Arial'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff6e0';
  ctx.fillText(label, x + w / 2, y + h / 2 + 7);
  clickRegions.push({ x, y, w, h, fn });
}

function drawTitle() {
  // Live backdrop: the coast from a slow orbit.
  const a = S.time * 0.045;
  cam.x = Math.sin(a) * 1500; cam.z = -1400 + Math.cos(a) * 1500; cam.y = 430;
  cam.yaw = a + Math.PI * 0.92; cam.pitch = -0.13; cam.roll = 0.05;
  computeBasis();
  drawSky(); drawTerrain(); drawRunway(); drawTownAndTrees(); drawClouds();
  plane.x = 0; plane.y = terrainHeight(0, 380) + 2.2; plane.z = 380;
  plane.heading = 0; plane.roll = 0; plane.pitch = 0; plane.gear = true; plane.throttle = 0.12;
  const keepCam = { ...cam };
  cam.x = 62; cam.y = plane.y + 11; cam.z = plane.z + 64; cam.yaw = 0.3; cam.pitch = -0.05; cam.roll = 0;
  computeBasis();
  drawPlaneChase();
  Object.assign(cam, keepCam);

  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, 'rgba(10,20,36,0.42)'); shade.addColorStop(0.55, 'rgba(10,20,36,0.10)');
  shade.addColorStop(1, 'rgba(10,20,36,0.55)');
  ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);

  ctx.textAlign = 'center';
  ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 14;
  ctx.font = 'bold 88px Georgia, "Times New Roman", serif';
  ctx.fillStyle = '#fff3d8';
  ctx.fillText('AURELIA SKYWAY', W / 2, 138);
  ctx.font = 'italic 25px Georgia, serif'; ctx.fillStyle = '#ffd9a0';
  ctx.fillText('Ring Runner of the Ember Coast', W / 2, 178);
  ctx.shadowBlur = 0;

  panelBox(W / 2 - 430, 212, 860, 118);
  ctx.font = '19px Arial'; ctx.fillStyle = '#eef2f6';
  ctx.fillText('Take off from the coastal strip, thread twelve golden rings over beach,', W / 2, 252);
  ctx.fillText('river, town and mountain spine — then bring her home and grease the landing.', W / 2, 282);
  ctx.font = 'bold 16px Arial'; ctx.fillStyle = '#ffd76a';
  ctx.fillText('Smooth flying builds your combo. A butter landing pays 2,500.', W / 2, 312);

  DIFFS.forEach((d, i) => {
    button(W / 2 - 330 + i * 228, 356, 204, 58, `${i + 1} · ${d.name}`, () => { S.diff = i; sfx.click(); }, S.diff === i);
    ctx.font = '14px Arial'; ctx.fillStyle = 'rgba(238,242,246,0.85)';
    ctx.fillText(d.desc, W / 2 - 330 + i * 228 + 102, 438);
  });
  button(W / 2 - 170, 468, 340, 68, '▶  TAKE OFF', startFlight, true);

  panelBox(W / 2 - 430, 566, 860, 196);
  ctx.font = 'bold 16px Arial'; ctx.fillStyle = '#ffd9a0'; ctx.textAlign = 'left';
  ctx.fillText('CONTROLS', W / 2 - 396, 600);
  ctx.font = '16px Arial'; ctx.fillStyle = '#eef2f6';
  const rows = [
    ['W / S or Shift / Ctrl', 'Throttle up / down  (mouse wheel works too)'],
    ['↑ ↓  or drag mouse', 'Push / pull the stick — ↓ climbs, ↑ dives'],
    ['← →  or A / D', 'Bank left / right      Q / E rudder      B brakes'],
    ['G gear · F flaps · C camera', 'P pause · R restart · M mute'],
  ];
  rows.forEach(([k, v], i) => {
    ctx.font = 'bold 16px Arial'; ctx.fillStyle = '#ffd76a';
    ctx.fillText(k, W / 2 - 396, 634 + i * 32);
    ctx.font = '16px Arial'; ctx.fillStyle = '#eef2f6';
    ctx.fillText(v, W / 2 - 96, 634 + i * 32);
  });
}

function drawPause() {
  ctx.fillStyle = 'rgba(8,14,24,0.66)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.font = 'bold 56px Georgia, serif'; ctx.fillStyle = '#fff3d8';
  ctx.fillText('PAUSED', W / 2, 300);
  ctx.font = '18px Arial'; ctx.fillStyle = '#eef2f6';
  ctx.fillText('The Ember Coast waits for no one — well, except now.', W / 2, 342);
  button(W / 2 - 160, 386, 320, 58, 'RESUME  (P)', () => { S.screen = 'fly'; });
  button(W / 2 - 160, 462, 320, 58, 'RESTART  (R)', () => { resetFlight(); S.screen = 'fly'; });
  button(W / 2 - 160, 538, 320, 58, 'QUIT TO TITLE  (Q)', () => { S.screen = 'title'; });
}

function drawEnd() {
  ctx.fillStyle = 'rgba(8,14,24,0.58)'; ctx.fillRect(0, 0, W, H);
  const r = S.result || { win: false, reason: 'Flight over' };
  ctx.textAlign = 'center';
  ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 12;
  ctx.font = 'bold 64px Georgia, serif';
  ctx.fillStyle = r.win ? '#ffd76a' : '#ff9a7a';
  ctx.fillText(r.win ? `${r.grade} LANDING!` : 'FLIGHT OVER', W / 2, 168);
  ctx.shadowBlur = 0;
  ctx.font = 'italic 21px Georgia, serif'; ctx.fillStyle = '#ffe9c4';
  ctx.fillText(r.win ? 'The coast applauds. The AS-7 rolls out into the sunset.'
                     : r.reason, W / 2, 208);

  panelBox(W / 2 - 320, 244, 640, 332);
  const lines = [
    ['Rings threaded', `${S.ringsHit} / ${RINGS.length}`],
    ['Best combo', 'x' + Math.max(1, S.bestCombo)],
    ['Flight time', `${Math.floor(S.raceTime / 60)}:${String(Math.floor(S.raceTime % 60)).padStart(2, '0')}`],
    ['Wind', DIFFS[S.diff].name],
  ];
  if (r.win) {
    lines.push(['Landing bonus', '+' + r.bonus.toLocaleString('en-US')]);
    lines.push(['Time bonus', '+' + r.timeBonus.toLocaleString('en-US')]);
  }
  lines.forEach(([k, v], i) => {
    ctx.font = '18px Arial'; ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(238,242,246,0.8)';
    ctx.fillText(k, W / 2 - 270, 296 + i * 40);
    ctx.font = 'bold 20px Arial'; ctx.textAlign = 'right'; ctx.fillStyle = '#fff6e0';
    ctx.fillText(v, W / 2 + 270, 296 + i * 40);
  });
  ctx.strokeStyle = 'rgba(255,214,130,0.5)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(W / 2 - 270, 296 + lines.length * 40 - 22);
  ctx.lineTo(W / 2 + 270, 296 + lines.length * 40 - 22); ctx.stroke();
  ctx.font = 'bold 22px Arial'; ctx.textAlign = 'left'; ctx.fillStyle = '#ffd9a0';
  ctx.fillText('FINAL SCORE', W / 2 - 270, 296 + lines.length * 40 + 16);
  ctx.font = 'bold 34px Arial'; ctx.textAlign = 'right'; ctx.fillStyle = '#ffd76a';
  ctx.fillText(S.score.toLocaleString('en-US'), W / 2 + 270, 296 + lines.length * 40 + 18);

  const medal = !r.win ? '' : S.score >= 19000 ? '★ GOLD WINGS' : S.score >= 15000 ? '★ SILVER WINGS'
    : S.score >= 11000 ? '★ BRONZE WINGS' : '★ COASTAL PILOT';
  if (medal) {
    ctx.font = 'bold 26px Arial'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffe9a8';
    ctx.fillText(medal, W / 2, 612);
  }
  button(W / 2 - 340, 626, 320, 60, 'FLY AGAIN  (Enter)', startFlight, true);
  button(W / 2 + 20, 626, 320, 60, 'TITLE  (Q)', () => { S.screen = 'title'; });
}

// ---------------------------------------------------------------- render + loop
function render(dt) {
  clickRegions = [];
  ctx.save();
  if (S.shake > 0.05 && S.screen === 'fly') {
    ctx.translate((Math.random() - 0.5) * S.shake * 2, (Math.random() - 0.5) * S.shake * 2);
  }
  if (S.screen === 'title') {
    drawTitle();
  } else {
    computeBasis();
    drawSky(); drawTerrain(); drawRunway(); drawTownAndTrees();
    drawRings(); drawTrailAndParticles(dt); drawClouds();
    if (S.camera === 'cockpit' && S.screen === 'fly') drawCockpit();
    else if (!plane.crashed) drawPlaneChase();
    if (S.screen === 'fly' || S.screen === 'pause') drawHUD();
    if (S.screen === 'pause') drawPause();
    if (S.screen === 'end') drawEnd();
  }
  ctx.restore();
  // Vignette.
  const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(6,10,18,0.34)');
  ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
}

let lastTs = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  const dt = clamp((ts - lastTs) / 1000 || 0.016, 0.001, 0.05);
  lastTs = ts;
  S.time += dt;
  if (S.messageT > 0) S.messageT -= dt;
  if (S.screen === 'fly' && !S.shot) {
    stepFlight(dt);
    updateCamera(dt);
  } else if (S.screen === 'end' && !S.shot) {
    updateCamera(dt);
  }
  render(dt);
}

// ---------------------------------------------------------------- shot modes
// Deterministic scenes for screenshots: ?shot=title|play|landing|win
function applyShot(name) {
  S.shot = name;
  S.time = 42.0;
  if (name === 'title') { S.screen = 'title'; S.time = 30; return; }
  resetFlight();
  S.screen = 'fly';
  S.diff = 1;
  if (name === 'play') {
    // Banked over the coast, next ring dead ahead, town below right.
    plane.x = -1679; plane.y = 232; plane.z = -3293;
    plane.heading = -0.94; plane.pitch = 0.04; plane.roll = -0.38;
    plane.speed = 64; plane.throttle = 0.82; plane.gear = false; plane.onGround = false;
    S.started = true; S.raceTime = 74.4; S.score = 3450; S.combo = 3; S.bestCombo = 3;
    S.ringIndex = 2; S.ringsHit = 2; S.ringState[0] = 'hit'; S.ringState[1] = 'hit';
    say('Ring 2 threaded  +1150', 'Combo x3 — keep it smooth');
    cam.x = plane.x - Math.sin(plane.heading) * 52;
    cam.y = plane.y + 14; cam.z = plane.z + Math.cos(plane.heading) * 52;
    cam.yaw = plane.heading; cam.pitch = -0.02; cam.roll = plane.roll * 0.55;
  } else if (name === 'landing') {
    // Short final over the threshold, gear down, runway lights lit.
    plane.x = 6; plane.y = 54; plane.z = 780;
    plane.heading = 0.02; plane.pitch = -0.07; plane.roll = 0.05;
    plane.speed = 41; plane.throttle = 0.34; plane.gear = true; plane.flaps = 2;
    plane.onGround = false; plane.vy = -2.4;
    S.started = true; S.raceTime = 268.2; S.score = 15850; S.combo = 5; S.bestCombo = 7;
    S.ringIndex = RINGS.length; S.ringsHit = 12;
    S.ringState = RINGS.map(() => 'hit');
    say('Course complete!', 'Bring her home — land on runway 36, gear down');
    cam.x = plane.x - Math.sin(plane.heading) * 54;
    cam.y = plane.y + 15; cam.z = plane.z + Math.cos(plane.heading) * 54;
    cam.yaw = plane.heading; cam.pitch = -0.06; cam.roll = 0.03;
  } else if (name === 'win') {
    plane.x = 0; plane.y = terrainHeight(0, 60) + 2.2; plane.z = 60;
    plane.heading = 0; plane.speed = 12; plane.throttle = 0.1; plane.gear = true;
    S.started = true; S.finished = true; S.raceTime = 291.6;
    S.ringsHit = 12; S.bestCombo = 7; S.score = 21450;
    S.ringState = RINGS.map(() => 'hit'); S.ringIndex = RINGS.length;
    S.result = { win: true, grade: 'BUTTER', sink: 0.8, bonus: 2500, timeBonus: 1938 };
    S.screen = 'end';
    cam.x = -120; cam.y = plane.y + 42; cam.z = plane.z + 190;
    cam.yaw = 0.5; cam.pitch = -0.1; cam.roll = 0;
  }
  S.messageT = 3.6;
}

const params = new URLSearchParams(location.search);
if (params.get('shot')) applyShot(params.get('shot'));
else resetFlight();
requestAnimationFrame(frame);

// Test hooks for headless play-testing.
window.__aurelia = { S, plane, cam, startFlight, resetFlight, stepFlight, RINGS, terrainHeight };

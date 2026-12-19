// Aurelia Skyway — synthesized sound: prop engine, wind, ring chimes,
// warnings and a soft landing thump. No audio files, all WebAudio.

let ctx = null, master = null, engineOsc = null, engineGain = null;
let windSrc = null, windGain = null, muted = false;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
  } catch { return; }
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.5;
  master.connect(ctx.destination);

  // Prop engine: two detuned saws through a lowpass, pitch follows RPM.
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass'; filter.frequency.value = 420; filter.Q.value = 2;
  engineGain = ctx.createGain(); engineGain.gain.value = 0;
  engineOsc = ctx.createOscillator(); engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 55;
  const sub = ctx.createOscillator(); sub.type = 'triangle'; sub.frequency.value = 27.5;
  engineOsc.connect(filter); sub.connect(filter);
  filter.connect(engineGain); engineGain.connect(master);
  engineOsc.start(); sub.start();
  engineOsc._sub = sub; engineOsc._filter = filter;

  // Wind: looped filtered noise, gain follows airspeed.
  const len = ctx.sampleRate * 2;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  windSrc = ctx.createBufferSource(); windSrc.buffer = buf; windSrc.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 0.6;
  windGain = ctx.createGain(); windGain.gain.value = 0;
  windSrc.connect(bp); bp.connect(windGain); windGain.connect(master);
  windSrc.start();
}

export function setEngine(rpm01, speed01, running) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const f = 38 + rpm01 * 92;
  engineOsc.frequency.setTargetAtTime(f, t, 0.08);
  engineOsc._sub.frequency.setTargetAtTime(f / 2, t, 0.08);
  engineOsc._filter.frequency.setTargetAtTime(300 + rpm01 * 900, t, 0.1);
  engineGain.gain.setTargetAtTime(running ? 0.05 + rpm01 * 0.11 : 0, t, 0.12);
  windGain.gain.setTargetAtTime(Math.min(0.16, speed01 * speed01 * 0.2), t, 0.2);
}

function tone(freq, dur, type = 'sine', vol = 0.16, delay = 0, slideTo = null) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(master);
  o.start(t0); o.stop(t0 + dur + 0.05);
}

export const sfx = {
  ring(combo) { const base = 660 * Math.pow(1.059, Math.min(combo, 8)); tone(base, 0.35, 'sine', 0.18); tone(base * 1.5, 0.45, 'sine', 0.12, 0.07); },
  miss() { tone(220, 0.3, 'triangle', 0.12, 0, 160); },
  click() { tone(880, 0.06, 'square', 0.05); },
  gear() { tone(180, 0.18, 'triangle', 0.1, 0, 120); tone(320, 0.1, 'square', 0.05, 0.16); },
  stall() { tone(1175, 0.16, 'square', 0.06); },
  thump(hard) { tone(hard ? 70 : 95, 0.35, 'sine', hard ? 0.3 : 0.18, 0, 40); },
  fanfare() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.5, 'triangle', 0.16, i * 0.13)); },
  crash() { tone(160, 0.7, 'sawtooth', 0.2, 0, 38); },
};

export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.5;
  return muted;
}
export function isMuted() { return muted; }

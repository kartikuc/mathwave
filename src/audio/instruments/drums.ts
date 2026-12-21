/** Synthesized drum machine voices. All voices are one-shot and self-cleaning. */
import type { DrumKit, DrumPad, DrumVoice } from '../../state/types';
import { getNoise } from '../waves';
import { driveCurve } from './synth';

const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];

interface Ctx {
  ctx: BaseAudioContext;
  t: number;
  out: AudioNode;
  nodes: AudioNode[];
  sources: AudioScheduledSourceNode[];
  end: number;
}

function expEnv(p: AudioParam, t: number, peak: number, att: number, dec: number) {
  p.setValueAtTime(0.0001, t);
  p.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + att);
  p.exponentialRampToValueAtTime(0.0001, t + att + dec);
}

function gain(c: Ctx, v = 1) { const g = c.ctx.createGain(); g.gain.value = v; c.nodes.push(g); return g; }
function noise(c: Ctx, kind: 'white' | 'pink' = 'white') {
  const s = c.ctx.createBufferSource();
  s.buffer = getNoise(c.ctx, kind);
  s.loop = true;
  s.start(c.t, Math.random());
  c.sources.push(s); c.nodes.push(s);
  return s;
}
function osc(c: Ctx, type: OscillatorType, f: number) {
  const o = c.ctx.createOscillator();
  o.type = type; o.frequency.value = f;
  o.start(c.t);
  c.sources.push(o); c.nodes.push(o);
  return o;
}
function filt(c: Ctx, type: BiquadFilterType, f: number, q = 0.7) {
  const b = c.ctx.createBiquadFilter();
  b.type = type; b.frequency.value = f; b.Q.value = q;
  c.nodes.push(b);
  return b;
}

function metallic(c: Ctx, tune: number, dest: AudioNode) {
  const sum = gain(c, 0.18);
  for (const f of METAL) osc(c, 'square', f * tune).connect(sum);
  sum.connect(dest);
}

const VOICES: Record<DrumVoice, (c: Ctx, p: DrumPad, vel: number, r: number) => void> = {
  kick(c, p, vel, r) {
    const d = 0.45 * p.decay;
    const o = osc(c, 'sine', 160 * r);
    o.frequency.setValueAtTime(160 * r * (1 + p.tone), c.t);
    o.frequency.exponentialRampToValueAtTime(48 * r, c.t + 0.07);
    o.frequency.exponentialRampToValueAtTime(40 * r, c.t + d);
    const g = gain(c, 0);
    expEnv(g.gain, c.t, vel, 0.002, d);
    o.connect(g).connect(c.out);
    // click
    const n = noise(c);
    const hp = filt(c, 'highpass', 2500 + p.tone * 4000);
    const ng = gain(c, 0);
    expEnv(ng.gain, c.t, vel * 0.25 * (0.3 + p.tone), 0.001, 0.012);
    n.connect(hp).connect(ng).connect(c.out);
    c.end = c.t + d + 0.05;
  },
  snare(c, p, vel, r) {
    const d = 0.22 * p.decay;
    const o = osc(c, 'triangle', 190 * r);
    o.frequency.setValueAtTime(240 * r, c.t);
    o.frequency.exponentialRampToValueAtTime(180 * r, c.t + 0.05);
    const og = gain(c, 0);
    expEnv(og.gain, c.t, vel * 0.6, 0.001, 0.1 * p.decay);
    o.connect(og).connect(c.out);
    const n = noise(c);
    const hp = filt(c, 'highpass', 1200 + p.tone * 2500);
    const bp = filt(c, 'peaking', 5000, 1);
    bp.gain.value = 4;
    const ng = gain(c, 0);
    expEnv(ng.gain, c.t, vel * 0.8, 0.001, d);
    n.connect(hp).connect(bp).connect(ng).connect(c.out);
    c.end = c.t + d + 0.05;
  },
  clap(c, p, vel, r) {
    const n = noise(c);
    const bp = filt(c, 'bandpass', 1100 * r + p.tone * 800, 1.2);
    const g = gain(c, 0);
    const t = c.t;
    g.gain.setValueAtTime(0, t);
    for (let i = 0; i < 3; i++) {
      g.gain.setValueAtTime(vel, t + i * 0.011);
      g.gain.exponentialRampToValueAtTime(0.05, t + i * 0.011 + 0.009);
    }
    g.gain.setValueAtTime(vel * 0.9, t + 0.034);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.034 + 0.18 * p.decay);
    n.connect(bp).connect(g).connect(c.out);
    c.end = t + 0.25 * p.decay + 0.1;
  },
  chh(c, p, vel, r) {
    const d = 0.05 * p.decay;
    const bp = filt(c, 'bandpass', 10000, 0.8);
    const hp = filt(c, 'highpass', 7000 - p.tone * 2000);
    const g = gain(c, 0);
    expEnv(g.gain, c.t, vel * 0.7, 0.001, d);
    metallic(c, r, bp);
    const n = noise(c); const ng = gain(c, 0.3); n.connect(ng).connect(bp);
    bp.connect(hp).connect(g).connect(c.out);
    c.end = c.t + d + 0.05;
  },
  ohh(c, p, vel, r) {
    const d = 0.38 * p.decay;
    const bp = filt(c, 'bandpass', 10000, 0.8);
    const hp = filt(c, 'highpass', 7000 - p.tone * 2000);
    const g = gain(c, 0);
    expEnv(g.gain, c.t, vel * 0.6, 0.002, d);
    metallic(c, r, bp);
    const n = noise(c); const ng = gain(c, 0.3); n.connect(ng).connect(bp);
    bp.connect(hp).connect(g).connect(c.out);
    c.end = c.t + d + 0.05;
  },
  tomL(c, p, vel, r) { tom(c, p, vel, 95 * r); },
  tomM(c, p, vel, r) { tom(c, p, vel, 135 * r); },
  tomH(c, p, vel, r) { tom(c, p, vel, 185 * r); },
  crash(c, p, vel, r) {
    const d = 1.6 * p.decay;
    const hp = filt(c, 'highpass', 4000 + p.tone * 3000);
    const g = gain(c, 0);
    expEnv(g.gain, c.t, vel * 0.5, 0.003, d);
    metallic(c, r * 1.3, hp);
    const n = noise(c); const ng = gain(c, 0.6); n.connect(ng).connect(hp);
    hp.connect(g).connect(c.out);
    c.end = c.t + d + 0.05;
  },
  ride(c, p, vel, r) {
    const d = 1.2 * p.decay;
    const bp = filt(c, 'bandpass', 6000 + p.tone * 3000, 0.6);
    const g = gain(c, 0);
    expEnv(g.gain, c.t, vel * 0.45, 0.002, d);
    metallic(c, r * 1.7, bp);
    const ping = osc(c, 'sine', 3200 * r);
    const pg = gain(c, 0); expEnv(pg.gain, c.t, vel * 0.08, 0.001, 0.4);
    ping.connect(pg).connect(c.out);
    bp.connect(g).connect(c.out);
    c.end = c.t + d + 0.05;
  },
  rim(c, p, vel, r) {
    const o = osc(c, 'triangle', 1700 * r);
    const g = gain(c, 0); expEnv(g.gain, c.t, vel * 0.6, 0.0005, 0.03 * p.decay);
    const bp = filt(c, 'bandpass', 1700 * r, 3);
    o.connect(bp).connect(g).connect(c.out);
    c.end = c.t + 0.1;
  },
  cowbell(c, p, vel, r) {
    const d = 0.35 * p.decay;
    const bp = filt(c, 'bandpass', 800 * r, 2);
    const g = gain(c, 0); expEnv(g.gain, c.t, vel * 0.5, 0.001, d);
    const a = osc(c, 'square', 540 * r), b = osc(c, 'square', 800 * r);
    const m = gain(c, 0.5); a.connect(m); b.connect(m);
    m.connect(bp).connect(g).connect(c.out);
    c.end = c.t + d + 0.05;
  },
  shaker(c, p, vel, r) {
    const n = noise(c);
    const bp = filt(c, 'bandpass', 6500 * r + p.tone * 2000, 1.5);
    const g = gain(c, 0);
    g.gain.setValueAtTime(0.0001, c.t);
    g.gain.exponentialRampToValueAtTime(vel * 0.5, c.t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, c.t + 0.02 + 0.08 * p.decay);
    n.connect(bp).connect(g).connect(c.out);
    c.end = c.t + 0.15 * p.decay + 0.05;
  },
  conga(c, p, vel, r) {
    const o = osc(c, 'sine', 230 * r);
    o.frequency.setValueAtTime(300 * r, c.t);
    o.frequency.exponentialRampToValueAtTime(230 * r, c.t + 0.03);
    const g = gain(c, 0); expEnv(g.gain, c.t, vel * 0.8, 0.001, 0.22 * p.decay);
    o.connect(g).connect(c.out);
    c.end = c.t + 0.3 * p.decay;
  },
  clave(c, p, vel, r) {
    const o = osc(c, 'sine', 2500 * r);
    const g = gain(c, 0); expEnv(g.gain, c.t, vel * 0.6, 0.0005, 0.05 * p.decay);
    o.connect(g).connect(c.out);
    c.end = c.t + 0.1;
  },
  tamb(c, p, vel, r) {
    const d = 0.18 * p.decay;
    const hp = filt(c, 'highpass', 8000);
    const g = gain(c, 0); expEnv(g.gain, c.t, vel * 0.5, 0.002, d);
    metallic(c, r * 2.2, hp);
    const n = noise(c); const ng = gain(c, 0.5); n.connect(ng).connect(hp);
    hp.connect(g).connect(c.out);
    c.end = c.t + d + 0.05;
  },
};

function tom(c: Ctx, p: DrumPad, vel: number, f: number) {
  const d = 0.4 * p.decay;
  const o = osc(c, 'sine', f);
  o.frequency.setValueAtTime(f * 1.6, c.t);
  o.frequency.exponentialRampToValueAtTime(f, c.t + 0.06);
  const g = gain(c, 0); expEnv(g.gain, c.t, vel * 0.9, 0.001, d);
  o.connect(g).connect(c.out);
  const n = noise(c, 'pink'); const lp = filt(c, 'lowpass', 3000 + p.tone * 3000);
  const ng = gain(c, 0); expEnv(ng.gain, c.t, vel * 0.15, 0.001, 0.05);
  n.connect(lp).connect(ng).connect(c.out);
  c.end = c.t + d + 0.05;
}

/** Trigger a drum pad. Returns time when the sound has ended. */
export function playDrum(ctx: BaseAudioContext, dest: AudioNode, kit: DrumKit, pad: DrumPad, time: number, vel: number): number {
  const nodes: AudioNode[] = [];
  const pan = ctx.createStereoPanner();
  pan.pan.value = pad.pan;
  const lvl = ctx.createGain();
  lvl.gain.value = pad.level;
  nodes.push(pan, lvl);
  let out: AudioNode = lvl;
  if (kit.character > 0.02) {
    const ws = ctx.createWaveShaper();
    ws.curve = driveCurve(kit.character);
    nodes.push(ws);
    ws.connect(lvl);
    out = ws;
  }
  lvl.connect(pan).connect(dest);
  const c: Ctx = { ctx, t: time, out, nodes, sources: [], end: time + 1 };
  const r = Math.pow(2, pad.tune / 12);
  VOICES[pad.voice](c, pad, Math.max(0.05, Math.min(1, vel)), r);
  for (const s of c.sources) s.stop(c.end);
  if (c.sources[0]) c.sources[0].onended = () => nodes.forEach((n) => { try { n.disconnect(); } catch { /* */ } });
  return c.end;
}

export const DRUM_VOICE_NAMES: Record<DrumVoice, string> = {
  kick: 'Kick', snare: 'Snare', clap: 'Clap', chh: 'Closed Hat', ohh: 'Open Hat',
  tomL: 'Low Tom', tomM: 'Mid Tom', tomH: 'High Tom', crash: 'Crash', ride: 'Ride',
  rim: 'Rimshot', cowbell: 'Cowbell', shaker: 'Shaker', conga: 'Conga', clave: 'Clave', tamb: 'Tambourine',
};

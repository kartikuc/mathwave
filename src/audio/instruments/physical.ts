/**
 * Physical-modelling style instruments rendered per pitch into cached buffers.
 * - Strings (guitars, basses, harp, sitar): extended Karplus–Strong with
 *   allpass fractional-delay tuning, pluck-position comb and T60-based loop gain.
 * - Piano: additive synthesis of inharmonic partials (f_k = k·f·√(1+Bk²)),
 *   two detuned strings per note, two-stage decay and a hammer thump.
 * - Marimba / music box: tuned-bar modal synthesis.
 */
import type { PhysModel, PhysParams } from '../../state/types';
import { midiToFreq } from '../../util/music';
import { driveCurve } from './synth';
import type { PlayOpts, Voice } from './voice';

type Renderer = (f: number, sr: number, p: PhysParams, midi: number) => Float32Array;

function ks(f: number, sr: number, opt: { t60: number; bright: number; pos: number; len: number; soft: number; buzz?: number }): Float32Array {
  const len = Math.floor(opt.len * sr);
  const out = new Float32Array(len);
  const period = sr / f;
  // loop filter (2-point average weighted by brightness) adds ~0.5 sample delay
  const N = Math.max(2, Math.floor(period - 0.5));
  const frac = period - 0.5 - N;
  const C = (1 - frac) / (1 + frac); // allpass coefficient for fractional delay
  const buf = new Float32Array(N + 2);
  // excitation: noise, low-passed by `soft`, with pluck position comb
  let lp = 0;
  const exc = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = Math.random() * 2 - 1;
    lp += (x - lp) * (1 - opt.soft);
    exc[i] = lp;
  }
  const pd = Math.max(1, Math.floor(N * opt.pos));
  for (let i = 0; i < N; i++) buf[i] = exc[i] - (i >= pd ? exc[i - pd] : 0);
  let mean = 0; for (let i = 0; i < N; i++) mean += buf[i]; mean /= N;
  let pk = 0; for (let i = 0; i < N; i++) { buf[i] -= mean; pk = Math.max(pk, Math.abs(buf[i])); }
  if (pk > 0) for (let i = 0; i < N; i++) buf[i] /= pk;

  const g = Math.pow(10, -3 / (f * Math.max(0.05, opt.t60)));
  const S = 0.5 - 0.45 * opt.bright; // 0.05 bright .. 0.5 dark
  let idx = 0, prev = 0, apX = 0, apY = 0;
  for (let n = 0; n < len; n++) {
    const cur = buf[idx];
    let y = g * ((1 - S) * cur + S * prev);
    prev = cur;
    // allpass fractional delay
    const ap = C * y + apX - C * apY;
    apX = y; apY = ap;
    y = ap;
    if (opt.buzz) { const th = 0.15; if (y > th) y = th + (y - th) * (1 - opt.buzz); }
    buf[idx] = y;
    out[n] = cur;
    idx = idx + 1 >= N ? 0 : idx + 1;
  }
  return out;
}

function additive(f: number, sr: number, len: number, partials: { ratio: number; amp: number; t60: number; t60fast?: number }[], detune = 0, strings = 1): Float32Array {
  const n = Math.floor(len * sr);
  const out = new Float32Array(n);
  const nyq = sr / 2 - 500;
  for (let s = 0; s < strings; s++) {
    const det = strings === 1 ? 1 : Math.pow(2, ((s / (strings - 1)) * 2 - 1) * detune / 1200);
    for (const p of partials) {
      const pf = f * p.ratio * det;
      if (pf >= nyq) continue;
      const w = (2 * Math.PI * pf) / sr;
      // sin via rotation recurrence (fast)
      const cw = Math.cos(w), sw = Math.sin(w);
      let re = Math.cos(Math.random() * 6.28), im = Math.sin(Math.random() * 6.28);
      const dSlow = Math.pow(10, -3 / (p.t60 * sr));
      const dFast = p.t60fast ? Math.pow(10, -3 / (p.t60fast * sr)) : dSlow;
      let aS = p.amp * 0.5 / strings, aF = p.t60fast ? p.amp * 0.5 / strings : 0;
      if (!p.t60fast) aS *= 2;
      for (let i = 0; i < n; i++) {
        const nr = re * cw - im * sw;
        im = re * sw + im * cw;
        re = nr;
        out[i] += im * (aS + aF);
        aS *= dSlow; aF *= dFast;
        if (aS + aF < 1e-5) break;
      }
    }
  }
  return out;
}

function normalizeFade(d: Float32Array, target = 0.9) {
  let pk = 0;
  for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i]));
  const g = pk > 0 ? target / pk : 1;
  const fade = Math.min(2000, d.length >> 3);
  for (let i = 0; i < d.length; i++) {
    let v = d[i] * g;
    const fromEnd = d.length - 1 - i;
    if (fromEnd < fade) v *= fromEnd / fade;
    d[i] = v;
  }
  return d;
}

const RENDER: Record<PhysModel, Renderer> = {
  acousticGuitar: (f, sr, p) => ks(f, sr, { t60: 3.5 * p.decay, bright: 0.45 + p.brightness * 0.5, pos: 0.18, len: Math.min(5, 3.5 * p.decay + 0.5), soft: 0.2 }),
  electricGuitar: (f, sr, p) => ks(f, sr, { t60: 6 * p.decay, bright: 0.6 + p.brightness * 0.4, pos: 0.12, len: Math.min(7, 5 * p.decay + 0.5), soft: 0.05 }),
  bassGuitar: (f, sr, p) => ks(f, sr, { t60: 3.5 * p.decay, bright: 0.15 + p.brightness * 0.5, pos: 0.25, len: Math.min(5, 3 * p.decay + 0.5), soft: 0.55 }),
  pluckedBass: (f, sr, p) => ks(f, sr, { t60: 1.4 * p.decay, bright: 0.5 + p.brightness * 0.5, pos: 0.1, len: Math.min(3, 1.6 * p.decay + 0.3), soft: 0.1 }),
  harp: (f, sr, p) => ks(f, sr, { t60: 5 * p.decay, bright: 0.3 + p.brightness * 0.4, pos: 0.5, len: Math.min(6, 4 * p.decay + 0.5), soft: 0.45 }),
  sitar: (f, sr, p) => ks(f, sr, { t60: 4 * p.decay, bright: 0.85 + p.brightness * 0.15, pos: 0.08, len: Math.min(6, 4 * p.decay), soft: 0.0, buzz: 0.6 }),
  piano: (f, sr, p, midi) => {
    const B = 0.00008 * Math.pow(2, (midi - 40) / 18); // inharmonicity grows with pitch
    const base = Math.max(0.6, 6 * Math.pow(0.5, (midi - 40) / 18)) * p.decay;
    const parts = [];
    const maxK = Math.min(28, Math.floor((sr / 2 - 500) / f));
    for (let k = 1; k <= maxK; k++) {
      const ratio = k * Math.sqrt(1 + B * k * k);
      const hammer = Math.exp(-k * (0.35 - p.brightness * 0.25)) * (1 + 0.6 * Math.sin(k * 0.9)); // strike-position comb-ish
      parts.push({ ratio, amp: Math.abs(hammer) / Math.pow(k, 0.6), t60: base / Math.pow(k, 0.55), t60fast: base / Math.pow(k, 0.55) / 6 });
    }
    const len = Math.min(6, base + 0.4);
    const d = additive(f, sr, len, parts, 1.2, 2);
    // hammer thump
    const th = Math.floor(0.03 * sr);
    let lp = 0;
    for (let i = 0; i < th && i < d.length; i++) {
      lp += ((Math.random() * 2 - 1) - lp) * 0.08;
      d[i] += lp * 0.4 * (1 - i / th);
    }
    return d;
  },
  marimba: (f, sr, p) => {
    const d = additive(f, sr, Math.min(3, 1.4 * p.decay + 0.2), [
      { ratio: 1, amp: 1, t60: 1.2 * p.decay },
      { ratio: 3.93, amp: 0.35 * (0.4 + p.brightness), t60: 0.35 * p.decay },
      { ratio: 9.24, amp: 0.12 * p.brightness, t60: 0.12 * p.decay },
    ]);
    const n = Math.floor(0.004 * sr);
    for (let i = 0; i < n; i++) d[i] += (Math.random() * 2 - 1) * 0.3 * (1 - i / n) * p.brightness;
    return d;
  },
  musicBox: (f, sr, p) => additive(f, sr, Math.min(5, 3 * p.decay), [
    { ratio: 1, amp: 1, t60: 2.8 * p.decay },
    { ratio: 2.76, amp: 0.4 * (0.4 + p.brightness), t60: 1.2 * p.decay },
    { ratio: 5.4, amp: 0.25 * p.brightness, t60: 0.5 * p.decay },
    { ratio: 8.93, amp: 0.1 * p.brightness, t60: 0.25 * p.decay },
  ]),
};

const cache = new Map<string, Float32Array>();
const bufCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

function key(model: PhysModel, p: PhysParams, midi: number, sr: number) {
  return `${model}|${midi}|${p.brightness.toFixed(2)}|${p.decay.toFixed(2)}|${sr}`;
}

export function renderPhysData(model: PhysModel, p: PhysParams, midi: number, sr: number): Float32Array {
  const k = key(model, p, midi, sr);
  let d = cache.get(k);
  if (!d) {
    d = normalizeFade(RENDER[model](midiToFreq(midi), sr, p, midi));
    if (cache.size > 400) cache.clear();
    cache.set(k, d);
  }
  return d;
}

export function isPhysCached(model: PhysModel, p: PhysParams, midi: number, sr: number) {
  return cache.has(key(model, p, midi, sr));
}

function getBuffer(ctx: BaseAudioContext, model: PhysModel, p: PhysParams, midi: number): AudioBuffer {
  let m = bufCache.get(ctx);
  if (!m) { m = new Map(); bufCache.set(ctx, m); }
  const k = key(model, p, midi, ctx.sampleRate);
  let b = m.get(k);
  if (!b) {
    const d = renderPhysData(model, p, midi, ctx.sampleRate);
    b = ctx.createBuffer(1, d.length, ctx.sampleRate);
    b.copyToChannel(d as Float32Array<ArrayBuffer>, 0);
    if (m.size > 400) m.clear();
    m.set(k, b);
  }
  return b;
}

const RELEASE: Record<PhysModel, number> = {
  piano: 0.25, acousticGuitar: 0.15, electricGuitar: 0.12, bassGuitar: 0.1, pluckedBass: 0.08,
  harp: 0.6, marimba: 0.5, musicBox: 0.8, sitar: 0.3,
};

export function playPhysVoice(ctx: BaseAudioContext, dest: AudioNode, model: PhysModel, p: PhysParams, o: PlayOpts): Voice {
  const midi = Math.round(o.midi);
  const buf = getBuffer(ctx, model, p, midi);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const nodes: AudioNode[] = [src];
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = Math.min(18000, 800 + Math.pow(o.vel, 1.5) * 16000 * (0.4 + p.brightness));
  lp.Q.value = 0.5;
  const g = ctx.createGain();
  const peak = (0.25 + 0.75 * o.vel) * p.gain;
  g.gain.value = peak;
  nodes.push(lp, g);
  src.connect(lp);
  let last: AudioNode = lp;
  if (p.body > 0.01) {
    const b1 = ctx.createBiquadFilter(); b1.type = 'peaking'; b1.frequency.value = 110; b1.Q.value = 1.5; b1.gain.value = p.body * 8;
    const b2 = ctx.createBiquadFilter(); b2.type = 'peaking'; b2.frequency.value = 240; b2.Q.value = 1.2; b2.gain.value = p.body * 5;
    last.connect(b1); b1.connect(b2); last = b2; nodes.push(b1, b2);
  }
  if (p.drive > 0.01) {
    const pre = ctx.createGain(); pre.gain.value = 1 + p.drive * 6;
    const ws = ctx.createWaveShaper(); ws.curve = driveCurve(p.drive); ws.oversample = '2x';
    const post = ctx.createGain(); post.gain.value = 0.6;
    last.connect(pre); pre.connect(ws); ws.connect(post); last = post; nodes.push(pre, ws, post);
  }
  last.connect(g);
  g.connect(dest);
  const t = o.time;
  src.start(t);
  const rel = RELEASE[model];
  let end = t + buf.duration;
  const doRelease = (time: number) => {
    if (time >= end) return;
    g.gain.setValueAtTime(peak, time);
    g.gain.setTargetAtTime(0, time, rel / 4);
    end = Math.min(end, time + rel * 1.4);
    src.stop(end + 0.02);
  };
  if (o.dur !== undefined) doRelease(t + o.dur);
  src.onended = () => nodes.forEach((n) => { try { n.disconnect(); } catch { /* */ } });
  let released = o.dur !== undefined;
  const v: Voice = {
    midi: o.midi,
    startTime: t,
    endTime: end,
    release(time) { if (released) return; released = true; doRelease(time); v.endTime = end; },
    kill(time) { g.gain.cancelScheduledValues(time); g.gain.setTargetAtTime(0, time, 0.008); src.stop(time + 0.05); v.endTime = time + 0.05; },
  };
  return v;
}

export const PHYS_NAMES: Record<PhysModel, string> = {
  piano: 'Acoustic Piano', acousticGuitar: 'Acoustic Guitar', electricGuitar: 'Electric Guitar',
  bassGuitar: 'Electric Bass (finger)', pluckedBass: 'Plucked Bass (pick)', harp: 'Harp / Plucked Strings',
  marimba: 'Marimba', musicBox: 'Music Box', sitar: 'Sitar',
};

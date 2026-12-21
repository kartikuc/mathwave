/**
 * Waveform construction: everything that becomes a PeriodicWave or a
 * pre-rendered buffer. All results are cached per AudioContext.
 *
 * Key technique: any single-cycle shape (built-in, equation, hard-synced) is
 * sampled, FFT'd into Fourier coefficients and handed to createPeriodicWave.
 * The browser then plays it band-limited (alias-free) at any pitch.
 */
import { compile, tryCompile } from '../math/parser';
import type { MathWaveDef, OscParams, SpectralDef } from '../state/types';

// ---------------- FFT (radix-2, in place) ----------------
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = i + k + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

const CYCLE_N = 4096;
const MAX_HARM = 1024;

/** Convert one cycle of samples into PeriodicWave coefficient arrays. */
export function cycleToCoeffs(samples: Float32Array | Float64Array, maxHarm = MAX_HARM) {
  const n = samples.length;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = samples[i];
  fft(re, im);
  const H = Math.min(maxHarm, n / 2 - 1);
  const real = new Float32Array(H + 1), imag = new Float32Array(H + 1);
  for (let k = 1; k <= H; k++) {
    real[k] = (2 * re[k]) / n;
    imag[k] = (-2 * im[k]) / n;
  }
  return { real, imag };
}

/** Magnitude spectrum (first `bins` harmonics) of one cycle — for visualizations. */
export function harmonicMagnitudes(samples: Float32Array, bins = 32): number[] {
  const { real, imag } = cycleToCoeffs(samples, bins);
  const out: number[] = [];
  for (let k = 1; k <= bins; k++) out.push(Math.hypot(real[k] ?? 0, imag[k] ?? 0));
  return out;
}

// ---------------- basic shapes (phase p in [0,1)) ----------------
export function basicShape(wave: string, pw = 0.5): (p: number) => number {
  switch (wave) {
    case 'sine': return (p) => Math.sin(2 * Math.PI * p);
    case 'square': return (p) => (p < 0.5 ? 1 : -1);
    case 'pulse': return (p) => (p < pw ? 1 : -1);
    case 'sawtooth': return (p) => 2 * ((p + 0.5) % 1) - 1;
    case 'triangle': return (p) => 1 - 4 * Math.abs(((p + 0.25) % 1) - 0.5);
    default: return (p) => Math.sin(2 * Math.PI * p);
  }
}

/** Sample one cycle of an equation f(x), x ∈ [0, 2π). Normalized, DC-removed. */
export function sampleMathCycle(def: MathWaveDef, n = CYCLE_N): Float32Array {
  const out = new Float32Array(n);
  const ce = tryCompile(def.expr, ['x', 't'], def.params);
  if (!ce) return out;
  const ph = def.phase * 2 * Math.PI;
  let mean = 0;
  for (let i = 0; i < n; i++) {
    const v = ce.eval2((i / n) * 2 * Math.PI + ph, 0) + def.offset;
    out[i] = isFinite(v) ? v : 0;
    mean += out[i];
  }
  mean /= n;
  let peak = 0;
  for (let i = 0; i < n; i++) { out[i] -= mean; peak = Math.max(peak, Math.abs(out[i])); }
  if (def.normalize && peak > 1e-9) for (let i = 0; i < n; i++) out[i] /= peak;
  else for (let i = 0; i < n; i++) out[i] = Math.max(-1, Math.min(1, out[i]));
  return out;
}

/** Fourier synthesis coefficients from amplitude/phase equations of n. */
export function spectralCoeffs(def: SpectralDef) {
  const count = Math.max(1, Math.min(512, Math.floor(def.count)));
  const real = new Float32Array(count + 1), imag = new Float32Array(count + 1);
  const a = tryCompile(def.ampExpr, ['n'], def.params);
  const p = tryCompile(def.phaseExpr || '0', ['n'], def.params);
  if (!a) return { real, imag };
  for (let n = 1; n <= count; n++) {
    let amp = a.eval1(n);
    if (!isFinite(amp)) amp = 0;
    if (n <= def.manual.length) amp *= def.manual[n - 1];
    let ph = p ? p.eval1(n) : 0;
    if (!isFinite(ph)) ph = 0;
    real[n] = amp * Math.sin(ph);
    imag[n] = amp * Math.cos(ph);
  }
  return { real, imag };
}

/** Render a time-domain cycle from coefficients (for plotting). */
export function coeffsToCycle(real: Float32Array, imag: Float32Array, n = 512): Float32Array {
  const out = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const x = (i / n) * 2 * Math.PI;
    let v = 0;
    for (let k = 1; k < real.length; k++) v += real[k] * Math.cos(k * x) + imag[k] * Math.sin(k * x);
    out[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  if (peak > 1e-9) for (let i = 0; i < n; i++) out[i] /= peak;
  return out;
}

/** Single-cycle shape function for an oscillator (used for sync & displays). */
export function oscShapeSamples(osc: OscParams, n = CYCLE_N): Float32Array {
  if (osc.wave === 'math' && osc.math) return sampleMathCycle({ ...osc.math, phase: 0 }, n);
  if (osc.wave === 'spectral' && osc.spectral) {
    const c = spectralCoeffs(osc.spectral);
    return coeffsToCycle(c.real, c.imag, n);
  }
  if (osc.wave === 'additive') {
    const h = osc.harmonics ?? [1];
    const real = new Float32Array(h.length + 1), imag = new Float32Array(h.length + 1);
    h.forEach((v, i) => (imag[i + 1] = v));
    return coeffsToCycle(real, imag, n);
  }
  const f = basicShape(osc.wave, osc.pw);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = f(i / n);
  return out;
}

// ---------------- PeriodicWave cache ----------------
const waveCache = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>();
function cacheFor(ctx: BaseAudioContext) {
  let m = waveCache.get(ctx);
  if (!m) { m = new Map(); waveCache.set(ctx, m); }
  return m;
}

function waveKey(osc: OscParams, syncRatio: number) {
  const parts: unknown[] = [osc.wave, osc.phase.toFixed(3), osc.pw.toFixed(3), syncRatio.toFixed(3)];
  if (osc.wave === 'math') parts.push(JSON.stringify(osc.math));
  if (osc.wave === 'spectral') parts.push(JSON.stringify(osc.spectral));
  if (osc.wave === 'additive') parts.push(JSON.stringify(osc.harmonics));
  return parts.join('|');
}

/**
 * Get the PeriodicWave for an oscillator. `syncRatio` > 0 means hard-sync:
 * the slave shape at frequency ratio r restarted every master period. That
 * composite is itself periodic at the master frequency, so we can build it
 * exactly as a PeriodicWave played at the master's frequency.
 */
export function getPeriodicWave(ctx: BaseAudioContext, osc: OscParams, syncRatio = 0): PeriodicWave {
  const cache = cacheFor(ctx);
  const key = waveKey(osc, syncRatio);
  const hit = cache.get(key);
  if (hit) return hit;
  let real: Float32Array, imag: Float32Array;
  let disableNormalization = false;

  if (syncRatio > 0) {
    const shape = oscShapeSamples(osc, CYCLE_N);
    const comp = new Float32Array(CYCLE_N);
    for (let i = 0; i < CYCLE_N; i++) {
      const p = ((i / CYCLE_N) * syncRatio + osc.phase) % 1;
      comp[i] = shape[Math.floor(p * CYCLE_N) % CYCLE_N];
    }
    ({ real, imag } = cycleToCoeffs(comp));
  } else if (osc.wave === 'spectral' && osc.spectral) {
    ({ real, imag } = spectralCoeffs(osc.spectral));
    // apply phase shift: rotate each harmonic by k*phase
    if (osc.phase) rotate(real, imag, osc.phase);
  } else if (osc.wave === 'additive') {
    const h = osc.harmonics ?? [1];
    real = new Float32Array(h.length + 1);
    imag = new Float32Array(h.length + 1);
    h.forEach((v, i) => (imag[i + 1] = v));
    if (osc.phase) rotate(real, imag, osc.phase);
  } else if (osc.wave === 'math' && osc.math) {
    const s = sampleMathCycle({ ...osc.math, phase: osc.math.phase + osc.phase });
    ({ real, imag } = cycleToCoeffs(s));
    disableNormalization = !osc.math.normalize;
  } else {
    const f = basicShape(osc.wave, osc.pw);
    const s = new Float32Array(CYCLE_N);
    for (let i = 0; i < CYCLE_N; i++) s[i] = f((i / CYCLE_N + osc.phase) % 1);
    ({ real, imag } = cycleToCoeffs(s, osc.wave === 'sine' ? 2 : MAX_HARM));
  }
  const w = ctx.createPeriodicWave(real, imag, { disableNormalization });
  if (cache.size > 300) cache.clear();
  cache.set(key, w);
  return w;
}

function rotate(real: Float32Array, imag: Float32Array, phase: number) {
  for (let k = 1; k < real.length; k++) {
    const a = 2 * Math.PI * k * phase;
    const c = Math.cos(a), s = Math.sin(a);
    const r = real[k], i = imag[k];
    // shift x -> x + 2πφ
    real[k] = r * c + i * s;
    imag[k] = i * c - r * s;
  }
}

// ---------------- Rendered math buffers (one-shot & evolve) ----------------
const bufCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

function finishBuffer(data: Float32Array, normalize: boolean) {
  let peak = 0, mean = 0;
  for (let i = 0; i < data.length; i++) { if (!isFinite(data[i])) data[i] = 0; mean += data[i]; }
  mean /= data.length || 1;
  for (let i = 0; i < data.length; i++) { data[i] -= mean; peak = Math.max(peak, Math.abs(data[i])); }
  if (normalize && peak > 1e-9) for (let i = 0; i < data.length; i++) data[i] = (data[i] / peak) * 0.95;
  else for (let i = 0; i < data.length; i++) data[i] = Math.max(-1, Math.min(1, data[i]));
  // tiny fades to avoid clicks
  const f = Math.min(64, data.length >> 2);
  for (let i = 0; i < f; i++) { data[i] *= i / f; data[data.length - 1 - i] *= i / f; }
}

/** One-shot: x sweeps [xMin, xMax] over def.duration seconds (rendered at C4). */
export function renderOneshotData(def: MathWaveDef, sr: number): Float32Array {
  const len = Math.max(64, Math.floor(Math.min(def.duration, 20) * sr));
  const data = new Float32Array(len);
  const ce = tryCompile(def.expr, ['x', 't'], def.params);
  if (!ce) return data;
  const ph = def.phase * (def.xMax - def.xMin);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const x = def.xMin + (def.xMax - def.xMin) * (i / len) + ph;
    data[i] = ce.eval2(x, t) + def.offset;
  }
  finishBuffer(data, def.normalize);
  return data;
}

/** Evolve: x = 2π·f·t (phase at the note's pitch), t = seconds. */
export function renderEvolveData(def: MathWaveDef, freq: number, sr: number, duration?: number): Float32Array {
  const len = Math.max(64, Math.floor(Math.min(duration ?? def.duration, 20) * sr));
  const data = new Float32Array(len);
  const ce = tryCompile(def.expr, ['x', 't'], def.params);
  if (!ce) return data;
  const w = 2 * Math.PI * freq;
  const ph = def.phase * 2 * Math.PI;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    data[i] = ce.eval2(w * t + ph, t) + def.offset;
  }
  finishBuffer(data, def.normalize);
  return data;
}

export function getMathBuffer(ctx: BaseAudioContext, def: MathWaveDef, midi: number): AudioBuffer {
  let m = bufCache.get(ctx);
  if (!m) { m = new Map(); bufCache.set(ctx, m); }
  const pitchKey = def.mode === 'evolve' ? Math.round(midi) : 0;
  const key = JSON.stringify(def) + '|' + pitchKey;
  const hit = m.get(key);
  if (hit) return hit;
  const sr = ctx.sampleRate;
  const data = def.mode === 'evolve'
    ? renderEvolveData(def, 440 * Math.pow(2, (Math.round(midi) - 69) / 12), sr)
    : renderOneshotData(def, sr);
  const buf = ctx.createBuffer(1, data.length, sr);
  buf.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
  if (m.size > 200) m.clear();
  m.set(key, buf);
  return buf;
}

// ---------------- noise ----------------
const noiseCache = new WeakMap<BaseAudioContext, { white: AudioBuffer; pink: AudioBuffer }>();
export function getNoise(ctx: BaseAudioContext, kind: 'white' | 'pink'): AudioBuffer {
  let n = noiseCache.get(ctx);
  if (!n) {
    const len = ctx.sampleRate * 2;
    const white = ctx.createBuffer(1, len, ctx.sampleRate);
    const pink = ctx.createBuffer(1, len, ctx.sampleRate);
    const w = white.getChannelData(0), p = pink.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const x = Math.random() * 2 - 1;
      w[i] = x;
      // Paul Kellet's refined pink filter
      b0 = 0.99886 * b0 + x * 0.0555179;
      b1 = 0.99332 * b1 + x * 0.0750759;
      b2 = 0.969 * b2 + x * 0.153852;
      b3 = 0.8665 * b3 + x * 0.3104856;
      b4 = 0.55 * b4 + x * 0.5329522;
      b5 = -0.7616 * b5 - x * 0.016898;
      p[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11;
      b6 = x * 0.115926;
    }
    n = { white, pink };
    noiseCache.set(ctx, n);
  }
  return n[kind];
}

/** Precompute a control curve from an equation of t for setValueCurveAtTime. */
export function mathModCurve(expr: string, params: Record<string, number>, rate: number, seconds: number, cps = 200): Float32Array | null {
  const ce = tryCompile(expr, ['t'], params);
  if (!ce) return null;
  const n = Math.max(2, Math.floor(seconds * cps));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = ce.eval1((i / cps) * rate);
    out[i] = isFinite(v) ? Math.max(-4, Math.min(4, v)) : 0;
  }
  return out;
}

export { compile };

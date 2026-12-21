/** Mathematical → musical mappings (Math Synth modes B, D, E). */
import { tryCompile } from './parser';
import { scaleNotes } from '../util/music';
import type { Note } from '../state/types';
import { uid } from '../util/id';

// ---------------- Mode B: graph → melody ----------------
export interface MelodyOpts {
  expr: string;
  params: Record<string, number>;
  xMin: number;
  xMax: number;
  steps: number;        // number of notes sampled
  stepBeats: number;    // note spacing (beats)
  root: number;
  scale: string;
  lowNote: number;
  highNote: number;
  yMin?: number;        // fixed y range (else auto)
  yMax?: number;
  slopeToVelocity: boolean;
  curvatureToTimbre: boolean;
  mergeRepeats: boolean;
  restBelow?: number;   // y below this → rest (normalized 0..1), undefined = never
  gate: number;         // note length as fraction of step (0.1..1)
}

export interface MelodyResult {
  notes: Note[];
  samples: { x: number; y: number; midi: number | null; vel: number; timbre: number }[];
  yLo: number;
  yHi: number;
  error?: string;
}

export function graphToMelody(o: MelodyOpts): MelodyResult {
  const ce = tryCompile(o.expr, ['x'], o.params);
  if (!ce) return { notes: [], samples: [], yLo: 0, yHi: 1, error: 'Invalid expression' };
  const n = Math.max(1, Math.min(512, Math.floor(o.steps)));
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = o.xMin + ((o.xMax - o.xMin) * i) / Math.max(1, n - 1);
    let y = ce.eval1(x);
    if (!isFinite(y)) y = NaN;
    xs.push(x); ys.push(y);
  }
  const finite = ys.filter((y) => isFinite(y));
  let yLo = o.yMin ?? Math.min(...finite);
  let yHi = o.yMax ?? Math.max(...finite);
  if (!finite.length) { yLo = -1; yHi = 1; }
  if (yHi - yLo < 1e-9) { yHi = yLo + 1; yLo -= 0; }
  const pool = scaleNotes(o.lowNote, o.highNote, o.root, o.scale);
  if (!pool.length) pool.push(60);
  const h = (o.xMax - o.xMin) / Math.max(1, n - 1);
  // slope and curvature, normalized by their maxima
  const slope = ys.map((_, i) => {
    const a = ys[Math.max(0, i - 1)], b = ys[Math.min(n - 1, i + 1)];
    return (b - a) / (2 * h || 1);
  });
  const curv = ys.map((_, i) => {
    const a = ys[Math.max(0, i - 1)], b = ys[i], c = ys[Math.min(n - 1, i + 1)];
    return (a - 2 * b + c) / ((h * h) || 1);
  });
  const maxS = Math.max(1e-9, ...slope.filter(isFinite).map(Math.abs));
  const maxC = Math.max(1e-9, ...curv.filter(isFinite).map(Math.abs));

  const samples: MelodyResult['samples'] = [];
  const notes: Note[] = [];
  let prev: Note | null = null;
  for (let i = 0; i < n; i++) {
    const y = ys[i];
    if (!isFinite(y)) { samples.push({ x: xs[i], y, midi: null, vel: 0, timbre: 0.5 }); prev = null; continue; }
    const norm = Math.max(0, Math.min(1, (y - yLo) / (yHi - yLo)));
    const vel = o.slopeToVelocity ? 0.45 + 0.55 * Math.min(1, Math.abs(slope[i]) / maxS) : 0.8;
    const timbre = o.curvatureToTimbre ? 0.5 + 0.5 * Math.max(-1, Math.min(1, curv[i] / maxC)) : 0.5;
    if (o.restBelow !== undefined && norm < o.restBelow) { samples.push({ x: xs[i], y, midi: null, vel, timbre }); prev = null; continue; }
    const midi = pool[Math.min(pool.length - 1, Math.round(norm * (pool.length - 1)))];
    samples.push({ x: xs[i], y, midi, vel, timbre });
    const start = i * o.stepBeats;
    if (o.mergeRepeats && prev && prev.pitch === midi) {
      prev.dur = start + o.stepBeats * o.gate - prev.start;
      continue;
    }
    const note: Note = { id: uid('n'), pitch: midi, start, dur: o.stepBeats * o.gate, vel, timbre: o.curvatureToTimbre ? timbre : undefined };
    notes.push(note);
    prev = note;
  }
  return { notes, samples, yLo, yHi };
}

// ---------------- simple JS synthesis helpers for rendered modes ----------------
const TWO_PI = Math.PI * 2;
function shape(wave: string, ph: number): number {
  const p = ph - Math.floor(ph);
  switch (wave) {
    case 'square': return p < 0.5 ? 0.7 : -0.7;
    case 'sawtooth': return (2 * p - 1) * 0.7;
    case 'triangle': return 1 - 4 * Math.abs(p - 0.5);
    default: return Math.sin(TWO_PI * p);
  }
}

export type ParamTarget = 'pitch' | 'volume' | 'pan' | 'cutoff' | 'none';
export interface MapRange { target: ParamTarget; lo: number; hi: number } // lo/hi: pitch midi, cutoff Hz, others 0..1 / -1..1

// ---------------- Mode D: parametric curves ----------------
export interface ParametricOpts {
  xExpr: string; yExpr: string; zExpr: string;
  params: Record<string, number>;
  tMin: number; tMax: number;
  duration: number;
  wave: string;
  mapX: MapRange; mapY: MapRange; mapZ: MapRange;
  quantize: { root: number; scale: string } | null;
}

export interface ParametricResult {
  pts: { x: number; y: number; z: number }[];
  bounds: { x: [number, number]; y: [number, number]; z: [number, number] };
  error?: string;
}

export function sampleParametric(o: ParametricOpts, count = 600): ParametricResult {
  const fx = tryCompile(o.xExpr, ['t'], o.params), fy = tryCompile(o.yExpr, ['t'], o.params);
  const fz = o.zExpr.trim() ? tryCompile(o.zExpr, ['t'], o.params) : null;
  const pts: { x: number; y: number; z: number }[] = [];
  if (!fx || !fy) return { pts, bounds: { x: [-1, 1], y: [-1, 1], z: [0, 1] }, error: 'Invalid x(t) or y(t)' };
  const b = { x: [Infinity, -Infinity] as [number, number], y: [Infinity, -Infinity] as [number, number], z: [Infinity, -Infinity] as [number, number] };
  for (let i = 0; i < count; i++) {
    const t = o.tMin + ((o.tMax - o.tMin) * i) / (count - 1);
    const p = { x: fx.eval1(t), y: fy.eval1(t), z: fz ? fz.eval1(t) : 0 };
    if (![p.x, p.y, p.z].every(isFinite)) continue;
    pts.push(p);
    b.x = [Math.min(b.x[0], p.x), Math.max(b.x[1], p.x)];
    b.y = [Math.min(b.y[0], p.y), Math.max(b.y[1], p.y)];
    b.z = [Math.min(b.z[0], p.z), Math.max(b.z[1], p.z)];
  }
  for (const k of ['x', 'y', 'z'] as const) if (!(b[k][1] > b[k][0])) b[k] = [b[k][0] - 1 || -1, (b[k][0] || 0) + 1];
  return { pts, bounds: b };
}

function quantizeMidi(m: number, q: { root: number; scale: string } | null) {
  if (!q) return m;
  const pool = scaleNotes(Math.floor(m) - 12, Math.ceil(m) + 12, q.root, q.scale);
  let best = pool[0] ?? m;
  for (const p of pool) if (Math.abs(p - m) < Math.abs(best - m)) best = p;
  return best;
}

/**
 * Render the parametric trajectory to stereo audio: each coordinate drives
 * one synth parameter (pitch / volume / pan / cutoff) continuously.
 */
export function renderParametric(o: ParametricOpts, sr: number): { channels: Float32Array[]; error?: string } {
  const res = sampleParametric(o, 2000);
  const len = Math.floor(Math.min(30, Math.max(0.1, o.duration)) * sr);
  const L = new Float32Array(len), R = new Float32Array(len);
  if (res.error) return { channels: [L, R], error: res.error };
  const fx = tryCompile(o.xExpr, ['t'], o.params)!, fy = tryCompile(o.yExpr, ['t'], o.params)!;
  const fz = o.zExpr.trim() ? tryCompile(o.zExpr, ['t'], o.params) : null;
  const ctrlEvery = 32;
  let pitch = 60, vol = 0.8, pan = 0, cutoff = 18000;
  let ph = 0, lp1 = 0, lp2 = 0;
  const apply = (m: MapRange, v: number, range: [number, number]) => {
    const n = (v - range[0]) / (range[1] - range[0] || 1);
    const val = m.lo + (m.hi - m.lo) * Math.max(0, Math.min(1, n));
    switch (m.target) {
      case 'pitch': pitch = quantizeMidi(val, o.quantize); break;
      case 'volume': vol = Math.max(0, Math.min(1, val)); break;
      case 'pan': pan = Math.max(-1, Math.min(1, val)); break;
      case 'cutoff': cutoff = Math.max(40, Math.min(18000, val)); break;
    }
  };
  let smVol = vol, smPan = pan, freq = 261.6;
  let a = 0.2;
  for (let i = 0; i < len; i++) {
    if (i % ctrlEvery === 0) {
      const t = o.tMin + ((o.tMax - o.tMin) * i) / len;
      apply(o.mapX, fx.eval1(t), res.bounds.x);
      apply(o.mapY, fy.eval1(t), res.bounds.y);
      if (fz) apply(o.mapZ, fz.eval1(t), res.bounds.z);
      freq = 440 * Math.pow(2, (pitch - 69) / 12);
      a = 1 - Math.exp((-TWO_PI * cutoff) / sr);
    }
    smVol += (vol - smVol) * 0.002;
    smPan += (pan - smPan) * 0.002;
    ph += freq / sr;
    if (ph > 1) ph -= 1;
    let s = shape(o.wave, ph);
    lp1 += (s - lp1) * a; lp2 += (lp1 - lp2) * a;
    s = lp2 * smVol;
    const env = Math.min(1, i / (0.01 * sr), (len - i) / (0.02 * sr));
    const ang = ((smPan + 1) / 2) * (Math.PI / 2);
    L[i] = s * Math.cos(ang) * env * 0.8;
    R[i] = s * Math.sin(ang) * env * 0.8;
  }
  return { channels: [L, R] };
}

/** Parametric → discrete melody: x/y mapped to pitch & velocity at fixed steps. */
export function parametricToNotes(o: ParametricOpts, steps: number, stepBeats: number): Note[] {
  const res = sampleParametric(o, steps);
  const notes: Note[] = [];
  const pitchMap = [o.mapX, o.mapY, o.mapZ].find((m) => m.target === 'pitch') ?? { target: 'pitch', lo: 48, hi: 84 };
  const pitchKey = pitchMap === o.mapX ? 'x' : pitchMap === o.mapY ? 'y' : 'z';
  const volMap = [o.mapX, o.mapY, o.mapZ].find((m) => m.target === 'volume');
  const volKey = volMap === o.mapX ? 'x' : volMap === o.mapY ? 'y' : 'z';
  res.pts.forEach((p, i) => {
    const pn = (p[pitchKey] - res.bounds[pitchKey][0]) / (res.bounds[pitchKey][1] - res.bounds[pitchKey][0] || 1);
    const midi = Math.round(quantizeMidi(pitchMap.lo + (pitchMap.hi - pitchMap.lo) * pn, o.quantize ?? { root: 0, scale: 'chromatic' }));
    let vel = 0.8;
    if (volMap) vel = 0.3 + 0.7 * ((p[volKey] - res.bounds[volKey][0]) / (res.bounds[volKey][1] - res.bounds[volKey][0] || 1));
    notes.push({ id: uid('n'), pitch: midi, start: i * stepBeats, dur: stepBeats * 0.9, vel });
  });
  return notes;
}

// ---------------- Mode E: data sonification ----------------
export interface DataSet { headers: string[]; rows: number[][] }

export function parseCSV(text: string): DataSet {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!lines.length) return { headers: [], rows: [] };
  const sep = lines[0].includes('\t') ? '\t' : lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const split = (l: string) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
  const first = split(lines[0]);
  const hasHeader = first.some((c) => c !== '' && isNaN(Number(c)));
  const headers = hasHeader ? first : first.map((_, i) => `col${i + 1}`);
  const rows: number[][] = [];
  for (const l of lines.slice(hasHeader ? 1 : 0)) {
    const cells = split(l).map((c) => {
      const v = Number(c);
      if (!isNaN(v) && c !== '') return v;
      const d = Date.parse(c); // allow dates
      return isNaN(d) ? NaN : d;
    });
    if (cells.some((c) => isFinite(c))) rows.push(cells);
  }
  return { headers, rows };
}

export interface DataMapOpts {
  pitchCol: number; ampCol: number; timbreCol: number; panCol: number; // -1 = none
  lowNote: number; highNote: number; root: number; scale: string;
  stepBeats: number;
}

function colRange(d: DataSet, c: number): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const r of d.rows) { const v = r[c]; if (isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
  if (!(hi > lo)) hi = lo + 1;
  return [lo, hi];
}
const nrm = (v: number, r: [number, number]) => (isFinite(v) ? (v - r[0]) / (r[1] - r[0]) : 0.5);

export function dataToNotes(d: DataSet, o: DataMapOpts): Note[] {
  if (o.pitchCol < 0 || !d.rows.length) return [];
  const pool = scaleNotes(o.lowNote, o.highNote, o.root, o.scale);
  const pr = colRange(d, o.pitchCol);
  const ar = o.ampCol >= 0 ? colRange(d, o.ampCol) : null;
  const tr = o.timbreCol >= 0 ? colRange(d, o.timbreCol) : null;
  return d.rows.slice(0, 1024).flatMap((r, i) => {
    if (!isFinite(r[o.pitchCol])) return [];
    const midi = pool[Math.round(nrm(r[o.pitchCol], pr) * (pool.length - 1))] ?? 60;
    return [{
      id: uid('n'), pitch: midi, start: i * o.stepBeats, dur: o.stepBeats * 0.9,
      vel: ar ? 0.25 + 0.75 * nrm(r[o.ampCol], ar) : 0.8,
      timbre: tr ? nrm(r[o.timbreCol], tr) : undefined,
    }];
  });
}

/** Render data rows as plucked/sustained tones with per-row pitch, amp, brightness and pan. */
export function renderData(d: DataSet, o: DataMapOpts, bpm: number, sr: number, wave = 'triangle'): Float32Array[] {
  const notes = dataToNotes(d, o);
  const spb = 60 / bpm;
  const total = notes.length * o.stepBeats * spb + 1;
  const len = Math.floor(Math.min(120, total) * sr);
  const L = new Float32Array(len), R = new Float32Array(len);
  const panR = o.panCol >= 0 ? colRange(d, o.panCol) : null;
  const rows = d.rows.filter((r) => isFinite(r[o.pitchCol]));
  notes.forEach((n, i) => {
    const start = Math.floor(n.start * spb * sr);
    const nlen = Math.floor(Math.min(n.dur * spb + 0.25, 4) * sr);
    const f = 440 * Math.pow(2, (n.pitch - 69) / 12);
    const bright = n.timbre ?? 0.5;
    const cutoff = 300 + bright * bright * 8000;
    const a = 1 - Math.exp((-TWO_PI * cutoff) / sr);
    const pan = panR ? nrm(rows[i]?.[o.panCol], panR) * 2 - 1 : 0;
    const ang = ((pan + 1) / 2) * (Math.PI / 2);
    const gl = Math.cos(ang) * n.vel * 0.5, gr = Math.sin(ang) * n.vel * 0.5;
    let ph = 0, lp = 0;
    const rel = Math.floor(n.dur * spb * sr);
    for (let k = 0; k < nlen && start + k < len; k++) {
      ph += f / sr;
      const s = shape(wave, ph);
      lp += (s - lp) * a;
      const env = Math.min(1, k / (0.005 * sr)) * (k < rel ? Math.exp(-k / sr * 1.5) : Math.exp(-rel / sr * 1.5) * Math.exp(-(k - rel) / (0.06 * sr)));
      L[start + k] += lp * env * gl;
      R[start + k] += lp * env * gr;
    }
  });
  let pk = 0;
  for (let i = 0; i < len; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
  if (pk > 0.95) for (let i = 0; i < len; i++) { L[i] *= 0.95 / pk; R[i] *= 0.95 / pk; }
  return [L, R];
}

export const SAMPLE_CSV = `month,temperature,rainfall,sunshine,wind
Jan,-3.2,48,120,5.1
Feb,-1.5,42,135,4.8
Mar,3.8,55,170,4.6
Apr,9.6,70,195,4.2
May,15.2,85,240,3.8
Jun,20.4,96,270,3.4
Jul,23.1,90,290,3.2
Aug,22.4,88,260,3.3
Sep,18.0,75,210,3.6
Oct,11.3,65,165,4.1
Nov,4.8,60,115,4.7
Dec,-0.9,52,100,5.0
Jan,-2.6,47,125,5.2
Feb,-0.4,44,140,4.9
Mar,5.1,58,180,4.4
Apr,10.9,73,200,4.0`;

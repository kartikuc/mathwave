import type {
  DrumKit, DrumPad, DrumVoice, EffectSlot, EffectType, InstrumentDef, MathWaveDef, OscParams,
  PhysModel, PhysParams, SpectralDef, SynthPatch,
} from './types';
import { defaultParams } from '../audio/effects';
import { uid, deepClone } from '../util/id';

// ---------------- builders ----------------
export function osc(p: Partial<OscParams> = {}): OscParams {
  return {
    enabled: true, wave: 'sawtooth', octave: 0, semi: 0, fine: 0, detune: 0, unison: 1,
    level: 0.8, phase: 0, pw: 0.5, sync: false, fm: 0, am: 0, fixedFreq: 0, ...p,
  };
}
const off = (p: Partial<OscParams> = {}) => osc({ enabled: false, ...p });

export function mathDef(p: Partial<MathWaveDef> = {}): MathWaveDef {
  return { expr: 'sin(x)', params: {}, mode: 'cycle', xMin: 0, xMax: 2 * Math.PI, duration: 1.5, phase: 0, offset: 0, normalize: true, ...p };
}
export function spectralDef(p: Partial<SpectralDef> = {}): SpectralDef {
  return { ampExpr: '1/n', phaseExpr: '0', count: 32, params: {}, manual: new Array(16).fill(1), ...p };
}

export function patch(p: Partial<SynthPatch> & { name: string }): SynthPatch {
  return {
    oscs: [osc(), off({ wave: 'square' }), off({ wave: 'sine', octave: -1 })],
    filter: { enabled: true, type: 'lowpass', cutoff: 4000, resonance: 1, envAmount: 0, drive: 0, keyTrack: 0.3, slope: 12 },
    ampEnv: { a: 0.005, d: 0.3, s: 0.7, r: 0.3 },
    filterEnv: { a: 0.005, d: 0.3, s: 0.3, r: 0.3 },
    pitchEnv: { a: 0, d: 0.1, s: 0, r: 0.1, amount: 0 },
    lfos: [{ wave: 'sine', rate: 5, sync: false, delay: 0 }, { wave: 'triangle', rate: 0.3, sync: false, delay: 0 }],
    mods: [],
    mathMods: [],
    gain: 0.8, glide: 0, velSens: 0.6, polyphony: 12,
    ...p,
  };
}
const mod = (source: SynthPatch['mods'][0]['source'], dest: SynthPatch['mods'][0]['dest'], amount: number) => ({ id: uid('m'), source, dest, amount });

// ---------------- synth presets ----------------
export const SYNTH_PRESETS: { id: string; name: string; category: string; patch: SynthPatch }[] = [
  {
    id: 'analog-bass', name: 'Analog Bass', category: 'Bass', patch: patch({
      name: 'Analog Bass',
      oscs: [osc({ wave: 'sawtooth', octave: -1 }), osc({ wave: 'square', octave: -1, fine: 7, level: 0.5 }), osc({ wave: 'sine', octave: -2, level: 0.6 })],
      filter: { enabled: true, type: 'lowpass', cutoff: 380, resonance: 4, envAmount: 2.8, drive: 0.3, keyTrack: 0.4, slope: 24 },
      ampEnv: { a: 0.003, d: 0.4, s: 0.6, r: 0.12 },
      filterEnv: { a: 0.002, d: 0.22, s: 0.15, r: 0.15 },
      polyphony: 4,
    }),
  },
  {
    id: 'sub-bass', name: 'Deep Sub Bass', category: 'Bass', patch: patch({
      name: 'Deep Sub Bass',
      oscs: [osc({ wave: 'sine', octave: -1, level: 1 }), osc({ wave: 'triangle', octave: -1, level: 0.25 }), off()],
      filter: { enabled: true, type: 'lowpass', cutoff: 250, resonance: 0.7, envAmount: 0, drive: 0.15, keyTrack: 0, slope: 12 },
      ampEnv: { a: 0.006, d: 0.2, s: 0.95, r: 0.15 },
      polyphony: 2, gain: 0.95,
    }),
  },
  {
    id: 'synth-bass', name: 'Synth Bass (Reese)', category: 'Bass', patch: patch({
      name: 'Synth Bass',
      oscs: [osc({ wave: 'sawtooth', octave: -1, unison: 2, detune: 14 }), osc({ wave: 'sawtooth', octave: -1, fine: -9, level: 0.6 }), osc({ wave: 'sine', octave: -2, level: 0.7 })],
      filter: { enabled: true, type: 'lowpass', cutoff: 700, resonance: 2, envAmount: 1.2, drive: 0.4, keyTrack: 0.3, slope: 24 },
      ampEnv: { a: 0.004, d: 0.3, s: 0.85, r: 0.1 },
      filterEnv: { a: 0.01, d: 0.4, s: 0.3, r: 0.2 },
      mods: [mod('lfo2', 'cutoff', 0.08)],
      polyphony: 3,
    }),
  },
  {
    id: 'warm-lead', name: 'Warm Lead', category: 'Lead', patch: patch({
      name: 'Warm Lead',
      oscs: [osc({ wave: 'sawtooth', level: 0.7 }), osc({ wave: 'square', fine: 8, level: 0.45, pw: 0.4 }), osc({ wave: 'triangle', octave: 1, level: 0.2 })],
      filter: { enabled: true, type: 'lowpass', cutoff: 1800, resonance: 2.5, envAmount: 1.5, drive: 0.2, keyTrack: 0.5, slope: 12 },
      ampEnv: { a: 0.02, d: 0.3, s: 0.8, r: 0.35 },
      filterEnv: { a: 0.03, d: 0.5, s: 0.4, r: 0.4 },
      lfos: [{ wave: 'sine', rate: 5.5, sync: false, delay: 0.35 }, { wave: 'triangle', rate: 0.3, sync: false, delay: 0 }],
      mods: [mod('lfo1', 'pitch', 0.012)],
      glide: 0.05, polyphony: 6,
    }),
  },
  {
    id: 'square-lead', name: 'Square Lead', category: 'Lead', patch: patch({
      name: 'Square Lead',
      oscs: [osc({ wave: 'pulse', pw: 0.35, level: 0.7 }), osc({ wave: 'pulse', pw: 0.5, octave: -1, level: 0.35, fine: 5 }), off()],
      filter: { enabled: true, type: 'lowpass', cutoff: 3200, resonance: 1.5, envAmount: 1, drive: 0, keyTrack: 0.5, slope: 12 },
      ampEnv: { a: 0.005, d: 0.2, s: 0.75, r: 0.2 },
      lfos: [{ wave: 'sine', rate: 6, sync: false, delay: 0.25 }, { wave: 'triangle', rate: 0.3, sync: false, delay: 0 }],
      mods: [mod('lfo1', 'pitch', 0.01)], polyphony: 6,
    }),
  },
  {
    id: 'supersaw', name: 'Supersaw Lead', category: 'Lead', patch: patch({
      name: 'Supersaw',
      oscs: [osc({ wave: 'sawtooth', unison: 3, detune: 22, level: 0.7 }), osc({ wave: 'sawtooth', unison: 3, detune: 14, octave: 1, level: 0.35 }), off()],
      filter: { enabled: true, type: 'lowpass', cutoff: 5000, resonance: 1, envAmount: 0.5, drive: 0, keyTrack: 0.3, slope: 12 },
      ampEnv: { a: 0.01, d: 0.4, s: 0.8, r: 0.4 }, polyphony: 8, gain: 0.7,
    }),
  },
  {
    id: 'ambient-pad', name: 'Ambient Pad', category: 'Pad', patch: patch({
      name: 'Ambient Pad',
      oscs: [osc({ wave: 'sawtooth', unison: 3, detune: 18, level: 0.55 }), osc({ wave: 'triangle', octave: 1, level: 0.35, unison: 2, detune: 10 }), osc({ wave: 'sine', octave: -1, level: 0.3 })],
      filter: { enabled: true, type: 'lowpass', cutoff: 1400, resonance: 1.5, envAmount: 0.8, drive: 0, keyTrack: 0.2, slope: 12 },
      ampEnv: { a: 1.2, d: 1.5, s: 0.8, r: 2.2 },
      filterEnv: { a: 2, d: 2, s: 0.5, r: 2 },
      lfos: [{ wave: 'sine', rate: 0.15, sync: false, delay: 0 }, { wave: 'triangle', rate: 0.07, sync: false, delay: 0 }],
      mods: [mod('lfo1', 'cutoff', 0.12), mod('lfo2', 'pan', 0.4)],
      polyphony: 10, gain: 0.7, velSens: 0.2,
    }),
  },
  {
    id: 'pluck', name: 'Pluck', category: 'Keys', patch: patch({
      name: 'Pluck',
      oscs: [osc({ wave: 'sawtooth', level: 0.7 }), osc({ wave: 'square', octave: 1, level: 0.25 }), off()],
      filter: { enabled: true, type: 'lowpass', cutoff: 500, resonance: 3, envAmount: 4, drive: 0, keyTrack: 0.6, slope: 12 },
      ampEnv: { a: 0.002, d: 0.35, s: 0, r: 0.3 },
      filterEnv: { a: 0.001, d: 0.18, s: 0, r: 0.2 },
      polyphony: 12,
    }),
  },
  {
    id: 'bell', name: 'FM Bell', category: 'Keys', patch: patch({
      name: 'FM Bell',
      oscs: [osc({ wave: 'sine', semi: 0, octave: 1, fine: 0, level: 0, }), osc({ wave: 'sine', fm: 0.45, level: 0.9 }), osc({ wave: 'sine', octave: 2, semi: 7, level: 0.12 })],
      filter: { enabled: false, type: 'lowpass', cutoff: 12000, resonance: 0.7, envAmount: 0, drive: 0, keyTrack: 0, slope: 12 },
      ampEnv: { a: 0.002, d: 2.5, s: 0, r: 1.8 },
      filterEnv: { a: 0.001, d: 1.2, s: 0, r: 0.5 },
      mods: [mod('filterEnv', 'fm', 0.6)],
      polyphony: 12, gain: 0.7,
    }),
  },
  {
    id: 'epiano', name: 'Electric Piano', category: 'Keys', patch: patch({
      name: 'Electric Piano',
      oscs: [osc({ wave: 'sine', octave: 0, level: 0 }), osc({ wave: 'sine', fm: 0.12, level: 0.85 }), osc({ wave: 'sine', octave: 2, level: 0.06 })],
      filter: { enabled: true, type: 'lowpass', cutoff: 6000, resonance: 0.7, envAmount: 0, drive: 0.1, keyTrack: 0, slope: 12 },
      ampEnv: { a: 0.002, d: 1.8, s: 0.25, r: 0.45 },
      filterEnv: { a: 0.001, d: 0.6, s: 0.05, r: 0.3 },
      lfos: [{ wave: 'sine', rate: 4.5, sync: false, delay: 0 }, { wave: 'triangle', rate: 0.3, sync: false, delay: 0 }],
      mods: [mod('filterEnv', 'fm', 0.5), mod('velocity', 'fm', 0.25), mod('lfo1', 'amp', 0.12)],
      polyphony: 12, velSens: 0.75,
    }),
  },
  {
    id: 'organ', name: 'Drawbar Organ', category: 'Keys', patch: patch({
      name: 'Drawbar Organ',
      oscs: [osc({ wave: 'additive', harmonics: [1, 0.8, 0.6, 0.5, 0, 0.4, 0, 0.3, 0, 0, 0, 0.15, 0, 0, 0, 0.1], level: 0.85 }), off(), off()],
      filter: { enabled: false, type: 'lowpass', cutoff: 12000, resonance: 0.7, envAmount: 0, drive: 0, keyTrack: 0, slope: 12 },
      ampEnv: { a: 0.008, d: 0.1, s: 1, r: 0.06 },
      lfos: [{ wave: 'sine', rate: 6.5, sync: false, delay: 0 }, { wave: 'triangle', rate: 0.3, sync: false, delay: 0 }],
      mods: [mod('lfo1', 'pitch', 0.004), mod('lfo1', 'amp', 0.08)],
      polyphony: 12, velSens: 0, gain: 0.6,
    }),
  },
  {
    id: 'synth-keys', name: 'Synth Keys', category: 'Keys', patch: patch({
      name: 'Synth Keys',
      oscs: [osc({ wave: 'square', level: 0.5, pw: 0.5 }), osc({ wave: 'sawtooth', fine: 6, level: 0.4 }), osc({ wave: 'sine', octave: -1, level: 0.3 })],
      filter: { enabled: true, type: 'lowpass', cutoff: 1500, resonance: 1.5, envAmount: 2, drive: 0, keyTrack: 0.5, slope: 12 },
      ampEnv: { a: 0.004, d: 0.8, s: 0.4, r: 0.35 },
      filterEnv: { a: 0.002, d: 0.5, s: 0.2, r: 0.3 }, polyphony: 12,
    }),
  },
  {
    id: 'strings', name: 'Synth Strings', category: 'Orchestral', patch: patch({
      name: 'Synth Strings',
      oscs: [osc({ wave: 'sawtooth', unison: 3, detune: 12, level: 0.6 }), osc({ wave: 'sawtooth', octave: 1, unison: 2, detune: 8, level: 0.25 }), off()],
      filter: { enabled: true, type: 'lowpass', cutoff: 2600, resonance: 0.8, envAmount: 0.4, drive: 0, keyTrack: 0.4, slope: 12 },
      ampEnv: { a: 0.35, d: 0.5, s: 0.85, r: 0.7 },
      filterEnv: { a: 0.4, d: 1, s: 0.6, r: 0.6 },
      lfos: [{ wave: 'sine', rate: 5, sync: false, delay: 0.5 }, { wave: 'triangle', rate: 0.3, sync: false, delay: 0 }],
      mods: [mod('lfo1', 'pitch', 0.006)], polyphony: 12, velSens: 0.3, gain: 0.75,
    }),
  },
  {
    id: 'brass', name: 'Synth Brass', category: 'Orchestral', patch: patch({
      name: 'Synth Brass',
      oscs: [osc({ wave: 'sawtooth', level: 0.7 }), osc({ wave: 'sawtooth', fine: -7, level: 0.6 }), osc({ wave: 'pulse', pw: 0.3, octave: -1, level: 0.25 })],
      filter: { enabled: true, type: 'lowpass', cutoff: 600, resonance: 1.2, envAmount: 2.4, drive: 0.2, keyTrack: 0.6, slope: 12 },
      ampEnv: { a: 0.05, d: 0.3, s: 0.8, r: 0.25 },
      filterEnv: { a: 0.08, d: 0.4, s: 0.55, r: 0.3 },
      pitchEnv: { a: 0, d: 0.06, s: 0, r: 0.1, amount: -0.6 },
      lfos: [{ wave: 'sine', rate: 5, sync: false, delay: 0.4 }, { wave: 'triangle', rate: 0.3, sync: false, delay: 0 }],
      mods: [mod('lfo1', 'pitch', 0.006)], polyphony: 8,
    }),
  },
  {
    id: 'flute', name: 'Flute', category: 'Orchestral', patch: patch({
      name: 'Flute',
      oscs: [osc({ wave: 'sine', level: 0.85 }), osc({ wave: 'triangle', octave: 1, level: 0.12 }), osc({ wave: 'pink', level: 0.12 })],
      filter: { enabled: true, type: 'lowpass', cutoff: 2500, resonance: 0.7, envAmount: 0.5, drive: 0, keyTrack: 0.8, slope: 12 },
      ampEnv: { a: 0.08, d: 0.2, s: 0.85, r: 0.2 },
      filterEnv: { a: 0.08, d: 0.3, s: 0.6, r: 0.2 },
      lfos: [{ wave: 'sine', rate: 5, sync: false, delay: 0.4 }, { wave: 'random', rate: 9, sync: false, delay: 0 }],
      mods: [mod('lfo1', 'pitch', 0.008), mod('lfo1', 'amp', 0.08)], polyphony: 6, velSens: 0.4,
    }),
  },
  {
    id: 'scifi', name: 'Sci-Fi Sweep', category: 'FX', patch: patch({
      name: 'Sci-Fi Sweep',
      oscs: [osc({ wave: 'sawtooth', level: 0.6 }), osc({ wave: 'square', sync: true, semi: 7, octave: 1, level: 0.6 }), osc({ wave: 'sine', octave: -1, level: 0.2 })],
      filter: { enabled: true, type: 'bandpass', cutoff: 1200, resonance: 8, envAmount: 0, drive: 0.4, keyTrack: 0.2, slope: 12 },
      ampEnv: { a: 0.05, d: 1, s: 0.8, r: 1.2 },
      lfos: [{ wave: 'sine', rate: 0.4, sync: false, delay: 0 }, { wave: 'random', rate: 7, sync: false, delay: 0 }],
      mods: [mod('lfo1', 'cutoff', 0.5), mod('lfo2', 'osc2pitch', 0.15)],
      mathMods: [{ id: uid('mm'), enabled: true, expr: 'sin(2pi*0.5*t)*exp(-0.2t)', params: {}, target: 'pitch', depth: 12, rate: 1 }],
      polyphony: 6, gain: 0.6,
    }),
  },
  {
    id: 'texture', name: 'Experimental Texture', category: 'FX', patch: patch({
      name: 'Experimental Texture',
      oscs: [osc({ wave: 'math', math: mathDef({ expr: 'sin(x + a*sin(3x))*tanh(2sin(x/2))', params: { a: 1.5 } }), level: 0.6, unison: 2, detune: 9 }), osc({ wave: 'pink', level: 0.15 }), osc({ wave: 'sine', fm: 0.3, octave: -1, semi: 5, level: 0.4 })],
      filter: { enabled: true, type: 'lowpass', cutoff: 1600, resonance: 5, envAmount: 0, drive: 0.2, keyTrack: 0.2, slope: 24 },
      ampEnv: { a: 0.6, d: 1, s: 0.7, r: 2.5 },
      lfos: [{ wave: 'random', rate: 3, sync: false, delay: 0 }, { wave: 'sine', rate: 0.11, sync: false, delay: 0 }],
      mods: [mod('lfo1', 'cutoff', 0.25), mod('lfo2', 'pan', 0.7)],
      mathMods: [{ id: uid('mm'), enabled: true, expr: 'logistic(floor(t*6), 3.9)*2 - 1', params: {}, target: 'cutoff', depth: 1.5, rate: 1 }],
      polyphony: 8, gain: 0.6,
    }),
  },
  {
    id: 'wobble', name: 'Wobble Bass', category: 'Bass', patch: patch({
      name: 'Wobble Bass',
      oscs: [osc({ wave: 'sawtooth', octave: -1, unison: 2, detune: 10 }), osc({ wave: 'square', octave: -1, level: 0.5 }), osc({ wave: 'sine', octave: -2, level: 0.7 })],
      filter: { enabled: true, type: 'lowpass', cutoff: 300, resonance: 6, envAmount: 0, drive: 0.5, keyTrack: 0.2, slope: 24 },
      ampEnv: { a: 0.005, d: 0.2, s: 0.9, r: 0.1 },
      lfos: [{ wave: 'sine', rate: 0.5, sync: true, delay: 0 }, { wave: 'triangle', rate: 0.3, sync: false, delay: 0 }],
      mods: [mod('lfo1', 'cutoff', 0.55)], polyphony: 2,
    }),
  },
];

// ---------------- drum kits ----------------
const PAD_LAYOUT: [DrumVoice, number][] = [
  ['kick', 36], ['snare', 38], ['clap', 39], ['chh', 42], ['ohh', 46], ['tomL', 41], ['tomM', 45], ['tomH', 48],
  ['crash', 49], ['ride', 51], ['rim', 37], ['cowbell', 56], ['shaker', 70], ['conga', 63], ['clave', 75], ['tamb', 54],
];
const PAD_NAMES: Record<DrumVoice, string> = {
  kick: 'Kick', snare: 'Snare', clap: 'Clap', chh: 'Closed Hat', ohh: 'Open Hat', tomL: 'Low Tom', tomM: 'Mid Tom',
  tomH: 'High Tom', crash: 'Crash', ride: 'Ride', rim: 'Rim', cowbell: 'Cowbell', shaker: 'Shaker', conga: 'Conga', clave: 'Clave', tamb: 'Tambourine',
};
const PAN: Partial<Record<DrumVoice, number>> = { chh: 0.25, ohh: 0.25, tomL: -0.35, tomM: 0, tomH: 0.35, crash: -0.3, ride: 0.3, shaker: 0.4, conga: -0.4, tamb: 0.3 };

export function drumKit(name: string, over: Partial<Record<DrumVoice, Partial<DrumPad>>> = {}, character = 0): DrumKit {
  const pads: DrumPad[] = PAD_LAYOUT.map(([voice, note]) => ({
    id: voice, voice, note, name: PAD_NAMES[voice], tune: 0, decay: 1, tone: 0.5,
    level: voice === 'crash' || voice === 'ride' ? 0.6 : voice === 'kick' ? 1 : 0.8, pan: PAN[voice] ?? 0,
    ...(over[voice] ?? {}),
  }));
  return { name, pads, character };
}

export const DRUM_KITS: { id: string; name: string; kit: DrumKit }[] = [
  { id: 'kit-classic', name: 'Classic Machine', kit: drumKit('Classic Machine') },
  { id: 'kit-808', name: 'Boom 808', kit: drumKit('Boom 808', { kick: { decay: 2.2, tone: 0.2, tune: -2 }, snare: { tone: 0.3 }, chh: { decay: 0.8 } }) },
  { id: 'kit-punchy', name: 'Punchy House', kit: drumKit('Punchy House', { kick: { decay: 0.8, tone: 0.8 }, clap: { decay: 1.3 }, ohh: { decay: 0.7 } }, 0.15) },
  { id: 'kit-lofi', name: 'Lo-Fi Dusty', kit: drumKit('Lo-Fi Dusty', { kick: { tone: 0.3, decay: 0.9 }, snare: { tune: -3, tone: 0.2 }, chh: { tone: 0.1 } }, 0.45) },
];

// ---------------- physical ----------------
export const physParams = (p: Partial<PhysParams> = {}): PhysParams => ({ brightness: 0.5, decay: 1, body: 0, drive: 0, gain: 0.9, ...p });

// ---------------- instrument library ----------------
export interface LibraryItem { id: string; name: string; category: string; make: () => InstrumentDef; tip?: string }

const phys = (id: string, name: string, category: string, model: PhysModel, p: Partial<PhysParams> = {}, tip?: string): LibraryItem =>
  ({ id, name, category, tip, make: () => ({ type: 'physical', model, name, params: physParams(p) }) });

export const LIBRARY: LibraryItem[] = [
  ...DRUM_KITS.map((k) => ({ id: k.id, name: k.name, category: 'Drums', make: (): InstrumentDef => ({ type: 'drums', kit: deepClone(k.kit) }) })),
  phys('bass-electric', 'Electric Bass', 'Bass', 'bassGuitar', { brightness: 0.4, body: 0.3 }, 'Finger-style bass guitar (physical model)'),
  phys('bass-pick', 'Plucked Bass', 'Bass', 'pluckedBass', { brightness: 0.6, drive: 0.1 }),
  ...SYNTH_PRESETS.map((s) => ({ id: s.id, name: s.name, category: s.category, make: (): InstrumentDef => ({ type: 'synth', patch: deepClone(s.patch) }) })),
  phys('piano', 'Acoustic Piano', 'Keys', 'piano', { brightness: 0.5 }, 'Additive piano with inharmonic partials'),
  phys('marimba', 'Marimba', 'Keys', 'marimba'),
  phys('musicbox', 'Music Box', 'Keys', 'musicBox', { brightness: 0.7 }),
  phys('guitar-ac', 'Acoustic Guitar', 'Guitar', 'acousticGuitar', { body: 0.6 }),
  phys('guitar-el', 'Electric Guitar (clean)', 'Guitar', 'electricGuitar', { brightness: 0.6 }),
  phys('guitar-od', 'Electric Guitar (overdrive)', 'Guitar', 'electricGuitar', { brightness: 0.7, drive: 0.55, decay: 1.3 }),
  phys('sitar', 'Sitar', 'Guitar', 'sitar'),
  phys('harp', 'Harp', 'Orchestral', 'harp'),
];

// ---------------- Math synth presets ----------------
export interface MathPreset { id: string; name: string; mode: 'A' | 'C'; tip: string; def?: Partial<MathWaveDef>; spectral?: Partial<SpectralDef> }

export const MATH_PRESETS: MathPreset[] = [
  { id: 'sine', name: 'Pure Sine', mode: 'A', tip: 'The fundamental building block of all sound', def: { expr: 'sin(x)' } },
  { id: 'harm3', name: 'Sine + 3rd harmonic', mode: 'A', tip: 'Adding an odd harmonic makes it hollow', def: { expr: 'sin(x) + a*sin(3x)', params: { a: 0.5 } } },
  { id: 'fourier-sq', name: 'Fourier Square (4 terms)', mode: 'A', tip: 'Partial Fourier series of a square wave', def: { expr: 'sin(x) + sin(3x)/3 + sin(5x)/5 + sin(7x)/7' } },
  { id: 'fourier-saw', name: 'Fourier Sawtooth', mode: 'C', tip: 'All harmonics with amplitude 1/n', spectral: { ampExpr: '1/n', phaseExpr: '0', count: 64 } },
  { id: 'fourier-tri', name: 'Fourier Triangle', mode: 'C', tip: 'Odd harmonics, amplitude 1/n², alternating sign', spectral: { ampExpr: 'mod(n,2)/(n^2)', phaseExpr: 'pi*mod((n-1)/2, 2)', count: 32 } },
  { id: 'spectral-bell', name: 'Spectral Formant', mode: 'C', tip: 'A gaussian bump in the spectrum ≈ vowel-like formant', spectral: { ampExpr: 'gauss(n - c, w)/sqrt(n)', phaseExpr: '0', count: 48, params: { c: 8, w: 3 } } },
  { id: 'square', name: 'Square Wave', mode: 'A', tip: 'Built-in square() function', def: { expr: 'square(x)' } },
  { id: 'saw', name: 'Sawtooth Wave', mode: 'A', tip: 'Built-in saw() function', def: { expr: 'saw(x)' } },
  { id: 'softsq', name: 'Soft Square (tanh)', mode: 'A', tip: 'tanh squashes a sine toward a square — raise k', def: { expr: 'tanh(k*sin(x))', params: { k: 4 } } },
  { id: 'ring', name: 'Ring Product', mode: 'A', tip: 'Multiplying sines creates sum & difference tones', def: { expr: 'sin(x) * cos(3*x)' } },
  { id: 'fm', name: 'Phase Modulation', mode: 'A', tip: 'Classic FM/PM timbre: change b for brightness', def: { expr: 'sin(x + b*sin(2x))', params: { b: 1.5 } } },
  { id: 'chirp-cycle', name: 'Chirp Cycle sin(x²)', mode: 'A', tip: 'Frequency rises within each cycle', def: { expr: 'sin(x*x)' } },
  { id: 'damped', name: 'Damped Oscillation', mode: 'A', tip: 'exp(-ax)·sin(bx) as a one-shot sound', def: { expr: 'exp(-a*x)*sin(b*x)', params: { a: 0.1, b: 10 }, mode: 'oneshot', xMin: 0, xMax: 60, duration: 1.5 } },
  { id: 'chirp', name: 'Chirp (rising sweep)', mode: 'A', tip: 'sin(x²) swept over time — a laser zap', def: { expr: 'sin(a*x*x)', params: { a: 1 }, mode: 'oneshot', xMin: 0, xMax: 120, duration: 1 } },
  { id: 'evolve-fm', name: 'Evolving FM Bell', mode: 'A', tip: 'x = phase, t = time: modulation index decays with t', def: { expr: 'sin(x + a*exp(-b*t)*sin(3.5x))', params: { a: 4, b: 3 }, mode: 'evolve', duration: 2.5 } },
  { id: 'evolve-pluck', name: 'Pluck from Equation', mode: 'A', tip: 'A saw that softens and fades with time', def: { expr: 'tanh(4exp(-3t)*saw(x))*exp(-2t)', mode: 'evolve', duration: 2 } },
  { id: 'noise', name: 'Noise Burst', mode: 'A', tip: 'rand() gives white noise; exp shapes the burst', def: { expr: 'rand()*exp(-a*t)', params: { a: 6 }, mode: 'evolve', duration: 1 } },
  { id: 'logistic', name: 'Logistic Map Chaos', mode: 'A', tip: 'Chaotic iterated map: r between 3.57 and 4 is chaos', def: { expr: '2*logistic(floor(x*k), r) - 1', params: { k: 6, r: 3.9 } } },
  { id: 'abs-sin', name: 'Rectified Sine |sin(x)|', mode: 'A', tip: 'Full-wave rectification doubles the pitch', def: { expr: '|sin(x)|' } },
  { id: 'sinc', name: 'Sinc Pulse', mode: 'A', tip: 'Band-limited pulse: sin(x)/x', def: { expr: 'sinc(a*(x - pi))', params: { a: 6 } } },
  { id: 'gauss-train', name: 'Gaussian Click', mode: 'A', tip: 'A narrow bell per cycle — buzzy pulse train', def: { expr: 'gauss(x - pi, w)', params: { w: 0.15 } } },
  { id: 'xsin', name: 'Growing x·sin(5x)', mode: 'A', tip: 'Asymmetric shape with rich harmonics', def: { expr: 'x*sin(5x)' } },
];

export const MELODY_PRESETS: { name: string; expr: string; xMin: number; xMax: number; tip: string }[] = [
  { name: 'Sine wave melody', expr: 'sin(x)', xMin: 0, xMax: 2 * Math.PI, tip: 'Smooth rise and fall' },
  { name: 'Two sines', expr: 'sin(x) + 0.5sin(3x)', xMin: 0, xMax: 4 * Math.PI, tip: 'A wavy melody with a hook' },
  { name: 'Damped spiral', expr: 'exp(-0.15x)*sin(2x)', xMin: 0, xMax: 16, tip: 'Melody that settles down' },
  { name: 'Parabola', expr: '-(x-4)^2', xMin: 0, xMax: 8, tip: 'Climb up then descend' },
  { name: 'Staircase', expr: 'floor(x) + 0.5sin(4x)', xMin: 0, xMax: 6, tip: 'Rising steps with ornaments' },
  { name: 'Chaos (logistic)', expr: 'logistic(floor(x*2), r)', xMin: 0, xMax: 16, tip: 'Unpredictable but repeatable' },
  { name: 'Smooth noise', expr: 'noise(x*1.5)', xMin: 0, xMax: 10, tip: 'Wandering, organic melody' },
  { name: 'Sawtooth arps', expr: 'saw(3x) + 0.3sin(x)', xMin: 0, xMax: 6.28, tip: 'Repeating rising arpeggios' },
  { name: 'Mandelbrot-ish |sin(x)·x|', expr: '|sin(x)*x|', xMin: 0, xMax: 12, tip: 'Growing bounces' },
];

// ---------------- effects ----------------
export function fx(type: EffectType, params: Record<string, number> = {}, enabled = true): EffectSlot {
  return { id: uid('fx'), type, enabled, params: { ...defaultParams(type), ...params } };
}

export const TRACK_COLORS = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#38d9a9', '#4dabf7', '#748ffc', '#b197fc', '#f783ac', '#e599f7', '#63e6be', '#a9e34b', '#ffc078', '#74c0fc', '#da77f2', '#ff8787'];

export function synthByName(id: string): SynthPatch {
  return deepClone((SYNTH_PRESETS.find((s) => s.id === id) ?? SYNTH_PRESETS[0]).patch);
}

export function mathLeadPatch(): SynthPatch {
  return patch({
    name: 'Math Lead: sin(x) + a·sin(3x)',
    oscs: [
      osc({ wave: 'math', math: mathDef({ expr: 'sin(x) + a*sin(3x) + b*sin(5x)', params: { a: 0.5, b: 0.25 } }), level: 0.8 }),
      osc({ wave: 'math', math: mathDef({ expr: 'tanh(3sin(x))' }), octave: -1, fine: 6, level: 0.3 }),
      off({ wave: 'sine' }),
    ],
    filter: { enabled: true, type: 'lowpass', cutoff: 2400, resonance: 2, envAmount: 1.2, drive: 0.1, keyTrack: 0.5, slope: 12 },
    ampEnv: { a: 0.01, d: 0.4, s: 0.6, r: 0.4 },
    filterEnv: { a: 0.01, d: 0.35, s: 0.3, r: 0.3 },
    lfos: [{ wave: 'sine', rate: 5.2, sync: false, delay: 0.3 }, { wave: 'triangle', rate: 0.3, sync: false, delay: 0 }],
    mods: [mod('lfo1', 'pitch', 0.01)],
    mathMods: [{ id: uid('mm'), enabled: true, expr: 'exp(-2t)', params: {}, target: 'cutoff', depth: 1.5, rate: 1 }],
    polyphony: 8, glide: 0.03,
  });
}

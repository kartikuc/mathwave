// ---------- Core data model for MathWave projects ----------

export type OscWave =
  | 'sine' | 'square' | 'sawtooth' | 'triangle' | 'pulse'
  | 'white' | 'pink'
  | 'math'      // equation-defined waveform (Math Synth Mode A)
  | 'spectral'  // equation-defined harmonic spectrum (Math Synth Mode C)
  | 'additive'; // drawbar harmonics

export type MathWaveMode = 'cycle' | 'oneshot' | 'evolve';

export interface MathWaveDef {
  expr: string;
  params: Record<string, number>;
  /** cycle: x ∈ [0,2π) is one period (wavetable).
   *  oneshot: x sweeps [xMin,xMax] over `duration` seconds (sample-like, pitch via playback rate).
   *  evolve: x = 2π·f·t (phase), t = seconds — rendered per note pitch, can evolve over time. */
  mode: MathWaveMode;
  xMin: number;
  xMax: number;
  duration: number;
  phase: number;   // 0..1 of a cycle (shifts x)
  offset: number;  // DC offset added before normalization
  normalize: boolean;
}

export interface SpectralDef {
  ampExpr: string;   // a(n), n = harmonic number 1..count
  phaseExpr: string; // p(n) radians
  count: number;
  params: Record<string, number>;
  manual: number[];  // per-harmonic multiplier (first 16), default 1
}

export interface OscParams {
  enabled: boolean;
  wave: OscWave;
  octave: number;   // -3..3
  semi: number;     // -12..12
  fine: number;     // cents -100..100
  detune: number;   // unison spread cents 0..50
  unison: number;   // 1..3 voices
  level: number;    // 0..1
  phase: number;    // 0..1
  pw: number;       // pulse width 0.05..0.95
  sync: boolean;    // hard-sync to osc 1 (osc 2/3)
  fm: number;       // FM depth from osc 1 (osc 2/3), 0..1  (index)
  am: number;       // ring/AM depth from osc 1, 0..1
  fixedFreq: number;// >0 → ignore keyboard pitch and play this frequency (Hz)
  math?: MathWaveDef;
  spectral?: SpectralDef;
  harmonics?: number[]; // additive drawbars, 0..1 each (up to 16)
}

export type FilterType = 'lowpass' | 'highpass' | 'bandpass' | 'notch';
export interface FilterParams {
  enabled: boolean;
  type: FilterType;
  cutoff: number;     // Hz
  resonance: number;  // Q 0.1..20
  envAmount: number;  // octaves -6..6
  drive: number;      // 0..1
  keyTrack: number;   // 0..1
  slope: 12 | 24;
}

export interface ADSR { a: number; d: number; s: number; r: number }
export interface PitchEnv extends ADSR { amount: number } // semitones

export type LfoWave = 'sine' | 'triangle' | 'square' | 'sawtooth' | 'random';
export interface LfoParams { wave: LfoWave; rate: number; sync: boolean; delay: number }

export type ModSource = 'lfo1' | 'lfo2' | 'filterEnv' | 'pitchEnv' | 'velocity' | 'osc3';
export type ModDest = 'pitch' | 'cutoff' | 'amp' | 'pan' | 'osc1pitch' | 'osc2pitch' | 'osc3pitch' | 'fm' | 'resonance';
export interface ModRoute { id: string; source: ModSource; dest: ModDest; amount: number } // -1..1

/** An equation of t (seconds since note-on) driving a synth parameter. */
export interface MathMod {
  id: string;
  enabled: boolean;
  expr: string;
  params: Record<string, number>;
  target: 'pitch' | 'cutoff' | 'amp' | 'pan' | 'fm';
  depth: number; // pitch: semitones, cutoff: octaves, amp: 0..1, pan: 0..1, fm: index
  rate: number;  // time scale multiplier
}

export interface SynthPatch {
  name: string;
  oscs: [OscParams, OscParams, OscParams];
  filter: FilterParams;
  ampEnv: ADSR;
  filterEnv: ADSR;
  pitchEnv: PitchEnv;
  lfos: [LfoParams, LfoParams];
  mods: ModRoute[];
  mathMods: MathMod[];
  gain: number;   // 0..1
  glide: number;  // seconds (mono legato portamento only for live play)
  velSens: number;// 0..1
  polyphony: number;
}

export type DrumVoice =
  | 'kick' | 'snare' | 'clap' | 'chh' | 'ohh' | 'tomL' | 'tomM' | 'tomH'
  | 'crash' | 'ride' | 'rim' | 'cowbell' | 'shaker' | 'conga' | 'clave' | 'tamb';
export interface DrumPad {
  id: string;
  voice: DrumVoice;
  name: string;
  note: number;
  tune: number;   // semitones -12..12
  decay: number;  // multiplier 0.2..3
  tone: number;   // 0..1 brightness
  level: number;  // 0..1
  pan: number;    // -1..1
}
export interface DrumKit { name: string; pads: DrumPad[]; character: number } // character 0 clean..1 dirty

export type PhysModel =
  | 'piano' | 'acousticGuitar' | 'electricGuitar' | 'bassGuitar' | 'pluckedBass'
  | 'harp' | 'marimba' | 'musicBox' | 'sitar';
export interface PhysParams { brightness: number; decay: number; body: number; drive: number; gain: number }

export type InstrumentDef =
  | { type: 'synth'; patch: SynthPatch }
  | { type: 'drums'; kit: DrumKit }
  | { type: 'physical'; model: PhysModel; params: PhysParams; name: string };

export interface Note {
  id: string;
  pitch: number;  // MIDI
  start: number;  // beats, relative to clip start
  dur: number;    // beats
  vel: number;    // 0..1
  timbre?: number;// 0..1 optional per-note timbre (filter offset)
}

export interface Clip {
  id: string;
  kind: 'midi' | 'audio';
  name: string;
  start: number;   // beats on timeline
  length: number;  // beats
  notes: Note[];
  audioId?: string;
  audioOffset?: number; // seconds into audio buffer
  gain?: number;
  color?: string;
}

export type EffectType =
  | 'eq' | 'compressor' | 'reverb' | 'delay' | 'chorus'
  | 'distortion' | 'saturation' | 'width' | 'filter' | 'limiter';
export interface EffectSlot {
  id: string;
  type: EffectType;
  enabled: boolean;
  params: Record<string, number>;
}

export interface Track {
  id: string;
  name: string;
  color: string;
  instrument: InstrumentDef;
  presetId?: string;
  volume: number;  // dB -60..+6
  pan: number;     // -1..1
  mute: boolean;
  solo: boolean;
  arm: boolean;
  swing: number;   // 0..1
  clips: Clip[];
  effects: EffectSlot[];
}

export interface Project {
  id: string;
  name: string;
  bpm: number;
  timeSig: [number, number];
  lengthBars: number;
  loop: { enabled: boolean; start: number; end: number }; // beats
  metronome: boolean;
  key: { root: number; scale: string };
  quantize: number; // beats grid (e.g. 0.25 = 1/16)
  tracks: Track[];
  master: { volume: number; effects: EffectSlot[] };
  createdAt: number;
  updatedAt: number;
}

export type ViewName = 'studio' | 'math' | 'synth' | 'piano' | 'mixer';

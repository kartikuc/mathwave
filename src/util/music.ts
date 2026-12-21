// Music theory helpers: scales, chords, note names.

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const SCALES: Record<string, { name: string; steps: number[] }> = {
  major: { name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: 'Natural Minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  harmonicMinor: { name: 'Harmonic Minor', steps: [0, 2, 3, 5, 7, 8, 11] },
  dorian: { name: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
  phrygian: { name: 'Phrygian', steps: [0, 1, 3, 5, 7, 8, 10] },
  lydian: { name: 'Lydian', steps: [0, 2, 4, 6, 7, 9, 11] },
  mixolydian: { name: 'Mixolydian', steps: [0, 2, 4, 5, 7, 9, 10] },
  pentMajor: { name: 'Major Pentatonic', steps: [0, 2, 4, 7, 9] },
  pentMinor: { name: 'Minor Pentatonic', steps: [0, 3, 5, 7, 10] },
  blues: { name: 'Blues', steps: [0, 3, 5, 6, 7, 10] },
  wholeTone: { name: 'Whole Tone', steps: [0, 2, 4, 6, 8, 10] },
  hirajoshi: { name: 'Hirajoshi', steps: [0, 2, 3, 7, 8] },
  chromatic: { name: 'Chromatic (no scale)', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
};

export const midiToFreq = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const freqToMidi = (f: number) => 69 + 12 * Math.log2(f / 440);
export const noteName = (m: number) => `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
export const isBlackKey = (m: number) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);

export function inScale(m: number, root: number, scale: string): boolean {
  const s = SCALES[scale] ?? SCALES.chromatic;
  return s.steps.includes((((m - root) % 12) + 12) % 12);
}

/** Snap a MIDI note to the nearest note of the scale. */
export function snapToScale(m: number, root: number, scale: string): number {
  const r = Math.round(m);
  if (inScale(r, root, scale)) return r;
  for (let d = 1; d < 12; d++) {
    if (inScale(r - d, root, scale)) return r - d;
    if (inScale(r + d, root, scale)) return r + d;
  }
  return r;
}

/** All scale notes in [lo, hi]. */
export function scaleNotes(lo: number, hi: number, root: number, scale: string): number[] {
  const out: number[] = [];
  for (let m = Math.ceil(lo); m <= hi; m++) if (inScale(m, root, scale)) out.push(m);
  return out;
}

/** Scale degree i (0-based, may be negative / beyond 7) from a base octave note. */
export function degreeToMidi(deg: number, root: number, scale: string, baseOctave = 4): number {
  const s = (SCALES[scale] ?? SCALES.major).steps;
  const n = s.length;
  const oct = Math.floor(deg / n);
  const idx = ((deg % n) + n) % n;
  return 12 * (baseOctave + 1) + root + s[idx] + 12 * oct;
}

export const CHORD_TYPES: Record<string, { name: string; intervals: number[] }> = {
  maj: { name: 'Major', intervals: [0, 4, 7] },
  min: { name: 'Minor', intervals: [0, 3, 7] },
  dim: { name: 'Diminished', intervals: [0, 3, 6] },
  aug: { name: 'Augmented', intervals: [0, 4, 8] },
  sus2: { name: 'Sus2', intervals: [0, 2, 7] },
  sus4: { name: 'Sus4', intervals: [0, 5, 7] },
  maj7: { name: 'Major 7', intervals: [0, 4, 7, 11] },
  min7: { name: 'Minor 7', intervals: [0, 3, 7, 10] },
  dom7: { name: 'Dominant 7', intervals: [0, 4, 7, 10] },
  add9: { name: 'Add 9', intervals: [0, 4, 7, 14] },
  power: { name: 'Power (5th)', intervals: [0, 7, 12] },
  octave: { name: 'Octave', intervals: [0, 12] },
};

/** Diatonic triad (or 7th) built on scale degree `deg` (0-based). */
export function diatonicChord(deg: number, root: number, scale: string, octave = 4, size = 3): number[] {
  const out: number[] = [];
  for (let i = 0; i < size; i++) out.push(degreeToMidi(deg + i * 2, root, scale, octave));
  return out;
}

export const PROGRESSIONS: { name: string; degrees: number[]; mood: string }[] = [
  { name: 'I – V – vi – IV (Pop)', degrees: [0, 4, 5, 3], mood: 'uplifting' },
  { name: 'vi – IV – I – V (Emotional)', degrees: [5, 3, 0, 4], mood: 'emotional' },
  { name: 'I – vi – IV – V (50s)', degrees: [0, 5, 3, 4], mood: 'nostalgic' },
  { name: 'ii – V – I – I (Jazz)', degrees: [1, 4, 0, 0], mood: 'smooth' },
  { name: 'i – VII – VI – VII (Epic)', degrees: [0, 6, 5, 6], mood: 'epic' },
  { name: 'i – iv – v – i (Dark)', degrees: [0, 3, 4, 0], mood: 'dark' },
  { name: 'I – IV – I – V (Folk)', degrees: [0, 3, 0, 4], mood: 'bright' },
  { name: 'i – VI – III – VII (Anthem)', degrees: [0, 5, 2, 6], mood: 'driving' },
  { name: 'I – iii – IV – iv (Dreamy)', degrees: [0, 2, 3, 3], mood: 'dreamy' },
];

export const dbToGain = (db: number) => (db <= -60 ? 0 : Math.pow(10, db / 20));
export const gainToDb = (g: number) => (g <= 0.001 ? -60 : 20 * Math.log10(g));

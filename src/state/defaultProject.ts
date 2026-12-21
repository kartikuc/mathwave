import type { Clip, Note, Project, Track, InstrumentDef } from './types';
import { DRUM_KITS, fx, LIBRARY, mathLeadPatch, synthByName, TRACK_COLORS } from './presets';
import { uid, deepClone } from '../util/id';
import { graphToMelody } from '../math/sonify';
import { drumPatternNotes, progressionNotes, bassline } from '../util/assist';

export function makeTrack(name: string, instrument: InstrumentDef, idx: number, extra: Partial<Track> = {}): Track {
  return {
    id: uid('trk'), name, color: TRACK_COLORS[idx % TRACK_COLORS.length], instrument,
    volume: -6, pan: 0, mute: false, solo: false, arm: false, swing: 0, clips: [], effects: [], ...extra,
  };
}

export function makeClip(start: number, length: number, notes: Omit<Note, 'id'>[] | Note[], name = 'Clip'): Clip {
  return { id: uid('clip'), kind: 'midi', name, start, length, notes: notes.map((n) => ({ ...n, id: 'id' in n && n.id ? n.id : uid('n') })) };
}

export function emptyProject(name = 'Untitled'): Project {
  return {
    id: uid('prj'), name, bpm: 120, timeSig: [4, 4], lengthBars: 16,
    loop: { enabled: true, start: 0, end: 16 }, metronome: false,
    key: { root: 9, scale: 'minor' }, quantize: 0.25,
    tracks: [],
    master: { volume: 0, effects: [fx('eq', {}, false), fx('compressor', { threshold: -14, ratio: 2.5, attack: 0.02, release: 0.25, makeup: 1.5 }), fx('limiter', { threshold: -1.5, gain: 1 })] },
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

/** The launch project: A-minor groove with drums, bass, keys, pad and a math lead. */
export function defaultProject(): Project {
  const p = emptyProject('MathWave Demo — "Sine of the Times"');
  p.bpm = 96;
  p.lengthBars = 16;
  p.loop = { enabled: true, start: 0, end: 32 };
  const root = 9, scale = 'minor'; // A minor
  // vi-IV-I-V in C major == i-VI-III-VII in A minor
  const degrees = [0, 5, 2, 6, 0, 5, 2, 6];

  // Drums
  const drums = makeTrack('Drums', { type: 'drums', kit: deepClone(DRUM_KITS[0].kit) }, 0, { presetId: 'kit-classic', volume: -5, swing: 0.25, effects: [fx('compressor', { threshold: -16, ratio: 3, attack: 0.008, release: 0.12, makeup: 2 })] });
  const groove = { 36: 'x......x..x.....', 38: '....x.......x...', 42: 'x.x.x.x.x.x.x.xx', 46: '..............x.' };
  const fill = { 36: 'x......x..x.....', 38: '....x.......xxxx', 42: 'x.x.x.x.x.x.....', 49: '' };
  drums.clips.push(makeClip(0, 12, drumPatternNotes(groove, 3), 'Groove A'));
  drums.clips.push(makeClip(12, 4, drumPatternNotes(fill, 1), 'Fill'));
  drums.clips.push(makeClip(16, 12, [...drumPatternNotes(groove, 3), { pitch: 49, start: 0, dur: 0.5, vel: 0.8 }], 'Groove B'));
  drums.clips.push(makeClip(28, 4, drumPatternNotes(fill, 1), 'Fill'));

  // Bass
  const bassDef = LIBRARY.find((l) => l.id === 'bass-electric')!.make();
  const bass = makeTrack('Bass', bassDef, 1, { volume: -6, presetId: 'bass-electric', effects: [fx('eq', { low: 2, hpf: 35 }), fx('compressor', { threshold: -20, ratio: 4, makeup: 3 })] });
  const chordRoots = degrees.map((d) => 12 * 3 + root + [0, 2, 3, 5, 7, 8, 10][d]);
  bass.clips.push(makeClip(0, 32, bassline(chordRoots, 4, 'syncopated', root, scale, 2), 'Bassline'));

  // Keys
  const keys = makeTrack('Keys', { type: 'synth', patch: synthByName('epiano') }, 2, { volume: -9, presetId: 'epiano', effects: [fx('chorus', { mix: 0.35 }), fx('reverb', { mix: 0.22, decay: 1.8 })] });
  keys.clips.push(makeClip(0, 32, progressionNotes(degrees, root, scale, { beatsPerChord: 4, octave: 4, style: 'broken', sevenths: true }), 'Chords'));

  // Pad
  const pad = makeTrack('Pad', { type: 'synth', patch: synthByName('ambient-pad') }, 6, { volume: -16, presetId: 'ambient-pad', effects: [fx('reverb', { mix: 0.45, decay: 4 }), fx('width', { width: 1.6 })] });
  pad.clips.push(makeClip(16, 16, progressionNotes(degrees.slice(4), root, scale, { beatsPerChord: 4, octave: 4, style: 'block', sevenths: false }), 'Pad swell'));

  // Math lead: melody generated from y = sin(x) + 0.5 sin(3x)
  const math = makeTrack('Math Lead', { type: 'synth', patch: mathLeadPatch() }, 4, { volume: -10, effects: [fx('delay', { division: 4, feedback: 0.3, mix: 0.2 }), fx('reverb', { mix: 0.25, decay: 2.5 })] });
  const mel = graphToMelody({
    expr: 'sin(x) + 0.5sin(3x)', params: {}, xMin: 0, xMax: 4 * Math.PI, steps: 32, stepBeats: 0.5,
    root, scale: 'pentMinor', lowNote: 64, highNote: 84, slopeToVelocity: true, curvatureToTimbre: true, mergeRepeats: true, gate: 0.9,
  });
  math.clips.push(makeClip(16, 16, mel.notes, 'y = sin(x) + 0.5sin(3x)'));
  const mel2 = graphToMelody({
    expr: 'exp(-0.15x)*sin(2x)', params: {}, xMin: 0, xMax: 16, steps: 16, stepBeats: 0.5,
    root, scale: 'pentMinor', lowNote: 64, highNote: 81, slopeToVelocity: true, curvatureToTimbre: false, mergeRepeats: true, gate: 0.85,
  });
  math.clips.push(makeClip(8, 8, mel2.notes, 'y = e^(-0.15x)·sin(2x)'));

  p.tracks = [drums, bass, keys, pad, math];
  return p;
}

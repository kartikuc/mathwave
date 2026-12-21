/** Optional creative assistance: chords, basslines, drums, arps, variations. */
import type { Note } from '../state/types';
import { diatonicChord, PROGRESSIONS, snapToScale, inScale } from './music';
import { uid } from './id';

const N = (pitch: number, start: number, dur: number, vel = 0.8): Note => ({ id: uid('n'), pitch, start, dur, vel });

export type ChordStyle = 'block' | 'stabs' | 'arp-up' | 'broken';

/** Chord progression → notes (one chord per `beatsPerChord`). Uses smooth voice leading. */
export function progressionNotes(degrees: number[], root: number, scale: string, opts: { beatsPerChord: number; octave: number; style: ChordStyle; sevenths: boolean; bars?: number }) {
  const out: Note[] = [];
  let prevChord: number[] | null = null;
  degrees.forEach((deg, i) => {
    let chord = diatonicChord(deg, root, scale, opts.octave, opts.sevenths ? 4 : 3);
    // voice-leading: move each note by octaves to stay near the previous chord's center
    if (prevChord) {
      const center = prevChord.reduce((a, b) => a + b, 0) / prevChord.length;
      chord = chord.map((n) => { let m = n; while (m - center > 6) m -= 12; while (center - m > 6) m += 12; return m; }).sort((a, b) => a - b);
    }
    prevChord = chord;
    const t0 = i * opts.beatsPerChord;
    const len = opts.beatsPerChord;
    switch (opts.style) {
      case 'block': chord.forEach((m) => out.push(N(m, t0, len * 0.98, 0.7))); break;
      case 'stabs':
        for (let b = 0; b < len; b += 1) chord.forEach((m) => out.push(N(m, t0 + b + 0.5, 0.4, b === 0 ? 0.8 : 0.65)));
        break;
      case 'arp-up': {
        const seq = [...chord, chord[0] + 12];
        for (let s = 0; s < len * 2; s++) out.push(N(seq[s % seq.length], t0 + s * 0.5, 0.45, s % 2 ? 0.6 : 0.75));
        break;
      }
      case 'broken':
        out.push(N(chord[0] - 12, t0, len * 0.9, 0.75));
        for (let b = 0; b < len; b++) chord.slice(1).forEach((m) => out.push(N(m, t0 + b + (b % 2 ? 0.5 : 0), 0.45, 0.6)));
        break;
    }
  });
  return out;
}

/** Derive chord roots from existing chord notes: groups notes by start window. */
export function chordRootsFromNotes(notes: Note[], beatsPerChord: number, length: number): (number | null)[] {
  const roots: (number | null)[] = [];
  for (let t = 0; t < length; t += beatsPerChord) {
    const inWin = notes.filter((n) => n.start < t + beatsPerChord && n.start + n.dur > t);
    roots.push(inWin.length ? Math.min(...inWin.map((n) => n.pitch)) : null);
  }
  return roots;
}

export type BassStyle = 'roots' | 'octaves' | 'walking' | 'syncopated' | 'pulse';
export const BASS_STYLES: { id: BassStyle; name: string }[] = [
  { id: 'roots', name: 'Whole-note roots' }, { id: 'pulse', name: 'Driving 8ths' }, { id: 'octaves', name: 'Octave jumps' },
  { id: 'syncopated', name: 'Syncopated funk' }, { id: 'walking', name: 'Walking (scale)' },
];

export function bassline(roots: (number | null)[], beatsPerChord: number, style: BassStyle, root: number, scale: string, octave = 2): Note[] {
  const out: Note[] = [];
  roots.forEach((r, i) => {
    if (r === null) return;
    let b = r;
    const target = 12 * (octave + 1) + root;
    while (b - target > 6) b -= 12;
    while (target - b > 6) b += 12;
    const t0 = i * beatsPerChord;
    const L = beatsPerChord;
    switch (style) {
      case 'roots': out.push(N(b, t0, L * 0.95, 0.85)); break;
      case 'pulse': for (let s = 0; s < L * 2; s++) out.push(N(b, t0 + s * 0.5, 0.42, s % 2 ? 0.65 : 0.85)); break;
      case 'octaves': for (let s = 0; s < L * 2; s++) out.push(N(s % 2 ? b + 12 : b, t0 + s * 0.5, 0.4, s % 2 ? 0.7 : 0.9)); break;
      case 'syncopated': {
        const pat: [number, number, number][] = [[0, 0.75, 0], [0.75, 0.25, 0], [1.5, 0.5, 12], [2.5, 0.5, 0], [3, 0.25, 7], [3.5, 0.5, 0]];
        for (const [s, d, iv] of pat) if (s < L) out.push(N(b + iv, t0 + s, d * 0.9, iv ? 0.7 : 0.9));
        break;
      }
      case 'walking': {
        const next = roots[(i + 1) % roots.length] ?? r;
        for (let s = 0; s < L; s++) {
          let m: number;
          if (s === 0) m = b;
          else if (s === L - 1) m = snapToScale(next + (next > b ? -1 : 1), root, scale);
          else m = snapToScale(b + [0, 4, 7, 9, 12][s % 5], root, scale);
          while (m - b > 12) m -= 12;
          out.push(N(m, t0 + s, 0.9, s === 0 ? 0.9 : 0.72));
        }
        break;
      }
    }
  });
  return out;
}

// ---------------- drum patterns (16 steps per bar) ----------------
export const DRUM_PATTERNS: { name: string; tip: string; rows: Record<number, string> }[] = [
  { name: 'Basic Rock', tip: 'Kick on 1 & 3, snare on 2 & 4', rows: { 36: 'x.......x.x.....', 38: '....x.......x...', 42: 'x.x.x.x.x.x.x.x.' } },
  { name: 'Four on the Floor', tip: 'House / disco', rows: { 36: 'x...x...x...x...', 39: '....x.......x...', 42: 'x...x...x...x...', 46: '..x...x...x...x.', 70: 'xxxxxxxxxxxxxxxx' } },
  { name: 'Hip-Hop Boom Bap', tip: 'Laid-back groove (try swing)', rows: { 36: 'x......x..x.....', 38: '....x.......x...', 42: 'x.x.x.x.x.x.x.xx' } },
  { name: 'Trap', tip: 'Half-time with rolling hats', rows: { 36: 'x.....x...x.....', 38: '........x.......', 42: 'x.xxx.x.x.xxx.xx', 46: '.............x..' } },
  { name: 'Breakbeat', tip: 'Funky syncopation', rows: { 36: 'x.........x..x..', 38: '....x..x.x..x...', 42: 'x.x.x.x.x.x.x.x.' } },
  { name: 'Reggaeton', tip: 'Dembow rhythm', rows: { 36: 'x...x...x...x...', 38: '...x..x....x..x.', 42: 'x.x.x.x.x.x.x.x.' } },
  { name: 'Bossa Nova', tip: 'Brazilian groove', rows: { 36: 'x..xx..xx..xx..x', 37: 'x..x..x...x..x..', 42: 'xxxxxxxxxxxxxxxx' } },
  { name: 'Drum & Bass', tip: 'Fast two-step (try 170 BPM)', rows: { 36: 'x.........x.....', 38: '....x.......x...', 42: 'x.x.x.x.x.x.x.x.', 46: '..............x.' } },
  { name: 'Lo-fi Chill', tip: 'Gentle and dusty', rows: { 36: 'x.....x...x.....', 38: '....x.......x...', 42: 'x.x.x.x.x.x.x.x.', 70: '..x...x...x...x.' } },
];

export function drumPatternNotes(rows: Record<number, string>, bars: number, stepBeats = 0.25): Note[] {
  const out: Note[] = [];
  for (let bar = 0; bar < bars; bar++) {
    for (const [pitch, row] of Object.entries(rows)) {
      for (let s = 0; s < row.length; s++) {
        if (row[s] !== 'x') continue;
        const accent = s % 4 === 0 ? 0.95 : 0.75;
        out.push(N(Number(pitch), bar * row.length * stepBeats + s * stepBeats, stepBeats * 0.9, Number(pitch) === 42 ? accent - 0.15 : accent));
      }
    }
  }
  return out;
}

// ---------------- arpeggiator ----------------
export type ArpMode = 'up' | 'down' | 'updown' | 'random' | 'chord-order';
export function arpeggiate(notes: Note[], mode: ArpMode, rate: number, octaves: number, gate = 0.85): Note[] {
  if (!notes.length) return [];
  // group notes by overlapping time spans (chords)
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const groups: Note[][] = [];
  for (const n of sorted) {
    const g = groups[groups.length - 1];
    if (g && n.start < g[0].start + g[0].dur - 0.01 && Math.abs(n.start - g[0].start) < 0.25) g.push(n);
    else groups.push([n]);
  }
  const out: Note[] = [];
  for (const g of groups) {
    const base = mode === 'chord-order' ? g.map((n) => n.pitch) : [...new Set(g.map((n) => n.pitch))].sort((a, b) => a - b);
    let seq: number[] = [];
    for (let o = 0; o < octaves; o++) seq.push(...base.map((p) => p + 12 * o));
    if (mode === 'down') seq.reverse();
    if (mode === 'updown' && seq.length > 2) seq = [...seq, ...seq.slice(1, -1).reverse()];
    const start = g[0].start;
    const end = Math.max(...g.map((n) => n.start + n.dur));
    const vel = Math.max(...g.map((n) => n.vel));
    let i = 0;
    for (let t = start; t < end - 1e-6; t += rate, i++) {
      const p = mode === 'random' ? seq[Math.floor(Math.random() * seq.length)] : seq[i % seq.length];
      out.push(N(p, t, Math.min(rate * gate, end - t), vel * (i % 4 === 0 ? 1 : 0.85)));
    }
  }
  return out;
}

// ---------------- variations ----------------
export type VariationKind = 'gentle' | 'rhythmic' | 'melodic' | 'invert' | 'retrograde' | 'octave';
export const VARIATIONS: { id: VariationKind; name: string; tip: string }[] = [
  { id: 'gentle', name: 'Gentle', tip: 'Small pitch & velocity changes' },
  { id: 'melodic', name: 'Melodic', tip: 'Move some notes to neighbouring scale tones' },
  { id: 'rhythmic', name: 'Rhythmic', tip: 'Split, shift and drop notes' },
  { id: 'invert', name: 'Invert', tip: 'Mirror the melody upside-down' },
  { id: 'retrograde', name: 'Reverse', tip: 'Play the pattern backwards' },
  { id: 'octave', name: 'Octave jumps', tip: 'Randomly shift notes by an octave' },
];

export function vary(notes: Note[], kind: VariationKind, root: number, scale: string, length: number, amount = 0.35): Note[] {
  const rnd = () => Math.random() < amount;
  const stepScale = (p: number, d: number) => {
    let m = p;
    let moved = 0;
    while (moved < Math.abs(d)) { m += Math.sign(d); if (inScale(m, root, scale)) moved++; }
    return m;
  };
  switch (kind) {
    case 'gentle':
      return notes.map((n) => ({ ...n, id: uid('n'), pitch: rnd() ? stepScale(n.pitch, Math.random() < 0.5 ? -1 : 1) : n.pitch, vel: Math.max(0.2, Math.min(1, n.vel + (Math.random() - 0.5) * 0.2)) }));
    case 'melodic':
      return notes.map((n) => ({ ...n, id: uid('n'), pitch: rnd() ? stepScale(n.pitch, Math.round((Math.random() - 0.5) * 6) || 1) : n.pitch }));
    case 'octave':
      return notes.map((n) => ({ ...n, id: uid('n'), pitch: rnd() ? n.pitch + (Math.random() < 0.5 ? 12 : -12) : n.pitch }));
    case 'invert': {
      if (!notes.length) return [];
      const axis = notes[0].pitch;
      return notes.map((n) => ({ ...n, id: uid('n'), pitch: snapToScale(2 * axis - n.pitch, root, scale) }));
    }
    case 'retrograde':
      return notes.map((n) => ({ ...n, id: uid('n'), start: Math.max(0, length - n.start - n.dur) }));
    case 'rhythmic': {
      const out: Note[] = [];
      for (const n of notes) {
        const r = Math.random();
        if (r < amount * 0.3) continue; // drop
        if (r < amount * 0.8 && n.dur >= 0.5) {
          const h = n.dur / 2;
          out.push({ ...n, id: uid('n'), dur: h * 0.9 }, { ...n, id: uid('n'), start: n.start + h, dur: h * 0.9, vel: n.vel * 0.85 });
        } else if (r < amount) out.push({ ...n, id: uid('n'), start: Math.min(length - 0.25, n.start + 0.25) });
        else out.push({ ...n, id: uid('n') });
      }
      return out;
    }
  }
}

export { PROGRESSIONS };

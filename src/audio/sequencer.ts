/**
 * Pure event collection: which notes / audio clips start within a beat range.
 * Shared by the realtime scheduler and the offline renderer.
 */
import type { Clip, Project, Track } from '../state/types';

export interface NoteEvent { track: Track; midi: number; vel: number; beat: number; dur: number; timbre?: number }
export interface AudioClipEvent { track: Track; clip: Clip; beat: number; offsetBeats: number }

export function audibleTracks(p: Project): Track[] {
  const anySolo = p.tracks.some((t) => t.solo);
  return p.tracks.filter((t) => (anySolo ? t.solo : !t.mute));
}

/** Swing delays notes that fall on odd 16th-note positions. */
export function swingOffset(beat: number, swing: number): number {
  if (!swing) return 0;
  const pos = beat * 4;
  const r = Math.round(pos);
  if (Math.abs(pos - r) > 0.02 || r % 2 === 0) return 0;
  return swing * (1 / 6); // up to a 16th-triplet feel
}

export function collectNotes(p: Project, from: number, to: number, tracks = audibleTracks(p)): NoteEvent[] {
  const out: NoteEvent[] = [];
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.kind !== 'midi') continue;
      const cEnd = clip.start + clip.length;
      if (cEnd <= from || clip.start >= to) continue;
      for (const n of clip.notes) {
        if (n.start >= clip.length || n.start < 0) continue;
        const beat = clip.start + n.start + swingOffset(n.start, track.swing);
        if (beat >= from && beat < to) {
          out.push({ track, midi: n.pitch, vel: n.vel, beat, dur: Math.min(n.dur, clip.length - n.start), timbre: n.timbre });
        }
      }
    }
  }
  return out;
}

/** Audio clips starting in [from,to), or (if `jump`) already playing at `from`. */
export function collectAudio(p: Project, from: number, to: number, jump: boolean, tracks = audibleTracks(p)): AudioClipEvent[] {
  const out: AudioClipEvent[] = [];
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.kind !== 'audio' || !clip.audioId) continue;
      if (clip.start >= from && clip.start < to) out.push({ track, clip, beat: clip.start, offsetBeats: 0 });
      else if (jump && clip.start < from && clip.start + clip.length > from)
        out.push({ track, clip, beat: from, offsetBeats: from - clip.start });
    }
  }
  return out;
}

/** End of the last clip, in beats. */
export function projectEndBeat(p: Project): number {
  let end = 0;
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.length);
  return end;
}

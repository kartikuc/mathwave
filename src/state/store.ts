/**
 * Global app state (zustand + immer). The project is immutable; every edit
 * produces a new object with structural sharing, so undo/redo is just a
 * stack of previous project references.
 */
import { create } from 'zustand';
import { produce, Draft } from 'immer';
import type { Clip, InstrumentDef, Note, Project, Track, ViewName } from './types';
import { defaultProject, emptyProject, makeClip, makeTrack } from './defaultProject';
import { LIBRARY, TRACK_COLORS } from './presets';
import { engine } from '../audio/engine';
import { uid, deepClone } from '../util/id';
import { putAudio, getAudio, clearAudio } from '../audio/buffers';
import { idbPut, loadProject, saveProject, idbGet } from '../persist/db';

export interface Toast { id: number; text: string; kind: 'info' | 'error' | 'success' }

interface State {
  project: Project;
  past: Project[];
  future: Project[];
  lastCoalesce: { key: string; at: number } | null;
  view: ViewName;
  selectedTrackId: string | null;
  selectedClipId: string | null;
  playing: boolean;
  recording: boolean;
  micTrackId: string | null;
  octave: number;
  toasts: Toast[];
  pianoRollClip: { trackId: string; clipId: string } | null;
  helpOpen: boolean;
}

interface Actions {
  setView(v: ViewName): void;
  mutate(recipe: (d: Draft<Project>) => void, coalesceKey?: string): void;
  undo(): void;
  redo(): void;
  loadProjectObj(p: Project): void;
  newProject(demo?: boolean): void;
  selectTrack(id: string | null): void;
  selectClip(trackId: string, clipId: string | null): void;
  openPianoRoll(trackId: string, clipId: string): void;
  addTrack(libraryId: string, name?: string): string;
  addTrackWithInstrument(name: string, inst: InstrumentDef): string;
  removeTrack(id: string): void;
  duplicateTrack(id: string): void;
  updateTrack(id: string, recipe: (t: Draft<Track>) => void, coalesceKey?: string): void;
  setTrackInstrument(id: string, libraryId: string): void;
  addClip(trackId: string, start: number, length: number, notes?: Omit<Note, 'id'>[], name?: string): string;
  addAudioClip(trackId: string, start: number, audioId: string, lengthBeats: number, name: string): string;
  updateClip(trackId: string, clipId: string, recipe: (c: Draft<Clip>) => void, coalesceKey?: string): void;
  removeClip(trackId: string, clipId: string): void;
  duplicateClip(trackId: string, clipId: string): void;
  moveClipToTrack(fromTrack: string, clipId: string, toTrack: string, start: number): void;
  setPlaying(v: boolean): void;
  setRecording(v: boolean): void;
  setMicTrack(id: string | null): void;
  setOctave(o: number): void;
  toast(text: string, kind?: Toast['kind']): void;
  setHelp(v: boolean): void;
}

let toastId = 0;

export const useStore = create<State & Actions>((set, get) => ({
  project: defaultProject(),
  past: [],
  future: [],
  lastCoalesce: null,
  view: 'studio',
  selectedTrackId: null,
  selectedClipId: null,
  playing: false,
  recording: false,
  micTrackId: null,
  octave: 4,
  toasts: [],
  pianoRollClip: null,
  helpOpen: false,

  setView: (view) => set({ view }),

  mutate(recipe, coalesceKey) {
    const s = get();
    const next = produce(s.project, (d) => { recipe(d); d.updatedAt = Date.now(); });
    if (next === s.project) return;
    const now = performance.now();
    const coalesce = coalesceKey && s.lastCoalesce && s.lastCoalesce.key === coalesceKey && now - s.lastCoalesce.at < 1200;
    set({
      project: next,
      past: coalesce ? s.past : [...s.past.slice(-99), s.project],
      future: [],
      lastCoalesce: coalesceKey ? { key: coalesceKey, at: now } : null,
    });
  },

  undo() {
    const s = get();
    if (!s.past.length) return;
    const prev = s.past[s.past.length - 1];
    set({ project: prev, past: s.past.slice(0, -1), future: [s.project, ...s.future], lastCoalesce: null });
  },
  redo() {
    const s = get();
    if (!s.future.length) return;
    set({ project: s.future[0], future: s.future.slice(1), past: [...s.past, s.project], lastCoalesce: null });
  },

  loadProjectObj(p) {
    engine.stop(0);
    set({ project: p, past: [], future: [], selectedTrackId: p.tracks[0]?.id ?? null, selectedClipId: null, pianoRollClip: null, playing: false, recording: false });
  },
  newProject(demo = false) {
    clearAudio();
    const p = demo ? defaultProject() : emptyProject('Untitled');
    if (!demo) {
      p.tracks = [
        makeTrack('Drums', LIBRARY.find((l) => l.id === 'kit-classic')!.make(), 0),
        makeTrack('Bass', LIBRARY.find((l) => l.id === 'analog-bass')!.make(), 1),
        makeTrack('Keys', LIBRARY.find((l) => l.id === 'piano')!.make(), 2),
      ];
    }
    get().loadProjectObj(p);
  },

  selectTrack: (id) => set({ selectedTrackId: id }),
  selectClip: (trackId, clipId) => set({ selectedTrackId: trackId, selectedClipId: clipId }),
  openPianoRoll: (trackId, clipId) => set({ pianoRollClip: { trackId, clipId }, selectedTrackId: trackId, selectedClipId: clipId, view: 'piano' }),

  addTrack(libraryId, name) {
    const item = LIBRARY.find((l) => l.id === libraryId) ?? LIBRARY[0];
    return get().addTrackWithInstrument(name ?? item.name, item.make());
  },
  addTrackWithInstrument(name, inst) {
    const p = get().project;
    if (p.tracks.length >= 32) { get().toast('Maximum of 32 tracks reached', 'error'); return ''; }
    const t = makeTrack(name, inst, p.tracks.length);
    get().mutate((d) => { d.tracks.push(t as Draft<Track>); });
    set({ selectedTrackId: t.id });
    return t.id;
  },
  removeTrack(id) {
    get().mutate((d) => { d.tracks = d.tracks.filter((t) => t.id !== id); });
    const s = get();
    if (s.selectedTrackId === id) set({ selectedTrackId: s.project.tracks[0]?.id ?? null, selectedClipId: null });
    if (s.pianoRollClip?.trackId === id) set({ pianoRollClip: null });
    if (s.micTrackId === id) set({ micTrackId: null });
  },
  duplicateTrack(id) {
    const p = get().project;
    const t = p.tracks.find((x) => x.id === id);
    if (!t) return;
    const copy: Track = deepClone(t);
    copy.id = uid('trk');
    copy.name = `${t.name} copy`;
    copy.color = TRACK_COLORS[p.tracks.length % TRACK_COLORS.length];
    copy.clips.forEach((c) => { c.id = uid('clip'); c.notes.forEach((n) => (n.id = uid('n'))); });
    copy.effects.forEach((e) => (e.id = uid('fx')));
    const idx = p.tracks.indexOf(t);
    get().mutate((d) => { d.tracks.splice(idx + 1, 0, copy as Draft<Track>); });
  },
  updateTrack(id, recipe, key) {
    get().mutate((d) => { const t = d.tracks.find((x) => x.id === id); if (t) recipe(t); }, key);
  },
  setTrackInstrument(id, libraryId) {
    const item = LIBRARY.find((l) => l.id === libraryId);
    if (!item) return;
    get().updateTrack(id, (t) => { t.instrument = item.make() as Draft<InstrumentDef>; t.presetId = libraryId; });
  },

  addClip(trackId, start, length, notes = [], name) {
    const c = makeClip(start, length, notes, name ?? 'Clip');
    get().updateTrack(trackId, (t) => { t.clips.push(c as Draft<Clip>); });
    set({ selectedClipId: c.id, selectedTrackId: trackId });
    return c.id;
  },
  addAudioClip(trackId, start, audioId, lengthBeats, name) {
    const c: Clip = { id: uid('clip'), kind: 'audio', name, start, length: lengthBeats, notes: [], audioId, audioOffset: 0, gain: 1 };
    get().updateTrack(trackId, (t) => { t.clips.push(c as Draft<Clip>); });
    return c.id;
  },
  updateClip(trackId, clipId, recipe, key) {
    get().mutate((d) => {
      const c = d.tracks.find((t) => t.id === trackId)?.clips.find((x) => x.id === clipId);
      if (c) recipe(c);
    }, key);
  },
  removeClip(trackId, clipId) {
    get().updateTrack(trackId, (t) => { t.clips = t.clips.filter((c) => c.id !== clipId); });
    const s = get();
    if (s.selectedClipId === clipId) set({ selectedClipId: null });
    if (s.pianoRollClip?.clipId === clipId) set({ pianoRollClip: null });
  },
  duplicateClip(trackId, clipId) {
    const t = get().project.tracks.find((x) => x.id === trackId);
    const c = t?.clips.find((x) => x.id === clipId);
    if (!c) return;
    const copy: Clip = { ...deepClone(c), id: uid('clip'), start: c.start + c.length };
    copy.notes.forEach((n) => (n.id = uid('n')));
    get().updateTrack(trackId, (tt) => { tt.clips.push(copy as Draft<Clip>); });
    set({ selectedClipId: copy.id });
  },
  moveClipToTrack(fromTrack, clipId, toTrack, start) {
    get().mutate((d) => {
      const a = d.tracks.find((t) => t.id === fromTrack);
      const b = d.tracks.find((t) => t.id === toTrack);
      if (!a || !b) return;
      const i = a.clips.findIndex((c) => c.id === clipId);
      if (i < 0) return;
      const [c] = a.clips.splice(i, 1);
      c.start = start;
      b.clips.push(c);
    });
    set({ selectedTrackId: toTrack });
  },

  setPlaying: (playing) => set({ playing }),
  setRecording: (recording) => set({ recording }),
  setMicTrack: (micTrackId) => set({ micTrackId }),
  setOctave: (octave) => set({ octave: Math.max(0, Math.min(8, octave)) }),
  toast(text, kind = 'info') {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts, { id, text, kind }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 6000 : 3500);
  },
  setHelp: (helpOpen) => set({ helpOpen }),
}));

// ---------------- engine wiring ----------------
engine.sync(useStore.getState().project);
useStore.subscribe((s, prev) => { if (s.project !== prev.project) engine.sync(s.project); });

engine.hooks.onStop = () => { useStore.setState({ playing: false, recording: false }); };

// Recorded MIDI: append notes into a "Recording" clip on the armed track.
engine.hooks.onRecordedNote = (trackId, midi, vel, startBeat, durBeats) => {
  const s = useStore.getState();
  const p = s.project;
  const q = p.quantize;
  const start = q > 0 ? Math.round(startBeat / q) * q : startBeat;
  const t = p.tracks.find((x) => x.id === trackId);
  if (!t) return;
  const bar = p.timeSig[0];
  let clip = t.clips.find((c) => c.kind === 'midi' && c.name.startsWith('● Rec') && start >= c.start && start < c.start + c.length + bar * 4);
  if (!clip) {
    const cStart = Math.floor(start / bar) * bar;
    s.updateTrack(trackId, (tt) => { tt.clips.push(makeClip(cStart, bar * 4, [], '● Rec') as Draft<Clip>); }, 'rec');
    clip = useStore.getState().project.tracks.find((x) => x.id === trackId)!.clips.find((c) => c.name === '● Rec' && c.start === cStart)!;
  }
  const clipId = clip.id;
  s.updateClip(trackId, clipId, (c) => {
    const rel = start - c.start;
    const dur = q > 0 ? Math.max(q, Math.round(durBeats / q) * q) : durBeats;
    c.notes.push({ id: uid('n'), pitch: midi, start: rel, dur, vel });
    const end = rel + dur;
    if (end > c.length) c.length = Math.ceil(end / bar) * bar;
  }, 'rec');
};

engine.hooks.onAudioRecorded = (trackId, startBeat, l, r, sr) => {
  const s = useStore.getState();
  const id = uid('aud');
  putAudio({ id, name: 'Recording', sampleRate: sr, channels: [l, r] });
  const beats = (l.length / sr) * (s.project.bpm / 60);
  const tid = trackId ?? s.selectedTrackId ?? s.project.tracks[0]?.id;
  if (tid) s.addAudioClip(tid, startBeat, id, beats, 'Audio Rec');
  s.toast('Audio recording added to the track', 'success');
};

// ---------------- autosave ----------------
let saveTimer: number | undefined;
useStore.subscribe((s, prev) => {
  if (s.project === prev.project) return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveProject(useStore.getState().project, getAudio, 'autosave').catch((e) => console.warn('autosave failed', e));
  }, 1500);
});

export async function restoreAutosave(): Promise<boolean> {
  try {
    const seen = await idbGet<boolean>('meta', 'launched');
    await idbPut('meta', 'launched', true);
    if (!seen) return false;
    const r = await loadProject('autosave');
    if (!r || !r.project.tracks) return false;
    r.audio.forEach(putAudio);
    useStore.getState().loadProjectObj(r.project);
    return true;
  } catch (e) {
    console.warn('restore failed', e);
    return false;
  }
}

export const getProject = () => useStore.getState().project;
export const selectedTrack = (s: State) => s.project.tracks.find((t) => t.id === s.selectedTrackId) ?? null;

// Expose for debugging/testing in the console.
(globalThis as unknown as { mathwaveStore: typeof useStore }).mathwaveStore = useStore;

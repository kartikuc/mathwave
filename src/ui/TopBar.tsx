import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import { Menu, Modal, NumberInput, useAnimationFrame } from './controls';
import { NOTE_NAMES, SCALES } from '../util/music';
import type { ViewName } from '../state/types';
import { renderProject } from '../audio/render';
import { audioBufferToWav, download, BitDepth, encodeWav, normalizeChannels, decodeFile } from '../util/wav';
import { projectToMidi, parseMidi } from '../util/midi';
import { listProjects, loadProject, saveProject, projectFromFile, projectToFile, SavedProjectMeta, idbDel } from '../persist/db';
import { getAudio, putAudio, fromAudioBuffer } from '../audio/buffers';
import { projectEndBeat } from '../audio/sequencer';
import { uid } from '../util/id';
import { LIBRARY } from '../state/presets';

const TABS: { id: ViewName; label: string; icon: string; tip: string; key: string }[] = [
  { id: 'studio', label: 'Studio', icon: '▦', tip: 'Arrange tracks and clips (F1)', key: 'F1' },
  { id: 'math', label: 'Math Synth', icon: '∿', tip: 'Turn equations into sound (F2)', key: 'F2' },
  { id: 'synth', label: 'Synth Lab', icon: '◉', tip: 'Design sounds with oscillators, filters and envelopes (F3)', key: 'F3' },
  { id: 'piano', label: 'Piano Roll', icon: '▤', tip: 'Edit notes (F4)', key: 'F4' },
  { id: 'mixer', label: 'Mixer', icon: '☰', tip: 'Levels, panning and effects (F5)', key: 'F5' },
];

function fmtPos(beats: number, num: number) {
  const bar = Math.floor(beats / num) + 1;
  const beat = Math.floor(beats % num) + 1;
  const six = Math.floor((beats % 1) * 4) + 1;
  return `${String(bar).padStart(3, ' ')}.${beat}.${six}`;
}

export async function togglePlay() {
  const s = useStore.getState();
  if (engine.playing) { engine.pause(); s.setPlaying(false); }
  else { await engine.play(); s.setPlaying(true); }
}
export function stopTransport() {
  const s = useStore.getState();
  const p = s.project;
  engine.stop(engine.playing ? (p.loop.enabled ? p.loop.start : 0) : 0);
  s.setPlaying(false);
}
export async function toggleRecord() {
  const s = useStore.getState();
  if (engine.recording) { await engine.stopRecording(); engine.pause(); s.setRecording(false); s.setPlaying(false); return; }
  const armed = s.project.tracks.filter((t) => t.arm);
  if (!armed.length && !s.micTrackId) {
    // auto-arm the selected track for convenience
    const id = s.selectedTrackId ?? s.project.tracks[0]?.id;
    if (!id) return;
    s.updateTrack(id, (t) => { t.arm = true; });
    s.toast('Armed the selected track. Play notes with your computer keyboard (A–K)…');
  }
  await engine.startRecording({ micTrackId: s.micTrackId, fromBeat: engine.position() });
  s.setRecording(true);
  s.setPlaying(true);
}

export function TopBar() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const playing = useStore((s) => s.playing);
  const recording = useStore((s) => s.recording);
  const project = useStore((s) => s.project);
  const mutate = useStore((s) => s.mutate);
  const [exportOpen, setExportOpen] = useState(false);
  const [openDlg, setOpenDlg] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const lcd = useRef<HTMLDivElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const midiIn = useRef<HTMLInputElement>(null);
  const audioIn = useRef<HTMLInputElement>(null);

  useAnimationFrame(() => {
    if (lcd.current) lcd.current.textContent = fmtPos(engine.position(), project.timeSig[0]);
  });

  const s = useStore.getState;
  const safeName = project.name.replace(/[^\w\- ]+/g, '').trim() || 'mathwave';
  const save = async () => {
    const name = prompt('Save project as:', project.name);
    if (!name) return;
    mutate((d) => { d.name = name; });
    const p = s().project;
    await saveProject(p, getAudio);
    s().toast(`Saved “${name}” in this browser`, 'success');
  };
  const exportFile = () => download(projectToFile(project, getAudio), `${project.name.replace(/[^\w\- ]+/g, '').trim() || 'project'}.mathwave.json`);
  const importFile = async (f: File) => {
    try {
      const { project: p, audio } = projectFromFile(await f.text());
      audio.forEach(putAudio);
      s().loadProjectObj(p);
      s().toast(`Loaded “${p.name}”`, 'success');
    } catch (e) { s().toast(`Could not load: ${(e as Error).message}`, 'error'); }
  };
  const importMidi = async (f: File) => {
    try {
      const tracks = parseMidi(await f.arrayBuffer());
      if (!tracks.length) { s().toast('No notes found in MIDI file', 'error'); return; }
      tracks.slice(0, 16).forEach((t) => {
        const isDrum = t.notes.every((n) => n.pitch >= 35 && n.pitch <= 81) && /drum|perc/i.test(t.name);
        const id = s().addTrack(isDrum ? 'kit-classic' : 'piano', t.name);
        const len = Math.ceil(Math.max(...t.notes.map((n) => n.start + n.dur)) / 4) * 4;
        s().addClip(id, 0, len, t.notes, t.name);
      });
      s().toast(`Imported ${tracks.length} MIDI track(s)`, 'success');
    } catch (e) { s().toast(`MIDI import failed: ${(e as Error).message}`, 'error'); }
  };
  const importAudio = async (f: File) => {
    try {
      await engine.resume();
      const b = await decodeFile(engine.ctx, f);
      const id = uid('aud');
      putAudio(fromAudioBuffer(id, f.name, b));
      let tid = s().selectedTrackId;
      if (!tid) tid = s().addTrack('pluck', 'Audio');
      s().addAudioClip(tid, Math.floor(engine.position()), id, b.duration * (project.bpm / 60), f.name);
      s().toast(`Added audio clip “${f.name}”`, 'success');
    } catch (e) { s().toast(`Could not decode audio: ${(e as Error).message}`, 'error'); }
  };
  const toggleCapture = async () => {
    if (!capturing) {
      if (await engine.startMasterCapture()) { setCapturing(true); s().toast('Capturing master output… play live, then press ■ Capture again'); }
      else s().toast('Capture unavailable in this browser', 'error');
    } else {
      const r = await engine.stopMasterCapture();
      setCapturing(false);
      if (r && r[0].length > 100) {
        download(encodeWav(r, engine.sampleRate, 24), `${safeName}-performance.wav`);
        const id = uid('aud');
        putAudio({ id, name: 'Performance', sampleRate: engine.sampleRate, channels: r });
        const tid = s().addTrackWithInstrument('Performance', LIBRARY.find((l) => l.id === 'pluck')!.make());
        s().addAudioClip(tid, 0, id, (r[0].length / engine.sampleRate) * (project.bpm / 60), 'Performance');
        s().toast('Performance saved as WAV and added as an audio track', 'success');
      }
    }
  };

  return (
    <div className="topbar">
      <div className="logo"><span>∿ MathWave</span><small>MATH · SYNTH · STUDIO</small></div>
      <Menu label="☰ Project" tip="New, open, save, import & export">
        {(close) => (
          <>
            <button onClick={() => { close(); if (confirm('Start a new empty project? Unsaved changes stay in autosave until you edit.')) s().newProject(false); }}>New empty project</button>
            <button onClick={() => { close(); s().newProject(true); }}>New demo project</button>
            <hr />
            <button onClick={() => { close(); setOpenDlg(true); }}>Open saved project…</button>
            <button onClick={() => { close(); save(); }}>Save to browser…<span className="k">Ctrl+S</span></button>
            <hr />
            <button onClick={() => { close(); setExportOpen(true); }}>Export audio (WAV)…<span className="k">Ctrl+E</span></button>
            <button onClick={() => { close(); download(projectToMidi(project), `${safeName}.mid`); }}>Export MIDI (.mid)</button>
            <button onClick={() => { close(); exportFile(); }}>Export project file (.json)</button>
            <hr />
            <button onClick={() => { close(); fileIn.current?.click(); }}>Import project file…</button>
            <button onClick={() => { close(); midiIn.current?.click(); }}>Import MIDI file…</button>
            <button onClick={() => { close(); audioIn.current?.click(); }}>Import audio file (WAV/MP3)…</button>
            <hr />
            <button onClick={() => { close(); s().setHelp(true); }}>Quick-start guide &amp; shortcuts</button>
          </>
        )}
      </Menu>
      <input ref={fileIn} type="file" accept=".json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ''; }} />
      <input ref={midiIn} type="file" accept=".mid,.midi" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importMidi(f); e.target.value = ''; }} />
      <input ref={audioIn} type="file" accept="audio/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importAudio(f); e.target.value = ''; }} />

      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${t.id === 'math' ? 'math' : ''} ${view === t.id ? 'active' : ''}`} data-tip={t.tip} onClick={() => setView(t.id)}>
            <span style={{ color: t.id === 'math' ? 'var(--accent2)' : 'var(--accent)' }}>{t.icon}</span>{t.label}
          </button>
        ))}
      </div>
      <div className="spacer" />
      <div className="transport">
        <button data-tip="Stop (return to start)" onClick={stopTransport}>■</button>
        <button className={`play ${playing ? 'on' : ''}`} data-tip="Play / Pause (Space)" onClick={togglePlay}>{playing ? '❚❚' : '▶'}</button>
        <button className={`rec ${recording ? 'on' : ''}`} data-tip="Record: keyboard notes go into armed tracks; mic goes to the 🎤 track (R)" onClick={toggleRecord}>●</button>
        <div className="lcd" ref={lcd} data-tip="Position: bar.beat.sixteenth">  1.1.1</div>
        <button className={project.loop.enabled ? 'on' : ''} data-tip="Loop the region marked in the timeline (L)" onClick={() => mutate((d) => { d.loop.enabled = !d.loop.enabled; })}>⟲</button>
        <button className={project.metronome ? 'on' : ''} data-tip="Metronome click (M)" onClick={() => mutate((d) => { d.metronome = !d.metronome; })}>♩</button>
        <button className={capturing ? 'on' : ''} data-tip="Capture everything you hear (live performance) to a WAV file" onClick={toggleCapture}>{capturing ? '■' : '⏺'}<span className="cap-l">&nbsp;Capture</span></button>
      </div>
      <label className="field" data-tip="Tempo in beats per minute">BPM
        <NumberInput value={project.bpm} min={30} max={300} step={1} width={54} onChange={(v) => mutate((d) => { d.bpm = v; }, 'bpm')} />
      </label>
      <label className="field" data-tip="Time signature: beats per bar / note value">
        <select value={project.timeSig[0]} onChange={(e) => mutate((d) => { d.timeSig = [Number(e.target.value), d.timeSig[1]]; })}>
          {[2, 3, 4, 5, 6, 7, 9, 12].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>/
        <select value={project.timeSig[1]} onChange={(e) => mutate((d) => { d.timeSig = [d.timeSig[0], Number(e.target.value)]; })}>
          {[4, 8].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <label className="field" data-tip="Musical key & scale used by the assistant, piano-roll highlighting and Math Synth melodies. Pick 'Chromatic' for no constraints.">Key
        <select value={project.key.root} onChange={(e) => mutate((d) => { d.key.root = Number(e.target.value); })}>
          {NOTE_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
        </select>
        <select value={project.key.scale} onChange={(e) => mutate((d) => { d.key.scale = e.target.value; })} style={{ maxWidth: 120 }}>
          {Object.entries(SCALES).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}
        </select>
      </label>
      <button className="primary" data-tip="Render your song to a WAV file" onClick={() => setExportOpen(true)}>⤓ Export</button>
      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
      {openDlg && <OpenDialog onClose={() => setOpenDlg(false)} />}
      <GlobalKeys onSave={save} onExport={() => setExportOpen(true)} />
    </div>
  );
}

function OpenDialog({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<SavedProjectMeta[] | null>(null);
  const refresh = () => listProjects().then(setList).catch(() => setList([]));
  useEffect(() => { refresh(); }, []);
  const open = async (id: string) => {
    const r = await loadProject(id);
    if (!r) return;
    r.audio.forEach(putAudio);
    useStore.getState().loadProjectObj(r.project);
    useStore.getState().toast(`Opened “${r.project.name}”`, 'success');
    onClose();
  };
  return (
    <Modal title="Open project" onClose={onClose}>
      {!list ? 'Loading…' : !list.length ? <div className="muted">No saved projects yet. Use Project → Save to browser.</div> : (
        <div className="col">
          {list.map((p) => (
            <div key={p.id} className="row" style={{ justifyContent: 'space-between', padding: '6px 8px', background: 'var(--bg2)', borderRadius: 6 }}>
              <div><b>{p.name}</b><div className="hint">{new Date(p.updatedAt).toLocaleString()}</div></div>
              <div className="row"><button className="primary" onClick={() => open(p.id)}>Open</button>
                <button className="danger" onClick={async () => { if (confirm(`Delete “${p.name}”?`)) { await idbDel('projects', p.id); refresh(); } }}>Delete</button></div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project);
  const sel = useStore((s) => s.selectedTrackId);
  const [what, setWhat] = useState<'mix' | 'stems' | 'track'>('mix');
  const [sr, setSr] = useState<44100 | 48000>(44100);
  const [bits, setBits] = useState<BitDepth>(16);
  const [range, setRange] = useState<'song' | 'loop'>('song');
  const [norm, setNorm] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const end = Math.max(projectEndBeat(project), project.timeSig[0]);
  const from = range === 'loop' ? project.loop.start : 0;
  const to = range === 'loop' ? project.loop.end : end;
  const secs = ((to - from) * 60) / project.bpm;
  const safe = project.name.replace(/[^\w\- ]+/g, '').trim() || 'mathwave';

  const run = async () => {
    try {
      const render = async (trackId?: string) => {
        const b = await renderProject(project, { sampleRate: sr, trackId, fromBeat: from, toBeat: to, includeMaster: !trackId });
        if (norm) {
          const ch = [b.getChannelData(0), b.getChannelData(1)];
          normalizeChannels(ch, -1);
        }
        return audioBufferToWav(b, bits);
      };
      if (what === 'mix') {
        setBusy('Rendering full mix…');
        download(await render(), `${safe}.wav`);
      } else if (what === 'track') {
        const t = project.tracks.find((x) => x.id === sel) ?? project.tracks[0];
        setBusy(`Rendering ${t.name}…`);
        download(await render(t.id), `${safe} - ${t.name}.wav`);
      } else {
        for (const t of project.tracks) {
          setBusy(`Rendering stem: ${t.name}…`);
          download(await render(t.id), `${safe} - ${t.name}.wav`);
          await new Promise((r) => setTimeout(r, 300));
        }
      }
      useStore.getState().toast('Export complete', 'success');
      onClose();
    } catch (e) {
      console.error(e);
      useStore.getState().toast(`Export failed: ${(e as Error).message}`, 'error');
      setBusy(null);
    }
  };
  const selName = project.tracks.find((x) => x.id === sel)?.name ?? project.tracks[0]?.name;
  return (
    <Modal title="Export audio" onClose={onClose} footer={<>
      <button onClick={() => download(projectToMidi(project), `${safe}.mid`)} data-tip="Standard MIDI file with all tracks">Export MIDI instead</button>
      <span className="spacer" />
      <button onClick={onClose}>Cancel</button>
      <button className="primary" disabled={!!busy} onClick={run}>{busy ?? 'Render & download'}</button>
    </>}>
      <div className="col" style={{ gap: 14 }}>
        <div className="row"><span className="label" style={{ width: 90 }}>What</span>
          <div className="seg">
            <button className={what === 'mix' ? 'on' : ''} onClick={() => setWhat('mix')}>Full mix</button>
            <button className={what === 'stems' ? 'on' : ''} onClick={() => setWhat('stems')}>All tracks (stems)</button>
            <button className={what === 'track' ? 'on' : ''} onClick={() => setWhat('track')}>Selected track{selName ? `: ${selName}` : ''}</button>
          </div></div>
        <div className="row"><span className="label" style={{ width: 90 }}>Range</span>
          <div className="seg">
            <button className={range === 'song' ? 'on' : ''} onClick={() => setRange('song')}>Whole song</button>
            <button className={range === 'loop' ? 'on' : ''} onClick={() => setRange('loop')}>Loop region</button>
          </div><span className="hint">{secs.toFixed(1)} s + tail</span></div>
        <div className="row"><span className="label" style={{ width: 90 }}>Sample rate</span>
          <div className="seg">{([44100, 48000] as const).map((r) => <button key={r} className={sr === r ? 'on' : ''} onClick={() => setSr(r)}>{r / 1000} kHz</button>)}</div></div>
        <div className="row"><span className="label" style={{ width: 90 }}>Bit depth</span>
          <div className="seg">{([16, 24, 32] as const).map((b) => <button key={b} className={bits === b ? 'on' : ''} onClick={() => setBits(b)}>{b === 32 ? '32-bit float' : `${b}-bit`}</button>)}</div></div>
        <label className="row"><input type="checkbox" checked={norm} onChange={(e) => setNorm(e.target.checked)} /> Normalize to −1 dBFS</label>
        <div className="hint">Rendering runs faster than real time using an offline audio context — the result is identical to what you hear, without glitches.</div>
      </div>
    </Modal>
  );
}

// ---------------- global keyboard: transport, undo, computer-keyboard piano ----------------
const KEYMAP: Record<string, number> = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16, "'": 17 };

export const liveNotes = new Set<number>();
const liveListeners = new Set<() => void>();
export const onLiveNotes = (f: () => void) => { liveListeners.add(f); return () => { liveListeners.delete(f); }; };
const emitLive = () => liveListeners.forEach((f) => f());

export function liveTrackId(): string | null {
  const s = useStore.getState();
  if (s.view === 'piano' && s.pianoRollClip) return s.pianoRollClip.trackId;
  return s.selectedTrackId ?? s.project.tracks[0]?.id ?? null;
}
export function liveNoteOn(midi: number, vel = 0.8) {
  const id = liveTrackId();
  if (!id) return;
  engine.noteOn(id, midi, vel);
  liveNotes.add(midi); emitLive();
}
export function liveNoteOff(midi: number) {
  const id = liveTrackId();
  if (id) engine.noteOff(id, midi);
  liveNotes.delete(midi); emitLive();
}

function GlobalKeys({ onSave, onExport }: { onSave: () => void; onExport: () => void }) {
  useEffect(() => {
    const down = new Map<string, number>();
    const isTyping = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    };
    const kd = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      const s = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) s.redo(); else s.undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); s.redo(); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); onSave(); return; }
      if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); onExport(); return; }
      if (mod) return;
      const fk = ['F1', 'F2', 'F3', 'F4', 'F5'].indexOf(e.key);
      if (fk >= 0) { e.preventDefault(); s.setView((['studio', 'math', 'synth', 'piano', 'mixer'] as ViewName[])[fk]); return; }
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); return; }
      if (e.key === 'Enter' && !e.repeat) { stopTransport(); return; }
      if (e.key === 'Escape') return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.repeat) { s.setOctave(s.octave - 1); s.toast(`Keyboard octave: C${s.octave - 1}`); return; }
      if (k === 'x' && !e.repeat) { s.setOctave(s.octave + 1); s.toast(`Keyboard octave: C${s.octave + 1}`); return; }
      if (k in KEYMAP) {
        e.preventDefault();
        if (e.repeat || down.has(k)) return;
        const midi = 12 * (s.octave + 1) + KEYMAP[k];
        down.set(k, midi);
        liveNoteOn(midi, e.shiftKey ? 1 : 0.8);
        return;
      }
      if (e.repeat) return;
      if (k === 'r') { toggleRecord(); return; }
      if (k === 'm' && !e.shiftKey) { s.mutate((d) => { d.metronome = !d.metronome; }); return; }
      if (k === 'l') { s.mutate((d) => { d.loop.enabled = !d.loop.enabled; }); return; }
    };
    const ku = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const midi = down.get(k);
      if (midi !== undefined) { down.delete(k); liveNoteOff(midi); }
    };
    const blur = () => { for (const m of down.values()) liveNoteOff(m); down.clear(); };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); window.removeEventListener('blur', blur); };
  }, [onSave, onExport]);

  // Web MIDI input (hardware keyboards), when available
  useEffect(() => {
    const nav = navigator as Navigator & { requestMIDIAccess?: () => Promise<MIDIAccess> };
    if (!nav.requestMIDIAccess) return;
    let access: MIDIAccess | null = null;
    const onMsg = (e: MIDIMessageEvent) => {
      const d = e.data;
      if (!d || d.length < 3) return;
      const type = d[0] & 0xf0;
      if (type === 0x90 && d[2] > 0) liveNoteOn(d[1], d[2] / 127);
      else if (type === 0x80 || (type === 0x90 && d[2] === 0)) liveNoteOff(d[1]);
    };
    nav.requestMIDIAccess().then((a) => {
      access = a;
      a.inputs.forEach((i) => (i.onmidimessage = onMsg));
      a.onstatechange = () => a.inputs.forEach((i) => (i.onmidimessage = onMsg));
    }).catch(() => { /* not permitted */ });
    return () => { access?.inputs.forEach((i) => (i.onmidimessage = null)); };
  }, []);
  return null;
}

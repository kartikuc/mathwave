import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import type { Clip, Track } from '../state/types';
import { useAnimationFrame } from '../ui/controls';
import { LIBRARY } from '../state/presets';
import { audioPeaks, audioDuration as getAudioDuration } from '../audio/buffers';
import { projectEndBeat } from '../audio/sequencer';
import { dbToGain } from '../util/music';

const LANE_H = 66;
const HEADER_W = 270;
const RULER_H = 30;

interface DragState {
  kind: 'move' | 'resize' | 'loop-start' | 'loop-end' | 'loop-new' | 'resize-left';
  trackId?: string;
  clipId?: string;
  startX: number;
  startY: number;
  origStart: number;
  origLen: number;
  origOffset?: number;
  origNotes?: Clip['notes'];
  copy?: boolean;
  moved?: boolean;
}

export function Arrangement({ pxPerBeat }: { pxPerBeat: number }) {
  const project = useStore((s) => s.project);
  const selClip = useStore((s) => s.selectedClipId);
  const selTrack = useStore((s) => s.selectedTrackId);
  const st = useStore.getState;
  const scroller = useRef<HTMLDivElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [ghost, setGhost] = useState<{ start: number; len: number; trackId: string } | null>(null);
  const beatsPerBar = project.timeSig[0];
  const totalBeats = Math.max(project.lengthBars * beatsPerBar, Math.ceil((projectEndBeat(project) + beatsPerBar * 4) / beatsPerBar) * beatsPerBar);
  const width = totalBeats * pxPerBeat;
  const snap = project.quantize > 0 ? project.quantize : 0.25;
  const snapBeat = (b: number, s = Math.max(snap, 0.25)) => Math.round(b / s) * s;

  useAnimationFrame(() => {
    const pos = engine.position();
    if (playhead.current) playhead.current.style.transform = `translateX(${pos * pxPerBeat}px)`;
    // auto-scroll while playing
    const sc = scroller.current;
    if (sc && engine.playing) {
      const x = pos * pxPerBeat;
      const viewW = sc.clientWidth - HEADER_W;
      if (x > sc.scrollLeft + viewW - 40 || x < sc.scrollLeft) sc.scrollLeft = Math.max(0, x - 60);
    }
  });

  // keyboard: delete / duplicate selected clip
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return;
      const s = st();
      if (s.view !== 'studio' || !s.selectedClipId || !s.selectedTrackId) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); s.removeClip(s.selectedTrackId, s.selectedClipId); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); s.duplicateClip(s.selectedTrackId, s.selectedClipId); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [st]);

  const xToBeat = (clientX: number) => {
    const sc = scroller.current!;
    const r = sc.getBoundingClientRect();
    return Math.max(0, (clientX - r.left - HEADER_W + sc.scrollLeft) / pxPerBeat);
  };
  const yToTrack = (clientY: number): Track | null => {
    const sc = scroller.current!;
    const r = sc.getBoundingClientRect();
    const i = Math.floor((clientY - r.top - RULER_H + sc.scrollTop) / LANE_H);
    return project.tracks[i] ?? null;
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const dxBeats = (e.clientX - drag.startX) / pxPerBeat;
    if (Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY) > 3) drag.moved = true;
    const s = st();
    if (drag.kind === 'move' && drag.trackId && drag.clipId) {
      const ns = Math.max(0, snapBeat(drag.origStart + dxBeats));
      const tr = yToTrack(e.clientY);
      setGhost({ start: ns, len: drag.origLen, trackId: tr?.id ?? drag.trackId });
    } else if (drag.kind === 'resize' && drag.trackId && drag.clipId) {
      const nl = Math.max(snap, snapBeat(drag.origLen + dxBeats));
      s.updateClip(drag.trackId, drag.clipId, (c) => { c.length = nl; }, 'resize-' + drag.clipId);
    } else if (drag.kind === 'resize-left' && drag.trackId && drag.clipId) {
      const d = Math.min(drag.origLen - snap, Math.max(-drag.origStart, snapBeat(dxBeats)));
      s.updateClip(drag.trackId, drag.clipId, (c) => {
        c.start = drag.origStart + d;
        c.length = drag.origLen - d;
        if (c.kind === 'audio') c.audioOffset = Math.max(0, (drag.origOffset ?? 0) + (d * 60) / s.project.bpm);
        else if (drag.origNotes) c.notes = drag.origNotes.map((n) => ({ ...n, start: n.start - d }));
      }, 'resizeL-' + drag.clipId);
    } else if (drag.kind === 'loop-start' || drag.kind === 'loop-end' || drag.kind === 'loop-new') {
      const b = snapBeat(xToBeat(e.clientX), 1);
      s.mutate((d) => {
        if (drag.kind === 'loop-start') d.loop.start = Math.min(b, d.loop.end - 1);
        else if (drag.kind === 'loop-end') d.loop.end = Math.max(b, d.loop.start + 1);
        else { const a = snapBeat(drag.origStart, 1); d.loop.start = Math.min(a, b); d.loop.end = Math.max(a, b, Math.min(a, b) + 1); d.loop.enabled = true; }
      }, 'loop');
    }
  };

  const onUp = (e: React.PointerEvent) => {
    const s = st();
    if (drag?.kind === 'move' && drag.trackId && drag.clipId && ghost && drag.moved) {
      if (drag.copy || e.altKey) {
        s.duplicateClip(drag.trackId, drag.clipId);
        const newId = st().selectedClipId!;
        if (ghost.trackId !== drag.trackId) s.moveClipToTrack(drag.trackId, newId, ghost.trackId, ghost.start);
        else s.updateClip(drag.trackId, newId, (cc) => { cc.start = ghost.start; });
      } else if (ghost.trackId !== drag.trackId) s.moveClipToTrack(drag.trackId, drag.clipId, ghost.trackId, ghost.start);
      else s.updateClip(drag.trackId, drag.clipId, (c) => { c.start = ghost.start; });
    }
    if (drag?.kind === 'loop-new' && !drag.moved) engine.seek(snapBeat(drag.origStart, 0.25));
    setDrag(null);
    setGhost(null);
  };

  const bars = Math.ceil(totalBeats / beatsPerBar);

  return (
    <div ref={scroller} className="grow scroll" style={{ position: 'relative', background: 'var(--bg0)' }}
      onPointerMove={onMove} onPointerUp={onUp}>
      <div style={{ position: 'relative', width: HEADER_W + width, minHeight: '100%' }}>
        {/* ruler */}
        <div style={{ position: 'sticky', top: 0, zIndex: 5, display: 'flex', height: RULER_H }}>
          <div style={{ position: 'sticky', left: 0, zIndex: 6, width: HEADER_W, flexShrink: 0, background: 'var(--bg1)', borderBottom: '1px solid var(--line)', borderRight: '1px solid var(--line)', display: 'flex', alignItems: 'center', padding: '0 10px', gap: 6 }}>
            <span className="label">Tracks ({project.tracks.length})</span>
          </div>
          <div data-tip="Click to move the playhead. Drag to set the loop region. Drag the loop edges to adjust."
            style={{ position: 'relative', width, height: RULER_H, background: 'var(--bg1)', borderBottom: '1px solid var(--line)', cursor: 'pointer' }}
            onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); setDrag({ kind: 'loop-new', startX: e.clientX, startY: e.clientY, origStart: xToBeat(e.clientX), origLen: 0 }); }}>
            {project.loop.enabled !== undefined && (
              <div style={{ position: 'absolute', left: project.loop.start * pxPerBeat, width: (project.loop.end - project.loop.start) * pxPerBeat, top: 0, height: 9, background: project.loop.enabled ? 'rgba(92,225,230,0.45)' : 'rgba(120,130,160,0.25)', borderRadius: 2 }}>
                <div style={{ position: 'absolute', left: -4, width: 8, top: 0, bottom: 0, cursor: 'ew-resize' }} onPointerDown={(e) => { e.stopPropagation(); setDrag({ kind: 'loop-start', startX: e.clientX, startY: e.clientY, origStart: 0, origLen: 0 }); }} />
                <div style={{ position: 'absolute', right: -4, width: 8, top: 0, bottom: 0, cursor: 'ew-resize' }} onPointerDown={(e) => { e.stopPropagation(); setDrag({ kind: 'loop-end', startX: e.clientX, startY: e.clientY, origStart: 0, origLen: 0 }); }} />
              </div>
            )}
            {Array.from({ length: bars }, (_, i) => (
              <div key={i} style={{ position: 'absolute', left: i * beatsPerBar * pxPerBeat, top: 10, bottom: 0, borderLeft: '1px solid var(--line2)', paddingLeft: 4, fontSize: 10, color: 'var(--text3)', fontFamily: 'var(--mono)' }}>{i + 1}</div>
            ))}
          </div>
        </div>
        {/* lanes */}
        {project.tracks.map((t) => (
          <div key={t.id} style={{ display: 'flex', height: LANE_H }}>
            <TrackHeader track={t} selected={t.id === selTrack} />
            <div style={{ position: 'relative', width, height: LANE_H, borderBottom: '1px solid var(--line)', background: t.id === selTrack ? 'rgba(92,225,230,0.035)' : undefined }}
              onPointerDown={(e) => { if (e.target === e.currentTarget) st().selectClip(t.id, null); }}
              onDoubleClick={(e) => {
                if (e.target !== e.currentTarget) return;
                const b = Math.floor(xToBeat(e.clientX) / beatsPerBar) * beatsPerBar;
                const id = st().addClip(t.id, b, beatsPerBar * (t.instrument.type === 'drums' ? 1 : 2), [], t.instrument.type === 'drums' ? 'Pattern' : 'Clip');
                if (t.instrument.type !== 'drums') st().openPianoRoll(t.id, id);
              }}>
              <Grid width={width} beats={totalBeats} pxPerBeat={pxPerBeat} perBar={beatsPerBar} />
              {t.clips.map((c) => (
                <ClipView key={c.id} clip={c} track={t} pxPerBeat={pxPerBeat} selected={c.id === selClip}
                  hidden={!!ghost && drag?.clipId === c.id && !(drag.copy)}
                  onDown={(e, kind) => {
                    e.stopPropagation();
                    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
                    st().selectClip(t.id, c.id);
                    setDrag({ kind, trackId: t.id, clipId: c.id, startX: e.clientX, startY: e.clientY, origStart: c.start, origLen: c.length, origOffset: c.audioOffset, origNotes: c.notes, copy: e.altKey });
                  }}
                  onOpen={() => c.kind === 'midi' && (t.instrument.type === 'drums' ? st().selectClip(t.id, c.id) : st().openPianoRoll(t.id, c.id))}
                />
              ))}
              {ghost && ghost.trackId === t.id && (
                <div style={{ position: 'absolute', left: ghost.start * pxPerBeat, width: ghost.len * pxPerBeat, top: 3, bottom: 3, border: '2px dashed var(--accent)', borderRadius: 5, pointerEvents: 'none', background: 'rgba(92,225,230,0.08)' }} />
              )}
            </div>
          </div>
        ))}
        <AddTrackLane width={width} />
        <div ref={playhead} style={{ position: 'absolute', top: 0, bottom: 0, left: HEADER_W, width: 2, background: '#fff', boxShadow: '0 0 8px rgba(92,225,230,0.8)', pointerEvents: 'none', zIndex: 4 }} />
      </div>
    </div>
  );
}

function Grid({ width, beats, pxPerBeat, perBar }: { width: number; beats: number; pxPerBeat: number; perBar: number }) {
  const bg = useMemo(() => `repeating-linear-gradient(90deg, rgba(255,255,255,0.07) 0 1px, transparent 1px ${perBar * pxPerBeat}px), repeating-linear-gradient(90deg, rgba(255,255,255,0.025) 0 1px, transparent 1px ${pxPerBeat}px)`, [pxPerBeat, perBar]);
  return <div style={{ position: 'absolute', inset: 0, width, background: bg, pointerEvents: 'none' }} data-beats={beats} />;
}

function ClipView({ clip, track, pxPerBeat, selected, hidden, onDown, onOpen }: {
  clip: Clip; track: Track; pxPerBeat: number; selected: boolean; hidden: boolean;
  onDown: (e: React.PointerEvent, kind: 'move' | 'resize' | 'resize-left') => void; onOpen: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const w = Math.max(6, clip.length * pxPerBeat);
  const h = LANE_H - 22;
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.floor(w * dpr); c.height = Math.floor(h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(0,0,0,0.55)';
    if (clip.kind === 'midi' && clip.notes.length) {
      const ps = clip.notes.map((n) => n.pitch);
      const lo = Math.min(...ps) - 1, hi = Math.max(...ps) + 1;
      const range = Math.max(8, hi - lo);
      const nh = Math.max(2, Math.min(5, h / range));
      for (const n of clip.notes) {
        if (n.start >= clip.length) continue;
        const y = h - ((n.pitch - lo) / range) * (h - nh) - nh;
        g.globalAlpha = 0.4 + n.vel * 0.6;
        g.fillRect(n.start * pxPerBeat, y, Math.max(2, Math.min(n.dur, clip.length - n.start) * pxPerBeat - 1), nh);
      }
      g.globalAlpha = 1;
    } else if (clip.kind === 'audio' && clip.audioId) {
      const pk = audioPeaks(clip.audioId, 800);
      if (pk) {
        const secPerBeat = 60 / useStore.getState().project.bpm;
        const dur = pk.length;
        const total = getAudioDuration(clip.audioId) || 1;
        for (let x = 0; x < w; x++) {
          const tSec = (clip.audioOffset ?? 0) + (x / pxPerBeat) * secPerBeat;
          const i = Math.floor((tSec / total) * dur);
          if (i >= dur) break;
          const v = pk[i] * (h / 2 - 2);
          g.fillRect(x, h / 2 - v, 1, Math.max(1, v * 2));
        }
      }
    }
  }, [clip, pxPerBeat, w, h]);
  if (hidden) return null;
  return (
    <div onPointerDown={(e) => onDown(e, 'move')} onDoubleClick={(e) => { e.stopPropagation(); onOpen(); }}
      data-tip={clip.kind === 'midi' ? 'Drag to move (Alt = copy), drag edges to resize, double-click to edit notes. Del deletes, Ctrl+D duplicates.' : 'Audio clip: drag to move, edges to trim'}
      style={{
        position: 'absolute', left: clip.start * pxPerBeat, width: w, top: 3, bottom: 3, borderRadius: 5, overflow: 'hidden', cursor: 'grab',
        background: `linear-gradient(180deg, ${track.color}, ${track.color}cc)`, opacity: track.mute ? 0.4 : 1,
        boxShadow: selected ? `0 0 0 2px #fff, 0 0 12px ${track.color}` : 'inset 0 0 0 1px rgba(0,0,0,0.35)',
      }}>
      <div style={{ fontSize: 10, fontWeight: 700, color: '#10131a', padding: '1px 5px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', height: 15 }}>
        {clip.kind === 'audio' ? '🔊 ' : ''}{clip.name}
      </div>
      <canvas ref={ref} style={{ width: w, height: h, pointerEvents: 'none' }} />
      <div onPointerDown={(e) => onDown(e, 'resize-left')} style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 6, cursor: 'ew-resize' }} />
      <div onPointerDown={(e) => onDown(e, 'resize')} style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 7, cursor: 'ew-resize', background: 'rgba(0,0,0,0.15)' }} />
    </div>
  );
}

function TrackHeader({ track: t, selected }: { track: Track; selected: boolean }) {
  const st = useStore.getState;
  const mic = useStore((s) => s.micTrackId === t.id);
  const [editing, setEditing] = useState(false);
  const meter = useRef<HTMLDivElement>(null);
  useAnimationFrame(() => {
    const ch = engine.channels.get(t.id);
    if (!ch || !meter.current) return;
    const [l, r] = ch.peaks();
    const v = Math.max(l, r);
    const db = v > 0 ? 20 * Math.log10(v) : -60;
    meter.current.style.width = `${Math.max(0, Math.min(1, (db + 54) / 60)) * 100}%`;
    meter.current.style.background = db > -1 ? 'var(--bad)' : db > -9 ? 'var(--warn)' : 'var(--good)';
  });
  const instName = t.instrument.type === 'drums' ? t.instrument.kit.name : t.instrument.type === 'physical' ? t.instrument.name : t.instrument.patch.name;
  const categories = useMemo(() => [...new Set(LIBRARY.map((l) => l.category))], []);
  return (
    <div onPointerDown={() => st().selectTrack(t.id)}
      style={{ position: 'sticky', left: 0, zIndex: 3, width: HEADER_W, flexShrink: 0, height: LANE_H, background: selected ? 'var(--bg3)' : 'var(--bg1)', borderBottom: '1px solid var(--line)', borderRight: '1px solid var(--line)', display: 'flex' }}>
      <div style={{ width: 5, background: t.color }} />
      <div style={{ flex: 1, padding: '4px 6px', display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
        <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
          {editing ? (
            <input type="text" autoFocus defaultValue={t.name} style={{ flex: 1, padding: '1px 4px' }}
              onBlur={(e) => { st().updateTrack(t.id, (d) => { d.name = e.target.value || d.name; }); setEditing(false); }}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
          ) : (
            <b style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'text' }} onDoubleClick={() => setEditing(true)} data-tip="Double-click to rename">{t.name}</b>
          )}
          <button className={`small ${t.mute ? 'on' : ''}`} style={t.mute ? { background: 'var(--warn)', borderColor: 'var(--warn)' } : undefined} data-tip="Mute" onClick={() => st().updateTrack(t.id, (d) => { d.mute = !d.mute; })}>M</button>
          <button className={`small ${t.solo ? 'on' : ''}`} data-tip="Solo (hear only soloed tracks)" onClick={() => st().updateTrack(t.id, (d) => { d.solo = !d.solo; })}>S</button>
          <button className="small" style={t.arm ? { background: 'var(--rec)', borderColor: 'var(--rec)', color: '#fff' } : undefined} data-tip="Record arm: keyboard/MIDI notes are recorded into this track" onClick={() => st().updateTrack(t.id, (d) => { d.arm = !d.arm; })}>●</button>
          <button className="small" style={mic ? { background: 'var(--accent3)', borderColor: 'var(--accent3)', color: '#000' } : undefined} data-tip="Microphone input: when recording, audio from your mic is captured onto this track" onClick={() => st().setMicTrack(mic ? null : t.id)}>🎤</button>
        </div>
        <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
          <select value={t.presetId ?? ''} style={{ flex: 1, minWidth: 0, fontSize: 11, padding: '1px 2px' }} data-tip={`Instrument: ${instName}`}
            onChange={(e) => { if (e.target.value) st().setTrackInstrument(t.id, e.target.value); }}>
            <option value="">{instName}{t.presetId ? '' : ' (custom)'}</option>
            {categories.map((c) => (
              <optgroup key={c} label={c}>
                {LIBRARY.filter((l) => l.category === c).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </optgroup>
            ))}
          </select>
          <TrackMenu track={t} />
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
          <input type="range" min={-60} max={6} step={0.5} value={t.volume} style={{ flex: 1, height: 14 }} data-tip={`Volume ${t.volume.toFixed(1)} dB (double-click: 0 dB)`}
            onDoubleClick={() => st().updateTrack(t.id, (d) => { d.volume = 0; })}
            onChange={(e) => st().updateTrack(t.id, (d) => { d.volume = parseFloat(e.target.value); }, 'vol-' + t.id)} />
          <input type="range" min={-1} max={1} step={0.02} value={t.pan} style={{ width: 46, height: 14 }} data-tip={`Pan ${t.pan === 0 ? 'center' : t.pan < 0 ? `${Math.round(-t.pan * 100)}% L` : `${Math.round(t.pan * 100)}% R`} (double-click: center)`}
            onDoubleClick={() => st().updateTrack(t.id, (d) => { d.pan = 0; })}
            onChange={(e) => st().updateTrack(t.id, (d) => { d.pan = parseFloat(e.target.value); }, 'pan-' + t.id)} />
        </div>
        <div style={{ height: 3, background: '#0a0c10', borderRadius: 2, overflow: 'hidden' }}><div ref={meter} style={{ height: '100%', width: 0, transition: 'width 0.05s' }} /></div>
      </div>
    </div>
  );
}

function TrackMenu({ track: t }: { track: Track }) {
  const [open, setOpen] = useState(false);
  const st = useStore.getState;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const act = (f: () => void) => () => { setOpen(false); f(); };
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="small icon" data-tip="Track options" onClick={() => setOpen(!open)}>⋯</button>
      {open && (
        <div className="menu" style={{ left: 'auto', right: 0 }}>
          {t.instrument.type === 'synth' && <button onClick={act(() => { st().selectTrack(t.id); st().setView('synth'); })}>Edit sound in Synth Lab</button>}
          {t.instrument.type === 'synth' && t.instrument.patch.oscs.some((o) => o.wave === 'math' || o.wave === 'spectral') && <button onClick={act(() => { st().selectTrack(t.id); st().setView('math'); })}>Edit equation in Math Synth</button>}
          <button onClick={act(() => { st().selectTrack(t.id); st().setView('mixer'); })}>Effects &amp; mixer…</button>
          <button onClick={act(() => {
            const p = st().project;
            const end = t.clips.reduce((a, c) => Math.max(a, c.start + c.length), 0);
            const id = st().addClip(t.id, end, p.timeSig[0] * 2, [], 'Clip');
            if (t.instrument.type !== 'drums') st().openPianoRoll(t.id, id);
          })}>New clip at end</button>
          <hr />
          <button onClick={act(() => st().duplicateTrack(t.id))}>Duplicate track</button>
          <button onClick={act(() => {
            const colors = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#38d9a9', '#4dabf7', '#748ffc', '#b197fc', '#f783ac'];
            st().updateTrack(t.id, (d) => { d.color = colors[(colors.indexOf(d.color) + 1) % colors.length]; });
          })}>Change color</button>
          <button className="danger" onClick={act(() => { if (confirm(`Delete track “${t.name}”?`)) st().removeTrack(t.id); })}>Delete track</button>
        </div>
      )}
    </div>
  );
}

function AddTrackLane({ width }: { width: number }) {
  const st = useStore.getState;
  const categories = useMemo(() => [...new Set(LIBRARY.map((l) => l.category))], []);
  return (
    <div style={{ display: 'flex', height: 44 }}>
      <div style={{ position: 'sticky', left: 0, zIndex: 3, width: HEADER_W, flexShrink: 0, padding: 8, background: 'var(--bg0)', borderRight: '1px solid var(--line)' }}>
        <select value="" style={{ width: '100%' }} data-tip="Add a new track with an instrument" onChange={(e) => { if (e.target.value) st().addTrack(e.target.value); }}>
          <option value="">＋ Add track…</option>
          {categories.map((c) => (
            <optgroup key={c} label={c}>{LIBRARY.filter((l) => l.category === c).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</optgroup>
          ))}
        </select>
      </div>
      <div style={{ width }} />
    </div>
  );
}

export { HEADER_W, dbToGain };

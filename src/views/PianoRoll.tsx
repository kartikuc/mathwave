import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import type { Clip, Note, Track } from '../state/types';
import { useAnimationFrame, useElementSize, useHiDPICanvas, Knob } from '../ui/controls';
import { CHORD_TYPES, inScale, isBlackKey, noteName, snapToScale, NOTE_NAMES, SCALES } from '../util/music';
import { uid } from '../util/id';
import { arpeggiate, ArpMode, vary, VARIATIONS, VariationKind } from '../util/assist';
import { liveNotes, onLiveNotes } from '../ui/TopBar';

const KEY_W = 64;
const RULER_H = 22;
const VEL_H = 80;

type Drag =
  | { kind: 'move'; x0: number; y0: number; dBeat: number; dPitch: number; copy: boolean; ids: Set<string> }
  | { kind: 'resize'; x0: number; dBeat: number; ids: Set<string> }
  | { kind: 'select'; x0: number; y0: number; x1: number; y1: number; add: boolean }
  | { kind: 'vel'; }
  | { kind: 'clipLen'; len: number };

let clipboard: Note[] = [];

export function PianoRoll() {
  const project = useStore((s) => s.project);
  const prc = useStore((s) => s.pianoRollClip);
  const selTrackId = useStore((s) => s.selectedTrackId);
  const st = useStore.getState;

  // resolve the clip being edited
  let track: Track | undefined, clip: Clip | undefined;
  if (prc) { track = project.tracks.find((t) => t.id === prc.trackId); clip = track?.clips.find((c) => c.id === prc.clipId && c.kind === 'midi'); }
  if (!clip) {
    track = project.tracks.find((t) => t.id === selTrackId) ?? project.tracks.find((t) => t.clips.some((c) => c.kind === 'midi'));
    clip = track?.clips.find((c) => c.kind === 'midi' && c.id === st().selectedClipId) ?? track?.clips.find((c) => c.kind === 'midi');
  }

  if (!track || !clip) {
    return (
      <div className="view"><div className="empty">
        <div style={{ fontSize: 40 }}>▤</div>
        <div>No clip to edit. Double-click a clip in the Studio, or create one here.</div>
        {track && <button className="primary" onClick={() => { const id = st().addClip(track!.id, 0, 8, [], 'Clip'); st().openPianoRoll(track!.id, id); }}>Create clip on “{track.name}”</button>}
      </div></div>
    );
  }
  return <PianoRollEditor key={clip.id} track={track} clip={clip} />;
}

function PianoRollEditor({ track, clip }: { track: Track; clip: Clip }) {
  const project = useStore((s) => s.project);
  const st = useStore.getState;
  const { root, scale } = project.key;
  const [pxBeat, setPxBeat] = useState(70);
  const [rowH, setRowH] = useState(14);
  const [scroll, setScroll] = useState({ x: 0, y: (127 - 84) * 14 });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [tool, setTool] = useState<'draw' | 'select'>('draw');
  const [newLen, setNewLen] = useState(0.5);
  const [chord, setChord] = useState('');
  const [newVel, setNewVel] = useState(0.8);
  const [scaleLock, setScaleLock] = useState(false);
  const [arpMode, setArpMode] = useState<ArpMode>('up');
  const [arpRate, setArpRate] = useState(0.25);
  const [varKind, setVarKind] = useState<VariationKind>('gentle');
  const drag = useRef<Drag | null>(null);
  const [, force] = useState(0);
  const rerender = () => force((n) => n + 1);
  const [box, size] = useElementSize<HTMLDivElement>();
  const gridW = Math.max(10, size.w - KEY_W), gridH = Math.max(10, size.h - RULER_H - VEL_H);
  const { ref: cref, ctx2d } = useHiDPICanvas(size.w, size.h);
  const snap = project.quantize > 0 ? project.quantize : 0;
  const isDrum = track.instrument.type === 'drums';
  const drumNames = useMemo(() => {
    const m = new Map<number, string>();
    if (track.instrument.type === 'drums') track.instrument.kit.pads.forEach((p) => m.set(p.note, p.name));
    return m;
  }, [track.instrument]);

  // center view on existing notes initially
  useEffect(() => {
    if (clip.notes.length) {
      const avg = clip.notes.reduce((a, n) => a + n.pitch, 0) / clip.notes.length;
      setScroll((s) => ({ ...s, y: Math.max(0, (127 - avg) * rowH - gridH / 2) }));
    } else if (isDrum) setScroll((s) => ({ ...s, y: (127 - 60) * rowH }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gridH > 10]);
  useEffect(() => onLiveNotes(rerender), []);

  const commit = (notes: Note[], key?: string) => st().updateClip(track.id, clip.id, (c) => { c.notes = notes; }, key);
  const snapB = (b: number) => (snap ? Math.round(b / snap) * snap : b);
  const floorB = (b: number) => (snap ? Math.floor(b / snap) * snap : b);
  const xToBeat = (x: number) => (x - KEY_W + scroll.x) / pxBeat;
  const yToPitch = (y: number) => 127 - Math.floor((y - RULER_H + scroll.y) / rowH);
  const beatToX = (b: number) => KEY_W + b * pxBeat - scroll.x;
  const pitchToY = (p: number) => RULER_H + (127 - p) * rowH - scroll.y;

  /** Notes as they should be displayed (applying an in-progress drag). */
  const displayNotes = (): Note[] => {
    const d = drag.current;
    if (!d) return clip.notes;
    if (d.kind === 'move') {
      const moved = clip.notes.filter((n) => d.ids.has(n.id)).map((n) => ({ ...n, id: d.copy ? n.id + '_c' : n.id, start: Math.max(0, n.start + d.dBeat), pitch: Math.max(0, Math.min(127, n.pitch + d.dPitch)) }));
      const rest = d.copy ? clip.notes : clip.notes.filter((n) => !d.ids.has(n.id));
      return [...rest, ...moved];
    }
    if (d.kind === 'resize') return clip.notes.map((n) => (d.ids.has(n.id) ? { ...n, dur: Math.max(snap || 0.0625, n.dur + d.dBeat) } : n));
    return clip.notes;
  };

  useAnimationFrame(() => {
    const g = ctx2d();
    if (!g || !size.w) return;
    const W = size.w, H = size.h;
    const notes = displayNotes();
    const len = drag.current?.kind === 'clipLen' ? drag.current.len : clip.length;
    g.fillStyle = '#0b0d12'; g.fillRect(0, 0, W, H);
    // rows
    const pTop = yToPitch(RULER_H), pBot = yToPitch(RULER_H + gridH);
    for (let p = pTop; p >= Math.max(0, pBot - 1); p--) {
      const y = pitchToY(p);
      const black = isBlackKey(p);
      const ins = inScale(p, root, scale) && scale !== 'chromatic';
      g.fillStyle = ins ? (black ? '#161b28' : '#1a2030') : black ? '#0e1118' : '#121620';
      if (isDrum) g.fillStyle = drumNames.has(p) ? '#1a2030' : '#0e1118';
      g.fillRect(KEY_W, y, gridW, rowH);
      if (((p - root) % 12 + 12) % 12 === 0 && scale !== 'chromatic' && !isDrum) { g.fillStyle = 'rgba(92,225,230,0.06)'; g.fillRect(KEY_W, y, gridW, rowH); }
      g.fillStyle = p % 12 === 0 ? '#2b3249' : '#151a25';
      g.fillRect(KEY_W, y + rowH - 1, gridW, 1);
    }
    // beat lines
    const bpb = project.timeSig[0];
    const b0 = Math.floor(xToBeat(KEY_W)), b1 = Math.ceil(xToBeat(W));
    const sub = snap && snap * pxBeat >= 6 ? snap : pxBeat > 40 ? 0.25 : 1;
    for (let b = Math.floor(b0 / sub) * sub; b <= b1; b += sub) {
      const x = Math.round(beatToX(b)) + 0.5;
      const isBar = Math.abs(b % bpb) < 1e-6, isBeat = Math.abs(b % 1) < 1e-6;
      g.strokeStyle = isBar ? '#3a4360' : isBeat ? '#232a3c' : '#181d29';
      g.beginPath(); g.moveTo(x, RULER_H); g.lineTo(x, RULER_H + gridH); g.stroke();
    }
    // beyond clip end
    const endX = beatToX(len);
    if (endX < W) { g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(Math.max(KEY_W, endX), RULER_H, W - endX, gridH); }
    // notes
    for (const n of notes) {
      const x = beatToX(n.start), y = pitchToY(n.pitch), w = Math.max(3, n.dur * pxBeat);
      if (x + w < KEY_W || x > W || y + rowH < RULER_H || y > RULER_H + gridH) continue;
      const selected = sel.has(n.id) || sel.has(n.id.replace(/_c$/, ''));
      g.fillStyle = selected ? '#ffffff' : track.color;
      g.globalAlpha = 0.55 + n.vel * 0.45;
      g.fillRect(x + 0.5, y + 1, w - 1, rowH - 2);
      g.globalAlpha = 1;
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(x + w - 4, y + 1, 3, rowH - 2);
      if (w > 30 && rowH >= 12) { g.fillStyle = '#0b0d12'; g.font = '9px sans-serif'; g.fillText(isDrum ? (drumNames.get(n.pitch) ?? noteName(n.pitch)) : noteName(n.pitch), x + 3, y + rowH - 3); }
      if (n.start >= len) { g.strokeStyle = '#ff6b6b'; g.strokeRect(x, y + 1, w, rowH - 2); }
    }
    // selection rectangle
    const d = drag.current;
    if (d?.kind === 'select') {
      g.strokeStyle = '#5ce1e6'; g.fillStyle = 'rgba(92,225,230,0.1)';
      const x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1);
      g.fillRect(x, y, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
      g.strokeRect(x + 0.5, y + 0.5, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
    }
    // playhead
    const pos = engine.position() - clip.start;
    if (pos >= 0 && pos <= len + 0.01) {
      const x = beatToX(pos);
      if (x >= KEY_W) { g.fillStyle = '#fff'; g.fillRect(x, RULER_H, 1.5, gridH + VEL_H); }
    }
    // keyboard
    for (let p = pTop; p >= Math.max(0, pBot - 1); p--) {
      const y = pitchToY(p);
      const black = isBlackKey(p);
      const live = liveNotes.has(p);
      g.fillStyle = live ? '#5ce1e6' : isDrum ? (drumNames.has(p) ? '#cfd6ea' : '#555c70') : black ? '#1b1f2b' : '#d8deee';
      g.fillRect(0, y, KEY_W - 1, rowH - 1);
      if (!isDrum && !black && scale !== 'chromatic' && inScale(p, root, scale)) { g.fillStyle = '#5ce1e6'; g.fillRect(KEY_W - 5, y + 1, 3, rowH - 3); }
      if (isDrum ? drumNames.has(p) : p % 12 === 0 || rowH >= 14) {
        g.fillStyle = black && !isDrum ? '#9aa3bd' : '#141821';
        g.font = '9px sans-serif';
        if (rowH >= 10) g.fillText(isDrum ? (drumNames.get(p) ?? '') : noteName(p), 4, y + rowH - 3);
      }
    }
    // ruler
    g.fillStyle = '#141821'; g.fillRect(0, 0, W, RULER_H);
    g.fillStyle = '#6b7390'; g.font = '10px ui-monospace, monospace';
    for (let b = Math.max(0, Math.floor(b0 / bpb) * bpb); b <= b1; b += bpb) {
      const x = beatToX(b);
      if (x < KEY_W) continue;
      g.fillRect(x, 12, 1, RULER_H - 12);
      g.fillText(String(Math.floor((clip.start + b) / bpb) + 1), x + 3, 12);
    }
    g.fillStyle = '#ffb86b';
    const ex = beatToX(len);
    if (ex >= KEY_W) { g.beginPath(); g.moveTo(ex, RULER_H); g.lineTo(ex - 7, 6); g.lineTo(ex + 7, 6); g.fill(); g.fillRect(ex, 0, 1, RULER_H); }
    g.fillStyle = '#141821'; g.fillRect(0, 0, KEY_W, RULER_H);
    g.fillStyle = '#6b7390'; g.fillText(isDrum ? 'DRUMS' : 'NOTES', 8, 15);
    // velocity lane
    const vy = RULER_H + gridH;
    g.fillStyle = '#10131a'; g.fillRect(0, vy, W, VEL_H);
    g.fillStyle = '#2a3045'; g.fillRect(0, vy, W, 1);
    g.fillStyle = '#6b7390'; g.fillText('VELOCITY', 6, vy + 14);
    for (const n of notes) {
      const x = beatToX(n.start);
      if (x < KEY_W - 2 || x > W) continue;
      const h = n.vel * (VEL_H - 14);
      g.fillStyle = sel.has(n.id) ? '#fff' : track.color;
      g.fillRect(x, vy + VEL_H - h - 2, 4, h);
      g.beginPath(); g.arc(x + 2, vy + VEL_H - h - 2, 3, 0, Math.PI * 2); g.fill();
    }
  });

  const hitNote = (x: number, y: number): { note: Note; edge: boolean } | null => {
    const b = xToBeat(x), p = yToPitch(y);
    for (let i = clip.notes.length - 1; i >= 0; i--) {
      const n = clip.notes[i];
      if (n.pitch === p && b >= n.start && b < n.start + n.dur) {
        const edge = beatToX(n.start + n.dur) - x < Math.min(8, n.dur * pxBeat * 0.4);
        return { note: n, edge };
      }
    }
    return null;
  };

  const audition = (p: number, vel = 0.8) => { engine.noteOn(track.id, p, vel); setTimeout(() => engine.noteOff(track.id, p), 220); };

  const onDown = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    // ruler: clip length handle / seek
    if (y < RULER_H) {
      if (Math.abs(x - beatToX(clip.length)) < 9) { drag.current = { kind: 'clipLen', len: clip.length }; return; }
      if (x > KEY_W) engine.seek(clip.start + Math.max(0, snapB(xToBeat(x))));
      return;
    }
    // keyboard
    if (x < KEY_W && y < RULER_H + gridH) { audition(yToPitch(y)); return; }
    // velocity lane
    if (y > RULER_H + gridH) { drag.current = { kind: 'vel' }; velPaint(x, y); return; }
    const hit = hitNote(x, y);
    if (e.button === 2) { if (hit) { commit(clip.notes.filter((n) => n.id !== hit.note.id)); } return; }
    if (hit) {
      let ids = sel;
      if (e.shiftKey) { ids = new Set(sel); ids.has(hit.note.id) ? ids.delete(hit.note.id) : ids.add(hit.note.id); }
      else if (!sel.has(hit.note.id)) ids = new Set([hit.note.id]);
      setSel(ids);
      if (hit.edge) drag.current = { kind: 'resize', x0: x, dBeat: 0, ids };
      else { drag.current = { kind: 'move', x0: x, y0: y, dBeat: 0, dPitch: 0, copy: e.altKey, ids }; audition(hit.note.pitch, hit.note.vel); }
      return;
    }
    if (tool === 'select' || e.shiftKey || e.ctrlKey) { drag.current = { kind: 'select', x0: x, y0: y, x1: x, y1: y, add: e.shiftKey }; return; }
    // draw new note (or chord)
    let pitch = yToPitch(y);
    if (scaleLock && !isDrum) pitch = snapToScale(pitch, root, scale);
    const start = Math.max(0, floorB(xToBeat(x)));
    const intervals = chord && !isDrum ? CHORD_TYPES[chord].intervals : [0];
    const created: Note[] = intervals.map((iv) => {
      let p = pitch + iv;
      if (scaleLock && chord) p = snapToScale(p, root, scale);
      return { id: uid('n'), pitch: Math.min(127, p), start, dur: isDrum ? 0.25 : newLen, vel: newVel };
    });
    commit([...clip.notes, ...created]);
    created.forEach((n) => audition(n.pitch, n.vel));
    const ids = new Set(created.map((n) => n.id));
    setSel(ids);
    drag.current = isDrum ? null : { kind: 'resize', x0: x, dBeat: 0, ids };
  };

  const velPaint = (x: number, y: number) => {
    const vel = Math.max(0.02, Math.min(1, (RULER_H + gridH + VEL_H - 2 - y) / (VEL_H - 14)));
    const b = xToBeat(x);
    const tol = 6 / pxBeat;
    const targets = clip.notes.filter((n) => Math.abs(n.start - b) < tol && (sel.size === 0 || sel.has(n.id) || !clip.notes.some((m) => sel.has(m.id) && Math.abs(m.start - b) < tol)));
    if (!targets.length) return;
    const ids = new Set(targets.map((n) => n.id));
    commit(clip.notes.map((n) => (ids.has(n.id) ? { ...n, vel } : n)), 'vel-paint');
  };

  const onMove = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const d = drag.current;
    const el = e.currentTarget as HTMLElement;
    if (!d) {
      const hit = y > RULER_H && y < RULER_H + gridH && x > KEY_W ? hitNote(x, y) : null;
      el.style.cursor = hit ? (hit.edge ? 'ew-resize' : 'grab') : y < RULER_H && Math.abs(x - beatToX(clip.length)) < 9 ? 'ew-resize' : tool === 'draw' && x > KEY_W && y < RULER_H + gridH ? 'crosshair' : 'default';
      return;
    }
    if (d.kind === 'move') {
      const db = snapB((x - d.x0) / pxBeat);
      const dp = Math.round((d.y0 - y) / rowH);
      if (dp !== d.dPitch) { const n = clip.notes.find((nn) => d.ids.has(nn.id)); if (n) audition(n.pitch + dp, n.vel); }
      d.dBeat = db; d.dPitch = dp;
    } else if (d.kind === 'resize') d.dBeat = snapB((x - d.x0) / pxBeat);
    else if (d.kind === 'select') { d.x1 = x; d.y1 = y; }
    else if (d.kind === 'vel') velPaint(x, y);
    else if (d.kind === 'clipLen') d.len = Math.max(project.timeSig[0] / 4, Math.round(xToBeat(x) / (snap || 0.25)) * (snap || 0.25));
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'move' && (d.dBeat || d.dPitch)) {
      if (d.copy) {
        const copies = clip.notes.filter((n) => d.ids.has(n.id)).map((n) => ({ ...n, id: uid('n'), start: Math.max(0, n.start + d.dBeat), pitch: n.pitch + d.dPitch }));
        commit([...clip.notes, ...copies]);
        setSel(new Set(copies.map((n) => n.id)));
      } else commit(clip.notes.map((n) => (d.ids.has(n.id) ? { ...n, start: Math.max(0, n.start + d.dBeat), pitch: Math.max(0, Math.min(127, n.pitch + d.dPitch)) } : n)));
    } else if (d.kind === 'resize' && d.dBeat) {
      commit(clip.notes.map((n) => (d.ids.has(n.id) ? { ...n, dur: Math.max(snap || 0.0625, n.dur + d.dBeat) } : n)));
      const n = clip.notes.find((nn) => d.ids.has(nn.id));
      if (n && !isDrum) setNewLen(Math.max(snap || 0.0625, n.dur + d.dBeat));
    } else if (d.kind === 'select') {
      const bA = xToBeat(Math.min(d.x0, d.x1)), bB = xToBeat(Math.max(d.x0, d.x1));
      const pA = yToPitch(Math.max(d.y0, d.y1)), pB = yToPitch(Math.min(d.y0, d.y1));
      const ids = new Set(d.add ? sel : []);
      clip.notes.forEach((n) => { if (n.pitch >= pA && n.pitch <= pB && n.start + n.dur > bA && n.start < bB) ids.add(n.id); });
      setSel(ids);
    } else if (d.kind === 'clipLen') st().updateClip(track.id, clip.id, (c) => { c.length = d.len; });
    rerender();
  };

  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      if (e.shiftKey) setRowH((h) => Math.max(6, Math.min(30, h + (e.deltaY < 0 ? 1 : -1))));
      else setPxBeat((p) => Math.max(10, Math.min(400, p * (e.deltaY < 0 ? 1.12 : 1 / 1.12))));
      return;
    }
    const dx = e.shiftKey ? e.deltaY : e.deltaX;
    const dy = e.shiftKey ? 0 : e.deltaY;
    setScroll((s) => ({ x: Math.max(0, s.x + dx), y: Math.max(0, Math.min(128 * rowH - gridH, s.y + dy)) }));
  };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const h = (e: WheelEvent) => e.preventDefault();
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, [box]);

  // ---- operations ----
  const selected = () => clip.notes.filter((n) => sel.has(n.id));
  const targetNotes = () => (sel.size ? selected() : clip.notes);
  const replaceTargets = (fn: (ns: Note[]) => Note[]) => {
    const tgt = targetNotes();
    const ids = new Set(tgt.map((n) => n.id));
    const out = fn(tgt);
    commit([...clip.notes.filter((n) => !ids.has(n.id)), ...out]);
    if (sel.size) setSel(new Set(out.map((n) => n.id)));
  };
  const quantizeTime = () => replaceTargets((ns) => ns.map((n) => ({ ...n, start: Math.round(n.start / (snap || 0.25)) * (snap || 0.25), dur: Math.max(snap || 0.25, Math.round(n.dur / (snap || 0.25)) * (snap || 0.25)) })));
  const quantizeScale = () => replaceTargets((ns) => ns.map((n) => ({ ...n, pitch: snapToScale(n.pitch, root, scale) })));
  const transpose = (d: number) => replaceTargets((ns) => ns.map((n) => ({ ...n, pitch: Math.max(0, Math.min(127, n.pitch + d)) })));
  const legato = () => replaceTargets((ns) => {
    const sorted = [...ns].sort((a, b) => a.start - b.start);
    return sorted.map((n) => { const next = sorted.find((m) => m.start > n.start + 1e-6); return { ...n, dur: next ? next.start - n.start : n.dur }; });
  });
  const humanize = () => replaceTargets((ns) => ns.map((n) => ({ ...n, start: Math.max(0, n.start + (Math.random() - 0.5) * 0.03), vel: Math.max(0.1, Math.min(1, n.vel + (Math.random() - 0.5) * 0.2)) })));

  // keyboard shortcuts
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return;
      const mod = e.ctrlKey || e.metaKey;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel.size) { e.preventDefault(); commit(clip.notes.filter((n) => !sel.has(n.id))); setSel(new Set()); }
      else if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); setSel(new Set(clip.notes.map((n) => n.id))); }
      else if (mod && e.key.toLowerCase() === 'c') { clipboard = selected().map((n) => ({ ...n })); st().toast(`Copied ${clipboard.length} notes`); }
      else if (mod && e.key.toLowerCase() === 'v' && clipboard.length) {
        e.preventDefault();
        const minStart = Math.min(...clipboard.map((n) => n.start));
        const pos = engine.position() - clip.start;
        const at = pos > 0 && pos < clip.length ? floorB(pos) : sel.size ? Math.max(...selected().map((n) => n.start + n.dur)) : minStart;
        const pasted = clipboard.map((n) => ({ ...n, id: uid('n'), start: n.start - minStart + at }));
        commit([...clip.notes, ...pasted]);
        setSel(new Set(pasted.map((n) => n.id)));
      } else if (mod && e.key.toLowerCase() === 'd' && sel.size) {
        e.preventDefault();
        const s = selected();
        const span = Math.max(...s.map((n) => n.start + n.dur)) - Math.min(...s.map((n) => n.start));
        const span2 = snap ? Math.ceil(span / snap) * snap : span;
        const dup = s.map((n) => ({ ...n, id: uid('n'), start: n.start + span2 }));
        commit([...clip.notes, ...dup]);
        setSel(new Set(dup.map((n) => n.id)));
      } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && clip.notes.length) {
        e.preventDefault();
        transpose((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1));
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && sel.size) {
        e.preventDefault();
        const d = (e.key === 'ArrowRight' ? 1 : -1) * (snap || 0.25);
        replaceTargets((ns) => ns.map((n) => ({ ...n, start: Math.max(0, n.start + d) })));
      } else if (!mod && e.key.toLowerCase() === 'q') quantizeTime();
      else if (!mod && e.key.toLowerCase() === 'b') setTool('draw');
      else if (!mod && e.key.toLowerCase() === 'v') setTool('select');
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const trackClips = track.clips.filter((c) => c.kind === 'midi');
  return (
    <div className="view">
      <div className="row" style={{ padding: '6px 10px', borderBottom: '1px solid var(--line)', background: 'var(--bg1)', gap: 8 }}>
        <span style={{ width: 10, height: 10, borderRadius: 3, background: track.color }} />
        <select value={track.id} onChange={(e) => { const t = project.tracks.find((x) => x.id === e.target.value); const c = t?.clips.find((x) => x.kind === 'midi'); if (t && c) st().openPianoRoll(t.id, c.id); else if (t) { const id = st().addClip(t.id, 0, 8, [], 'Clip'); st().openPianoRoll(t.id, id); } }} data-tip="Track">
          {project.tracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <select value={clip.id} onChange={(e) => st().openPianoRoll(track.id, e.target.value)} data-tip="Clip on this track">
          {trackClips.map((c) => <option key={c.id} value={c.id}>{c.name} · bar {Math.floor(c.start / project.timeSig[0]) + 1}</option>)}
        </select>
        <input type="text" value={clip.name} style={{ width: 130 }} onChange={(e) => st().updateClip(track.id, clip.id, (c) => { c.name = e.target.value; }, 'clipname')} onKeyDown={(e) => e.stopPropagation()} data-tip="Clip name" />
        <div className="seg">
          <button className={tool === 'draw' ? 'on' : ''} onClick={() => setTool('draw')} data-tip="Draw tool (B): click empty space to add notes">✎ Draw</button>
          <button className={tool === 'select' ? 'on' : ''} onClick={() => setTool('select')} data-tip="Select tool (V): drag a rectangle to select. Shift+drag works in Draw mode too.">⬚ Select</button>
        </div>
        <label className="field" data-tip="Grid snap">Snap
          <select value={project.quantize} onChange={(e) => st().mutate((d) => { d.quantize = Number(e.target.value); })}>
            <option value={1}>1/4</option><option value={0.5}>1/8</option><option value={1 / 3}>1/8T</option><option value={0.25}>1/16</option><option value={0.125}>1/32</option><option value={0}>Off</option>
          </select>
        </label>
        <label className="field" data-tip="Length of new notes (drag a note's right edge to change; new notes reuse the last length)">Length
          <select value={newLen} onChange={(e) => setNewLen(Number(e.target.value))}>
            {[[4, '1 bar'], [2, '1/2'], [1, '1/4'], [0.5, '1/8'], [0.25, '1/16'], [0.125, '1/32']].map(([v, l]) => <option key={l} value={v}>{l}</option>)}
            {![4, 2, 1, 0.5, 0.25, 0.125].includes(newLen) && <option value={newLen}>{newLen.toFixed(2)} beats</option>}
          </select>
        </label>
        {!isDrum && (
          <label className="field" data-tip="Chord input: each click places a whole chord">Chord
            <select value={chord} onChange={(e) => setChord(e.target.value)}>
              <option value="">Single note</option>
              {Object.entries(CHORD_TYPES).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}
            </select>
          </label>
        )}
        {!isDrum && <label className="field" data-tip={`Only place notes in ${NOTE_NAMES[root]} ${SCALES[scale]?.name}`}><input type="checkbox" checked={scaleLock} onChange={(e) => setScaleLock(e.target.checked)} />Scale lock</label>}
        <Knob label="New vel" value={newVel} min={0.05} max={1} def={0.8} size={26} onChange={setNewVel} tip="Velocity (loudness) of new notes" />
        <span className="spacer" />
        <label className="field" data-tip="Horizontal zoom (Ctrl+wheel)">↔<input type="range" min={10} max={400} value={pxBeat} onChange={(e) => setPxBeat(Number(e.target.value))} style={{ width: 70 }} /></label>
        <label className="field" data-tip="Vertical zoom (Ctrl+Shift+wheel)">↕<input type="range" min={6} max={30} value={rowH} onChange={(e) => setRowH(Number(e.target.value))} style={{ width: 50 }} /></label>
      </div>
      <div className="row" style={{ padding: '5px 10px', borderBottom: '1px solid var(--line)', background: 'var(--bg1)', gap: 6 }}>
        <span className="label">{sel.size ? `${sel.size} selected` : 'All notes'}</span>
        <button className="small" onClick={quantizeTime} data-tip="Snap note starts & lengths to the grid (Q)">Quantize</button>
        {!isDrum && <button className="small" onClick={quantizeScale} data-tip={`Move notes to the nearest note in ${NOTE_NAMES[root]} ${SCALES[scale]?.name}`}>To scale</button>}
        <button className="small" onClick={() => transpose(-12)}>−Oct</button>
        <button className="small" onClick={() => transpose(-1)}>−1</button>
        <button className="small" onClick={() => transpose(1)}>+1</button>
        <button className="small" onClick={() => transpose(12)}>+Oct</button>
        {!isDrum && <button className="small" onClick={legato} data-tip="Extend each note until the next one">Legato</button>}
        <button className="small" onClick={humanize} data-tip="Tiny random timing & velocity changes">Humanize</button>
        {!isDrum && <>
          <span className="label" style={{ marginLeft: 8 }}>Arp</span>
          <select value={arpMode} onChange={(e) => setArpMode(e.target.value as ArpMode)}>
            <option value="up">Up</option><option value="down">Down</option><option value="updown">Up-down</option><option value="random">Random</option>
          </select>
          <select value={arpRate} onChange={(e) => setArpRate(Number(e.target.value))}><option value={0.5}>1/8</option><option value={0.25}>1/16</option><option value={0.125}>1/32</option><option value={1 / 3}>1/8T</option></select>
          <button className="small" data-tip="Turn chords (overlapping notes) into arpeggios" onClick={() => replaceTargets((ns) => arpeggiate(ns, arpMode, arpRate, 1))}>Arpeggiate</button>
        </>}
        <span className="label" style={{ marginLeft: 8 }}>Variation</span>
        <select value={varKind} onChange={(e) => setVarKind(e.target.value as VariationKind)}>{VARIATIONS.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
        <button className="small" data-tip="Create a variation of the pattern as a NEW clip right after this one" onClick={() => {
          const notes = vary(clip.notes, varKind, root, scale === 'chromatic' ? 'major' : scale, clip.length);
          const id = st().addClip(track.id, clip.start + clip.length, clip.length, notes.map(({ id: _i, ...n }) => n), `${clip.name} (var)`);
          st().openPianoRoll(track.id, id);
          st().toast('Variation created as a new clip after the original', 'success');
        }}>Make variation →</button>
        <span className="spacer" />
        <span className="hint">Right-click deletes · Alt-drag copies · Shift-click multi-select</span>
      </div>
      <div ref={box} className="grow" style={{ position: 'relative', overflow: 'hidden' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onWheel={onWheel} onContextMenu={(e) => e.preventDefault()}>
        <canvas ref={cref} />
      </div>
    </div>
  );
}

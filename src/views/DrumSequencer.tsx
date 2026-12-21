import React, { useRef, useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import type { DrumPad, Track } from '../state/types';
import { Knob, useAnimationFrame } from '../ui/controls';
import { DRUM_PATTERNS, drumPatternNotes } from '../util/assist';
import { uid } from '../util/id';
import { DRUM_KITS } from '../state/presets';
import { deepClone } from '../util/id';

const STEP = 0.25; // 16th notes

export function DrumSequencer({ track }: { track: Track }) {
  const selClip = useStore((s) => s.selectedClipId);
  const st = useStore.getState;
  const kit = track.instrument.type === 'drums' ? track.instrument.kit : null;
  const midiClips = track.clips.filter((c) => c.kind === 'midi').sort((a, b) => a.start - b.start);
  const clip = midiClips.find((c) => c.id === selClip) ?? midiClips[0];
  const [selPad, setSelPad] = useState<string>('kick');
  const paint = useRef<{ on: boolean; vel: number; velDrag?: { pitch: number; step: number; y: number; v: number } } | null>(null);
  const playRef = useRef<HTMLDivElement>(null);

  const steps = clip ? Math.min(64, Math.round(clip.length / STEP)) : 16;
  useAnimationFrame(() => {
    if (!playRef.current || !clip) return;
    const pos = engine.position() - clip.start;
    const on = engine.playing && pos >= 0 && pos < clip.length;
    playRef.current.style.display = on ? 'block' : 'none';
    if (on) playRef.current.style.transform = `translateX(${Math.floor(pos / STEP) * 30}px)`;
  });

  if (!kit) return null;
  const pad = kit.pads.find((p) => p.id === selPad) ?? kit.pads[0];

  const noteAt = (pitch: number, step: number) => clip?.notes.find((n) => n.pitch === pitch && Math.round(n.start / STEP) === step);
  const setStep = (pitch: number, step: number, on: boolean, vel = 0.8) => {
    if (!clip) return;
    st().updateClip(track.id, clip.id, (c) => {
      const i = c.notes.findIndex((n) => n.pitch === pitch && Math.round(n.start / STEP) === step);
      if (on && i < 0) c.notes.push({ id: uid('n'), pitch, start: step * STEP, dur: STEP * 0.9, vel });
      if (!on && i >= 0) c.notes.splice(i, 1);
    }, 'drumpaint');
  };
  const setVel = (pitch: number, step: number, vel: number) => {
    if (!clip) return;
    st().updateClip(track.id, clip.id, (c) => {
      const n = c.notes.find((x) => x.pitch === pitch && Math.round(x.start / STEP) === step);
      if (n) n.vel = Math.max(0.05, Math.min(1, vel));
    }, 'drumvel');
  };
  const updatePad = (id: string, f: (p: DrumPad) => void, key: string) => st().updateTrack(track.id, (t) => {
    if (t.instrument.type === 'drums') { const p = t.instrument.kit.pads.find((x) => x.id === id); if (p) f(p as DrumPad); }
  }, key);

  const newPattern = (copyFrom?: typeof clip) => {
    const end = track.clips.reduce((a, c) => Math.max(a, c.start + c.length), 0);
    const len = copyFrom?.length ?? 4;
    const id = st().addClip(track.id, end, len, copyFrom ? copyFrom.notes.map(({ id: _i, ...n }) => n) : [], `Pattern ${String.fromCharCode(65 + midiClips.length)}`);
    st().selectClip(track.id, id);
  };
  const rows = kit.pads;

  return (
    <div className="row" style={{ alignItems: 'stretch', gap: 10, flexWrap: 'nowrap', height: '100%' }}>
      <div className="col" style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <div className="row" style={{ gap: 6 }}>
          <span className="label">Patterns</span>
          {midiClips.map((c, i) => (
            <button key={c.id} className={`small ${c.id === clip?.id ? 'on' : ''}`} data-tip={`${c.name} at bar ${Math.floor(c.start / 4) + 1}`} onClick={() => st().selectClip(track.id, c.id)}>
              {String.fromCharCode(65 + (i % 26))}{i >= 26 ? i : ''}
            </button>
          ))}
          <button className="small" data-tip="New empty pattern after the last one" onClick={() => newPattern()}>＋ New</button>
          <button className="small" disabled={!clip} data-tip="Duplicate this pattern (placed after the last pattern)" onClick={() => newPattern(clip)}>⧉ Duplicate</button>
          <span className="spacer" />
          <span className="label">Length</span>
          <div className="seg">
            {[16, 32, 64].map((n) => (
              <button key={n} className={steps === n ? 'on' : ''} disabled={!clip} onClick={() => clip && st().updateClip(track.id, clip.id, (c) => {
                if (n > steps) { const base = c.notes.map((x) => ({ ...x })); for (let k = steps; k < n; k += steps) base.forEach((x) => c.notes.push({ ...x, id: uid('n'), start: x.start + k * STEP })); }
                c.length = n * STEP;
              })}>{n}</button>
            ))}
          </div>
          <select value="" disabled={!clip} data-tip="Load a starter groove into this pattern" onChange={(e) => {
            const p = DRUM_PATTERNS[Number(e.target.value)];
            if (!p || !clip) return;
            st().updateClip(track.id, clip.id, (c) => { c.notes = drumPatternNotes(p.rows, Math.max(1, Math.round(c.length / 4))); c.name = p.name; });
          }}>
            <option value="">Starter grooves…</option>
            {DRUM_PATTERNS.map((p, i) => <option key={p.name} value={i}>{p.name} — {p.tip}</option>)}
          </select>
          <button className="small" disabled={!clip} onClick={() => clip && st().updateClip(track.id, clip.id, (c) => { c.notes = []; })}>Clear</button>
        </div>
        {!clip ? (
          <div className="empty"><div>This drum track has no patterns yet.</div><button className="primary" onClick={() => newPattern()}>Create a pattern</button></div>
        ) : (
          <div className="scroll grow" style={{ position: 'relative' }} onPointerUp={() => (paint.current = null)} onPointerLeave={() => (paint.current = null)}>
            <div style={{ position: 'relative', width: 120 + steps * 30 }}>
              {rows.map((p) => (
                <div key={p.id} style={{ display: 'flex', height: 22, marginBottom: 2 }}>
                  <div onClick={() => { setSelPad(p.id); engine.noteOn(track.id, p.note, 0.9); }}
                    data-tip="Click to hear & edit this drum sound"
                    style={{ position: 'sticky', left: 0, zIndex: 2, width: 116, marginRight: 4, flexShrink: 0, fontSize: 11, padding: '3px 6px', borderRadius: 4, cursor: 'pointer', background: p.id === selPad ? 'var(--accent)' : 'var(--bg3)', color: p.id === selPad ? '#032' : 'var(--text2)', whiteSpace: 'nowrap', overflow: 'hidden' }}>
                    {p.name}
                  </div>
                  {Array.from({ length: steps }, (_, s) => {
                    const n = noteAt(p.note, s);
                    const beatStart = s % 4 === 0;
                    return (
                      <div key={s}
                        onPointerDown={(e: React.PointerEvent) => {
                          e.preventDefault();
                          if (e.button === 2 || e.altKey) {
                            if (n) paint.current = { on: true, vel: n.vel, velDrag: { pitch: p.note, step: s, y: e.clientY, v: n.vel } };
                            return;
                          }
                          const on = !n;
                          paint.current = { on, vel: 0.8 };
                          setStep(p.note, s, on, e.shiftKey ? 1 : 0.8);
                          if (on) engine.noteOn(track.id, p.note, 0.8);
                        }}
                        onPointerEnter={() => { const pc = paint.current; if (pc && !pc.velDrag) setStep(p.note, s, pc.on, pc.vel); }}
                        onPointerMove={(e) => { const vd = paint.current?.velDrag; if (vd) setVel(vd.pitch, vd.step, vd.v + (vd.y - e.clientY) / 80); }}
                        onContextMenu={(e) => e.preventDefault()}
                        onWheel={(e) => { if (n) setVel(p.note, s, n.vel + (e.deltaY < 0 ? 0.08 : -0.08)); }}
                        data-tip={n ? `Velocity ${Math.round(n.vel * 100)}% — Alt/right-drag or wheel to change` : undefined}
                        style={{ width: 28, height: 22, marginRight: 2, borderRadius: 3, flexShrink: 0, cursor: 'pointer', position: 'relative', overflow: 'hidden',
                          background: Math.floor(s / 4) % 2 ? '#1c2232' : '#232a3d', borderLeft: beatStart ? '1px solid #3f4866' : undefined }}>
                        {n && <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: `${30 + n.vel * 70}%`, background: track.color, opacity: 0.45 + n.vel * 0.55, borderRadius: 3 }} />}
                      </div>
                    );
                  })}
                </div>
              ))}
              <div ref={playRef} style={{ position: 'absolute', top: 0, bottom: 0, left: 120, width: 28, background: 'rgba(255,255,255,0.12)', borderRadius: 3, pointerEvents: 'none', display: 'none' }} />
            </div>
          </div>
        )}
        <div className="hint">Click/drag to paint steps · Shift = accent · Alt/right-drag or mouse-wheel on a step = velocity · Patterns are clips in the timeline — arrange them there.</div>
      </div>
      <div className="panel" style={{ width: 290, flexShrink: 0, display: 'flex', flexDirection: 'column' }}>
        <div className="panel-h">Sound: {pad.name}</div>
        <div className="panel-b col" style={{ gap: 10 }}>
          <div className="row" style={{ gap: 4 }}>
            <Knob label="Tune" value={pad.tune} min={-12} max={12} step={0.5} def={0} unit="st" bipolar tip="Pitch in semitones" onChange={(v) => updatePad(pad.id, (p) => { p.tune = v; }, 'pad-tune')} />
            <Knob label="Decay" value={pad.decay} min={0.2} max={3} def={1} log tip="Length of the sound" onChange={(v) => updatePad(pad.id, (p) => { p.decay = v; }, 'pad-decay')} />
            <Knob label="Tone" value={pad.tone} min={0} max={1} def={0.5} tip="Brightness / click" onChange={(v) => updatePad(pad.id, (p) => { p.tone = v; }, 'pad-tone')} />
            <Knob label="Level" value={pad.level} min={0} max={1.2} def={0.8} onChange={(v) => updatePad(pad.id, (p) => { p.level = v; }, 'pad-level')} />
            <Knob label="Pan" value={pad.pan} min={-1} max={1} def={0} bipolar onChange={(v) => updatePad(pad.id, (p) => { p.pan = v; }, 'pad-pan')} />
          </div>
          <div className="row" style={{ gap: 4 }}>
            <Knob label="Swing" value={track.swing} min={0} max={1} def={0} color="var(--accent3)" tip="Delays every second 16th note for a shuffled groove" onChange={(v) => st().updateTrack(track.id, (t) => { t.swing = v; }, 'swing')} />
            <Knob label="Grit" value={kit.character} min={0} max={1} def={0} color="var(--accent3)" tip="Kit-wide saturation for a dirtier sound" onChange={(v) => st().updateTrack(track.id, (t) => { if (t.instrument.type === 'drums') t.instrument.kit.character = v; }, 'grit')} />
            <div className="col" style={{ gap: 4 }}>
              <span className="label">Kit</span>
              <select value="" onChange={(e) => { const k = DRUM_KITS.find((x) => x.id === e.target.value); if (k) st().updateTrack(track.id, (t) => { t.instrument = { type: 'drums', kit: deepClone(k.kit) }; t.presetId = k.id; }); }}>
                <option value="">{kit.name}</option>
                {DRUM_KITS.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
              </select>
            </div>
          </div>
          <div className="hint">Every drum is synthesized live (no samples): kicks are pitch-swept sines, hats are banks of detuned square waves, snares mix tone and filtered noise.</div>
        </div>
      </div>
    </div>
  );
}

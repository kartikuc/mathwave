import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import type { ADSR, LfoWave, ModDest, ModSource, OscParams, OscWave, SynthPatch, Track, FilterType } from '../state/types';
import { Knob, Section } from '../ui/controls';
import { Scope } from '../ui/Visualizers';
import { Keyboard } from '../ui/Keyboard';
import { SYNTH_PRESETS, patch as mkPatch, osc as mkOsc, mathDef, spectralDef } from '../state/presets';
import { oscShapeSamples } from '../audio/waves';
import { deepClone, uid } from '../util/id';
import { listPresets, savePreset, deletePreset, SavedPreset } from '../persist/db';
import { validate } from '../math/parser';
import type { Draft } from 'immer';

const WAVES: { id: OscWave; name: string; tip: string }[] = [
  { id: 'sine', name: 'Sine', tip: 'Pure tone, no harmonics' },
  { id: 'triangle', name: 'Triangle', tip: 'Soft, flute-like (odd harmonics, fading fast)' },
  { id: 'sawtooth', name: 'Saw', tip: 'Bright and buzzy: all harmonics. Great for basses, leads, strings' },
  { id: 'square', name: 'Square', tip: 'Hollow, clarinet-like (odd harmonics)' },
  { id: 'pulse', name: 'Pulse', tip: 'Square with adjustable width — thinner = nasal' },
  { id: 'white', name: 'White noise', tip: 'Hiss: all frequencies equally' },
  { id: 'pink', name: 'Pink noise', tip: 'Softer, rain-like noise' },
  { id: 'additive', name: 'Additive', tip: 'Build the tone from 16 harmonic drawbars (organ-style)' },
  { id: 'math', name: 'Equation ∿', tip: 'Waveform defined by an equation f(x)' },
  { id: 'spectral', name: 'Spectrum ≋', tip: 'Harmonic amplitudes defined by an equation a(n)' },
];
const SOURCES: { id: ModSource; name: string }[] = [
  { id: 'lfo1', name: 'LFO 1' }, { id: 'lfo2', name: 'LFO 2' }, { id: 'filterEnv', name: 'Filter env' },
  { id: 'pitchEnv', name: 'Pitch env' }, { id: 'velocity', name: 'Velocity' }, { id: 'osc3', name: 'Osc 3 (audio)' },
];
const DESTS: { id: ModDest; name: string }[] = [
  { id: 'pitch', name: 'Pitch (all)' }, { id: 'osc1pitch', name: 'Osc 1 pitch' }, { id: 'osc2pitch', name: 'Osc 2 pitch' }, { id: 'osc3pitch', name: 'Osc 3 pitch' },
  { id: 'cutoff', name: 'Filter cutoff' }, { id: 'resonance', name: 'Resonance' }, { id: 'amp', name: 'Amplitude' }, { id: 'pan', name: 'Pan' }, { id: 'fm', name: 'FM amount' },
];

export function SynthLab() {
  const project = useStore((s) => s.project);
  const selId = useStore((s) => s.selectedTrackId);
  const st = useStore.getState;
  const synthTracks = project.tracks.filter((t) => t.instrument.type === 'synth');
  const sel = project.tracks.find((t) => t.id === selId);
  const track = sel?.instrument.type === 'synth' ? sel : synthTracks[0];
  useEffect(() => { if (track && track.id !== selId && !(sel && sel.instrument.type !== 'synth')) st().selectTrack(track.id); }, [track?.id]); // eslint-disable-line

  if (!sel || sel.instrument.type !== 'synth') {
    return (
      <div className="view"><div className="empty">
        <div style={{ fontSize: 40 }}>◉</div>
        {sel ? <div>“{sel.name}” uses a {sel.instrument.type === 'drums' ? 'drum kit (edit it in Studio → Drum Sequencer)' : 'physical-model instrument (edit it in Studio → Instrument)'}.</div> : <div>No track selected.</div>}
        <div className="row">
          {synthTracks.map((t) => <button key={t.id} onClick={() => st().selectTrack(t.id)}>Edit “{t.name}”</button>)}
          <button className="primary" onClick={() => st().addTrack('warm-lead', 'Synth')}>＋ New synth track</button>
        </div>
        {sel && <button onClick={() => { st().updateTrack(sel.id, (t) => { t.instrument = { type: 'synth', patch: deepClone(SYNTH_PRESETS[0].patch) } as Draft<Track['instrument']>; t.presetId = SYNTH_PRESETS[0].id; }); }}>Convert “{sel.name}” to a synth</button>}
      </div></div>
    );
  }
  return <SynthEditor track={sel} />;
}

function SynthEditor({ track }: { track: Track }) {
  const project = useStore((s) => s.project);
  const st = useStore.getState;
  const p = (track.instrument as { patch: SynthPatch }).patch;
  const up = (fn: (d: Draft<SynthPatch>) => void, key?: string) => st().updateTrack(track.id, (t) => { if (t.instrument.type === 'synth') fn(t.instrument.patch); }, key);
  const [userPresets, setUserPresets] = useState<SavedPreset[]>([]);
  const refresh = () => listPresets().then(setUserPresets).catch(() => {});
  useEffect(() => { refresh(); }, []);
  const cats = useMemo(() => [...new Set(SYNTH_PRESETS.map((s) => s.category))], []);

  const loadPatch = (np: SynthPatch, presetId?: string) => st().updateTrack(track.id, (t) => { t.instrument = { type: 'synth', patch: deepClone(np) } as Draft<Track['instrument']>; t.presetId = presetId; });

  return (
    <div className="view">
      <div className="row" style={{ padding: '6px 10px', borderBottom: '1px solid var(--line)', background: 'var(--bg1)', gap: 8 }}>
        <b style={{ color: 'var(--accent)', fontSize: 15 }}>◉ Synth Lab</b>
        <span className="label">Track</span>
        <select value={track.id} onChange={(e) => st().selectTrack(e.target.value)}>
          {project.tracks.filter((t) => t.instrument.type === 'synth').map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <input type="text" value={p.name} style={{ width: 170 }} onChange={(e) => up((d) => { d.name = e.target.value; }, 'pname')} onKeyDown={(e) => e.stopPropagation()} data-tip="Patch name" />
        <select value="" onChange={(e) => {
          const v = e.target.value;
          if (v.startsWith('f:')) { const pr = SYNTH_PRESETS.find((x) => x.id === v.slice(2)); if (pr) loadPatch(pr.patch, pr.id); }
          else if (v.startsWith('u:')) { const pr = userPresets.find((x) => x.id === v.slice(2)); if (pr) loadPatch(pr.patch); }
        }} data-tip="Load a preset">
          <option value="">Load preset…</option>
          {cats.map((c) => <optgroup key={c} label={c}>{SYNTH_PRESETS.filter((x) => x.category === c).map((x) => <option key={x.id} value={`f:${x.id}`}>{x.name}</option>)}</optgroup>)}
          {userPresets.length > 0 && <optgroup label="My presets">{userPresets.map((x) => <option key={x.id} value={`u:${x.id}`}>{x.name}</option>)}</optgroup>}
        </select>
        <button data-tip="Save this sound to your preset library (stored in the browser)" onClick={async () => {
          const name = prompt('Preset name:', p.name);
          if (!name) return;
          await savePreset({ id: uid('pre'), name, patch: { ...deepClone(p), name }, createdAt: Date.now() });
          up((d) => { d.name = name; });
          refresh();
          st().toast(`Preset “${name}” saved`, 'success');
        }}>💾 Save preset</button>
        {userPresets.length > 0 && (
          <select value="" onChange={async (e) => { const id = e.target.value; const pr = userPresets.find((x) => x.id === id); if (pr && confirm(`Delete preset “${pr.name}”?`)) { await deletePreset(id); refresh(); } }} data-tip="Delete one of your presets">
            <option value="">Delete preset…</option>{userPresets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        )}
        <button data-tip="Reset to a plain saw synth" onClick={() => loadPatch(mkPatch({ name: 'Init' }))}>Init</button>
        <button data-tip="Randomize the sound — happy accidents!" onClick={() => loadPatch(randomPatch(p))}>🎲 Random</button>
        <span className="spacer" />
        <div style={{ width: 260 }}><Scope height={34} mode="both" /></div>
      </div>
      <div className="grow scroll" style={{ padding: 10 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(380px, 1fr))', gap: 10 }}>
          {[0, 1, 2].map((i) => <OscPanel key={i} idx={i} o={p.oscs[i]} up={(fn, k) => up((d) => fn(d.oscs[i]), k)} />)}
          <Section title="Filter" tip="Shapes the tone by removing frequencies"
            right={<input type="checkbox" checked={p.filter.enabled} onChange={(e) => up((d) => { d.filter.enabled = e.target.checked; })} data-tip="Enable filter" />}>
            <div className="col" style={{ gap: 8 }}>
              <div className="row">
                <div className="seg">{(['lowpass', 'highpass', 'bandpass', 'notch'] as FilterType[]).map((t) => (
                  <button key={t} className={p.filter.type === t ? 'on' : ''} onClick={() => up((d) => { d.filter.type = t; })}
                    data-tip={{ lowpass: 'Low-pass: removes highs (darker)', highpass: 'High-pass: removes lows (thinner)', bandpass: 'Band-pass: keeps a band around the cutoff', notch: 'Notch: removes a band' }[t]}>
                    {{ lowpass: 'LP', highpass: 'HP', bandpass: 'BP', notch: 'Notch' }[t]}</button>))}
                </div>
                <div className="seg">{([12, 24] as const).map((s) => <button key={s} className={p.filter.slope === s ? 'on' : ''} onClick={() => up((d) => { d.filter.slope = s; })} data-tip="Filter steepness">{s} dB</button>)}</div>
              </div>
              <div className="row" style={{ gap: 4 }}>
                <Knob label="Cutoff" value={p.filter.cutoff} min={20} max={20000} log unit="Hz" def={4000} onChange={(v) => up((d) => { d.filter.cutoff = v; }, 'fc')} tip="Frequency where the filter acts" />
                <Knob label="Resonance" value={p.filter.resonance} min={0.1} max={20} log def={1} onChange={(v) => up((d) => { d.filter.resonance = v; }, 'fq')} tip="Emphasis at the cutoff — high values whistle" />
                <Knob label="Env amt" value={p.filter.envAmount} min={-6} max={6} def={0} bipolar unit="oct" onChange={(v) => up((d) => { d.filter.envAmount = v; }, 'fe')} tip="How far the filter envelope moves the cutoff (octaves)" />
                <Knob label="Drive" value={p.filter.drive} min={0} max={1} def={0} onChange={(v) => up((d) => { d.filter.drive = v; }, 'fd')} tip="Saturation before the filter" />
                <Knob label="Key track" value={p.filter.keyTrack} min={0} max={1} def={0.3} onChange={(v) => up((d) => { d.filter.keyTrack = v; }, 'fk')} tip="Higher notes open the filter more" />
              </div>
            </div>
          </Section>
          <EnvPanel title="Amp envelope" tip="Volume over time: Attack, Decay, Sustain level, Release" env={p.ampEnv} onChange={(e, k) => up((d) => { d.ampEnv = e; }, k)} />
          <EnvPanel title="Filter envelope" tip="Moves the filter cutoff over time (set Env amt in Filter)" env={p.filterEnv} onChange={(e, k) => up((d) => { d.filterEnv = e; }, k)} color="#ffb86b" />
          <EnvPanel title="Pitch envelope" tip="Bends the pitch at the start of each note" env={p.pitchEnv} onChange={(e, k) => up((d) => { d.pitchEnv = { ...d.pitchEnv, ...e }; }, k)} color="#69db7c"
            extra={<Knob label="Amount" value={p.pitchEnv.amount} min={-24} max={24} def={0} bipolar unit="st" onChange={(v) => up((d) => { d.pitchEnv.amount = v; }, 'pea')} tip="Semitones at the envelope peak" />} />
          {[0, 1].map((i) => (
            <Section key={i} title={`LFO ${i + 1}`} tip="Low-frequency oscillator: a slow wobble you can route in the mod matrix">
              <div className="col" style={{ gap: 8 }}>
                <div className="seg">{(['sine', 'triangle', 'square', 'sawtooth', 'random'] as LfoWave[]).map((w) => <button key={w} className={p.lfos[i].wave === w ? 'on' : ''} onClick={() => up((d) => { d.lfos[i].wave = w; })}>{w === 'random' ? 'S&H' : w.slice(0, 3)}</button>)}</div>
                <div className="row" style={{ gap: 4 }}>
                  {p.lfos[i].sync
                    ? <Knob label="Rate (beats)" value={p.lfos[i].rate} min={0.0625} max={8} log def={1} format={(v) => (v >= 1 ? `${+v.toFixed(2)} beat` : `1/${Math.round(1 / v)}`)} onChange={(v) => up((d) => { d.lfos[i].rate = v; }, 'lr' + i)} tip="Cycle length in beats" />
                    : <Knob label="Rate" value={p.lfos[i].rate} min={0.02} max={40} log unit="Hz" def={5} onChange={(v) => up((d) => { d.lfos[i].rate = v; }, 'lr' + i)} />}
                  <Knob label="Delay" value={p.lfos[i].delay} min={0} max={3} unit="s" def={0} onChange={(v) => up((d) => { d.lfos[i].delay = v; }, 'ld' + i)} tip="Fade-in time after the note starts" />
                  <label className="row"><input type="checkbox" checked={p.lfos[i].sync} onChange={(e) => up((d) => { d.lfos[i].sync = e.target.checked; d.lfos[i].rate = e.target.checked ? 1 : 5; })} />Tempo sync</label>
                </div>
              </div>
            </Section>
          ))}
          <Section title="Modulation matrix" tip="Connect a source (LFO, envelope…) to a destination with an amount">
            <div className="col" style={{ gap: 6 }}>
              {p.mods.length === 0 && <div className="hint">No routings. Try LFO 1 → Pitch with a small amount for vibrato.</div>}
              {p.mods.map((m, i) => (
                <div key={m.id} className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                  <select value={m.source} onChange={(e) => up((d) => { d.mods[i].source = e.target.value as ModSource; })}>{SOURCES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                  <span className="muted">→</span>
                  <select value={m.dest} onChange={(e) => up((d) => { d.mods[i].dest = e.target.value as ModDest; })}>{DESTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                  <input type="range" min={-1} max={1} step={0.005} value={m.amount} style={{ flex: 1 }} onChange={(e) => up((d) => { d.mods[i].amount = parseFloat(e.target.value); }, 'ma' + m.id)} onDoubleClick={() => up((d) => { d.mods[i].amount = 0; })} />
                  <span className="mono" style={{ width: 40, color: 'var(--accent)' }}>{(m.amount * 100).toFixed(0)}%</span>
                  <button className="small danger" onClick={() => up((d) => { d.mods.splice(i, 1); })}>✕</button>
                </div>
              ))}
              <div className="row">
                <button className="small" onClick={() => up((d) => { d.mods.push({ id: uid('m'), source: 'lfo1', dest: 'pitch', amount: 0.01 }); })}>＋ Add routing</button>
                <span className="chip" onClick={() => up((d) => { d.mods.push({ id: uid('m'), source: 'lfo1', dest: 'pitch', amount: 0.012 }); })}>Vibrato</span>
                <span className="chip" onClick={() => up((d) => { d.mods.push({ id: uid('m'), source: 'lfo2', dest: 'cutoff', amount: 0.3 }); })}>Filter sweep</span>
                <span className="chip" onClick={() => up((d) => { d.mods.push({ id: uid('m'), source: 'lfo1', dest: 'amp', amount: 0.4 }); })}>Tremolo</span>
                <span className="chip" onClick={() => up((d) => { d.mods.push({ id: uid('m'), source: 'velocity', dest: 'cutoff', amount: 0.25 }); })}>Velocity → brightness</span>
              </div>
              <div className="hint">Equation-driven modulation (sin(t), exp(-t), chaos…) lives in Math Synth → ƒ(t) Modulation ({p.mathMods.filter((m) => m.enabled).length} active).</div>
            </div>
          </Section>
          <Section title="Voice">
            <div className="row" style={{ gap: 4 }}>
              <Knob label="Volume" value={p.gain} min={0} max={1.5} def={0.8} onChange={(v) => up((d) => { d.gain = v; }, 'g')} />
              <Knob label="Vel. sens" value={p.velSens} min={0} max={1} def={0.6} onChange={(v) => up((d) => { d.velSens = v; }, 'vs')} tip="How much key velocity affects loudness" />
              <Knob label="Glide" value={p.glide} min={0} max={1} unit="s" def={0} onChange={(v) => up((d) => { d.glide = v; }, 'gl')} tip="Portamento between overlapping live notes" />
              <Knob label="Polyphony" value={p.polyphony} min={1} max={24} step={1} def={12} onChange={(v) => up((d) => { d.polyphony = v; }, 'poly')} tip="Max simultaneous notes (1 = mono)" />
            </div>
          </Section>
        </div>
        <div className="panel" style={{ marginTop: 10, padding: 10 }}>
          <Keyboard low={36} octaves={4} height={78} />
        </div>
      </div>
    </div>
  );
}

function OscPanel({ idx, o, up }: { idx: number; o: OscParams; up: (fn: (d: Draft<OscParams>) => void, key?: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shape = useMemo(() => (o.wave === 'white' || o.wave === 'pink' ? null : oscShapeSamples(o, 256)), [o]);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    g.fillStyle = '#080a0f'; g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = '#1c2130'; g.beginPath(); g.moveTo(0, c.height / 2); g.lineTo(c.width, c.height / 2); g.stroke();
    g.strokeStyle = o.enabled ? '#5ce1e6' : '#3a4260'; g.lineWidth = 1.5;
    g.beginPath();
    for (let x = 0; x < c.width; x++) {
      const v = shape ? shape[Math.floor((((x / c.width) * 2 + o.phase) % 1) * shape.length)] : Math.random() * 2 - 1;
      const y = c.height / 2 - v * (c.height / 2 - 3);
      if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }, [shape, o.enabled, o.phase]);
  const mathErr = o.wave === 'math' && o.math ? validate(o.math.expr, ['x', 't']) : null;
  return (
    <Section title={`Oscillator ${idx + 1}`} right={<input type="checkbox" checked={o.enabled} onChange={(e) => up((d) => { d.enabled = e.target.checked; })} data-tip="Enable oscillator" />}>
      <div className="col" style={{ gap: 8, opacity: o.enabled ? 1 : 0.55 }}>
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <select value={o.wave} onChange={(e) => up((d) => {
            const w = e.target.value as OscWave;
            d.wave = w;
            if (w === 'math' && !d.math) d.math = mathDef({ expr: 'sin(x) + 0.5sin(2x)' });
            if (w === 'spectral' && !d.spectral) d.spectral = spectralDef();
            if (w === 'additive' && !d.harmonics) d.harmonics = [1, 0.5, 0.33, 0.25, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
          })} data-tip={WAVES.find((w) => w.id === o.wave)?.tip}>
            {WAVES.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <canvas ref={canvas} width={170} height={38} style={{ borderRadius: 4, border: '1px solid var(--line)' }} />
          {idx > 0 && <label className="row" data-tip="Hard sync: restart this oscillator every cycle of oscillator 1 (classic tearing lead sound — detune this osc to hear it)"><input type="checkbox" checked={o.sync} onChange={(e) => up((d) => { d.sync = e.target.checked; })} />Sync</label>}
        </div>
        {o.wave === 'math' && o.math && (
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <span className="mono" style={{ color: 'var(--accent2)' }}>f(x)=</span>
            <input type="text" defaultValue={o.math.expr} key={o.math.expr} style={{ flex: 1, fontFamily: 'var(--mono)', borderColor: mathErr ? 'var(--bad)' : undefined }} onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => { if (!validate(e.target.value, ['x', 't'])) { const v = e.target.value; up((d) => { d.math!.expr = v; }, 'mexpr'); } }} />
            <button className="small" onClick={() => useStore.getState().setView('math')}>Math Synth →</button>
          </div>
        )}
        {o.wave === 'spectral' && o.spectral && <div className="row"><span className="mono" style={{ color: 'var(--accent2)' }}>a(n) = {o.spectral.ampExpr}</span><button className="small" onClick={() => useStore.getState().setView('math')}>Edit in Math Synth →</button></div>}
        {o.wave === 'additive' && (
          <div className="row" style={{ gap: 3, alignItems: 'flex-end' }} data-tip="Harmonic drawbars: 1 = fundamental, 2 = octave, 3 = octave+fifth…">
            {(o.harmonics ?? []).map((h, i) => (
              <div key={i} className="col" style={{ alignItems: 'center', gap: 1 }}>
                <input type="range" min={0} max={1} step={0.01} value={h} style={{ writingMode: 'vertical-lr', direction: 'rtl', width: 14, height: 60 } as React.CSSProperties}
                  onChange={(e) => up((d) => { d.harmonics![i] = parseFloat(e.target.value); }, 'harm')} />
                <span style={{ fontSize: 9 }} className="muted">{i + 1}</span>
              </div>
            ))}
          </div>
        )}
        <div className="row" style={{ gap: 2 }}>
          <Knob label="Level" value={o.level} min={0} max={1} def={0.8} onChange={(v) => up((d) => { d.level = v; }, 'lv')} tip="Amplitude" />
          <Knob label="Octave" value={o.octave} min={-3} max={3} step={1} def={0} bipolar onChange={(v) => up((d) => { d.octave = v; }, 'oc')} />
          <Knob label="Semi" value={o.semi} min={-12} max={12} step={1} def={0} bipolar onChange={(v) => up((d) => { d.semi = v; }, 'se')} tip="Semitones" />
          <Knob label="Fine" value={o.fine} min={-100} max={100} def={0} bipolar unit="¢" onChange={(v) => up((d) => { d.fine = v; }, 'fi')} tip="Fine tuning in cents" />
          <Knob label="Phase" value={o.phase} min={0} max={1} def={0} onChange={(v) => up((d) => { d.phase = v; }, 'ph')} tip="Start phase of the waveform" />
          <Knob label="Unison" value={o.unison} min={1} max={3} step={1} def={1} onChange={(v) => up((d) => { d.unison = v; }, 'un')} tip="Stacked copies for a thicker sound" />
          <Knob label="Detune" value={o.detune} min={0} max={50} def={0} unit="¢" onChange={(v) => up((d) => { d.detune = v; }, 'dt')} disabled={o.unison < 2} tip="Spread between unison copies" />
        </div>
        <div className="row" style={{ gap: 2 }}>
          {o.wave === 'pulse' && <Knob label="Width" value={o.pw} min={0.05} max={0.95} def={0.5} onChange={(v) => up((d) => { d.pw = v; }, 'pw')} tip="Pulse width" />}
          {idx > 0 && <Knob label="FM ← 1" value={o.fm} min={0} max={2} def={0} onChange={(v) => up((d) => { d.fm = v; }, 'fm')} tip="Frequency modulation by oscillator 1 (metallic, bell-like tones). Tip: set osc 1 level to 0 for pure FM." color="var(--accent2)" />}
          {idx > 0 && <Knob label="AM ← 1" value={o.am} min={0} max={1} def={0} onChange={(v) => up((d) => { d.am = v; }, 'am')} tip="Amplitude/ring modulation by oscillator 1" color="var(--accent2)" />}
          <Knob label="Fixed Hz" value={o.fixedFreq} min={0} max={4000} def={0} format={(v) => (v < 1 ? 'key' : `${v.toFixed(0)}`)} onChange={(v) => up((d) => { d.fixedFreq = v < 1 ? 0 : v; }, 'ff')} tip="Ignore the keyboard and play a fixed frequency (0 = follow keys)" />
        </div>
      </div>
    </Section>
  );
}

function EnvPanel({ title, tip, env, onChange, color = '#5ce1e6', extra }: { title: string; tip: string; env: ADSR; onChange: (e: ADSR, key: string) => void; color?: string; extra?: React.ReactNode }) {
  const c = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = c.current;
    if (!cv) return;
    const g = cv.getContext('2d')!;
    const W = cv.width, H = cv.height;
    g.fillStyle = '#080a0f'; g.fillRect(0, 0, W, H);
    const total = env.a + env.d + 0.4 + env.r;
    const sx = (t: number) => (t / total) * (W - 4) + 2;
    const sy = (v: number) => H - 3 - v * (H - 6);
    g.strokeStyle = color; g.lineWidth = 2; g.beginPath();
    g.moveTo(sx(0), sy(0)); g.lineTo(sx(env.a), sy(1));
    for (let i = 1; i <= 20; i++) { const t = (i / 20) * env.d; g.lineTo(sx(env.a + t), sy(env.s + (1 - env.s) * Math.exp(-t / (env.d / 3 || 1e-3)))); }
    g.lineTo(sx(env.a + env.d + 0.4), sy(env.s));
    for (let i = 1; i <= 20; i++) { const t = (i / 20) * env.r; g.lineTo(sx(env.a + env.d + 0.4 + t), sy(env.s * Math.exp(-t / (env.r / 4 || 1e-3)))); }
    g.stroke();
    g.fillStyle = color + '22'; g.lineTo(sx(total), sy(0)); g.lineTo(sx(0), sy(0)); g.fill();
  }, [env, color]);
  return (
    <Section title={title} tip={tip}>
      <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
        <canvas ref={c} width={120} height={60} style={{ borderRadius: 4, border: '1px solid var(--line)' }} />
        <Knob label="Attack" value={env.a} min={0.001} max={5} log unit="s" def={0.005} color={color} onChange={(v) => onChange({ ...env, a: v }, title + 'a')} tip="Time to reach full level" />
        <Knob label="Decay" value={env.d} min={0.005} max={8} log unit="s" def={0.3} color={color} onChange={(v) => onChange({ ...env, d: v }, title + 'd')} tip="Time to fall to the sustain level" />
        <Knob label="Sustain" value={env.s} min={0} max={1} def={0.7} color={color} onChange={(v) => onChange({ ...env, s: v }, title + 's')} tip="Level while the key is held" />
        <Knob label="Release" value={env.r} min={0.005} max={10} log unit="s" def={0.3} color={color} onChange={(v) => onChange({ ...env, r: v }, title + 'r')} tip="Fade-out after the key is released" />
        {extra}
      </div>
    </Section>
  );
}

function randomPatch(prev: SynthPatch): SynthPatch {
  const r = Math.random;
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const waves: OscWave[] = ['sine', 'triangle', 'sawtooth', 'square', 'pulse'];
  const p = mkPatch({ name: 'Random ' + Math.floor(r() * 1000) });
  p.oscs = [0, 1, 2].map((i) => mkOsc({
    enabled: i === 0 || r() < 0.6, wave: i === 2 && r() < 0.15 ? 'pink' : pick(waves), octave: pick([-1, 0, 0, 1]), semi: r() < 0.2 ? pick([7, 12, 5, -12]) : 0,
    fine: (r() - 0.5) * 20, level: 0.4 + r() * 0.5, pw: 0.2 + r() * 0.6, fm: i > 0 && r() < 0.25 ? r() * 0.8 : 0, sync: i === 1 && r() < 0.15,
    unison: r() < 0.3 ? 2 : 1, detune: 10 + r() * 15,
  })) as SynthPatch['oscs'];
  p.filter = { enabled: true, type: pick(['lowpass', 'lowpass', 'lowpass', 'bandpass', 'highpass']), cutoff: 200 + r() * r() * 8000, resonance: 0.5 + r() * 8, envAmount: (r() - 0.3) * 5, drive: r() * 0.5, keyTrack: r() * 0.6, slope: pick([12, 24]) };
  p.ampEnv = { a: r() < 0.6 ? 0.002 + r() * 0.05 : r() * 1.5, d: 0.05 + r() * 1.5, s: r(), r: 0.05 + r() * 1.5 };
  p.filterEnv = { a: r() * 0.3, d: 0.05 + r() * 1, s: r() * 0.6, r: 0.1 + r() };
  p.lfos = [{ wave: pick(['sine', 'triangle', 'random']), rate: 0.2 + r() * 8, sync: false, delay: r() * 0.5 }, { wave: pick(['sine', 'triangle']), rate: 0.05 + r() * 2, sync: false, delay: 0 }];
  if (r() < 0.6) p.mods.push({ id: uid('m'), source: pick(['lfo1', 'lfo2']), dest: pick(['cutoff', 'pitch', 'pan', 'amp']), amount: (r() - 0.5) * 0.3 });
  p.polyphony = prev.polyphony;
  return p;
}

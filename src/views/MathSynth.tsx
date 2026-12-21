import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import type { MathMod, MathWaveDef, OscParams, SpectralDef, SynthPatch, Track } from '../state/types';
import { compile, tryCompile, validate } from '../math/parser';
import { Plot, View } from '../ui/Plot';
import { Knob, Section, useAnimationFrame } from '../ui/controls';
import { Scope } from '../ui/Visualizers';
import { Keyboard } from '../ui/Keyboard';
import { MATH_PRESETS, mathDef, spectralDef, mathLeadPatch, osc as mkOsc } from '../state/presets';
import { sampleMathCycle, spectralCoeffs, coeffsToCycle, harmonicMagnitudes, renderEvolveData, renderOneshotData, mathModCurve } from '../audio/waves';
import { uid } from '../util/id';
import { MelodyMode, ParametricMode, DataMode } from './MathModes';
import { liveTrackId } from '../ui/TopBar';
import type { Draft } from 'immer';

type Mode = 'A' | 'B' | 'C' | 'D' | 'E' | 'M';
const MODES: { id: Mode; name: string; tip: string }[] = [
  { id: 'A', name: 'A · Waveform', tip: 'The equation IS the sound wave: f(x) over one cycle (or over time)' },
  { id: 'B', name: 'B · Graph → Melody', tip: 'Read the graph left-to-right; height becomes pitch' },
  { id: 'C', name: 'C · Spectrum', tip: 'The equation sets the loudness of each harmonic (Fourier synthesis)' },
  { id: 'D', name: 'D · Parametric', tip: 'Curves x(t), y(t), z(t) steer pitch, volume, panning and filter' },
  { id: 'E', name: 'E · Data', tip: 'Turn a CSV table into sound' },
  { id: 'M', name: 'ƒ(t) Modulation', tip: 'Equations of time that move synth parameters (pitch, filter, volume…)' },
];

export function MathSynth() {
  const project = useStore((s) => s.project);
  const selId = useStore((s) => s.selectedTrackId);
  const st = useStore.getState;
  const [mode, setMode] = useState<Mode>('A');

  const synthTracks = project.tracks.filter((t) => t.instrument.type === 'synth');
  const isMathTrack = (t: Track) => t.instrument.type === 'synth' && t.instrument.patch.oscs.some((o) => o.wave === 'math' || o.wave === 'spectral');
  const sel = project.tracks.find((t) => t.id === selId);
  const target = sel && sel.instrument.type === 'synth' ? sel : project.tracks.find(isMathTrack) ?? synthTracks[0];

  // keep keyboard input routed to the track being edited
  useEffect(() => { if (target && target.id !== selId) st().selectTrack(target.id); }, [target?.id]); // eslint-disable-line

  const newMathTrack = () => {
    const n = project.tracks.filter(isMathTrack).length + 1;
    const id = st().addTrackWithInstrument(`Math Synth ${n}`, { type: 'synth', patch: mathLeadPatch() });
    if (id) st().selectTrack(id);
    st().toast('New math synth track created — it is now selected', 'success');
  };

  return (
    <div className="view">
      <div className="row" style={{ padding: '6px 10px', borderBottom: '1px solid var(--line)', background: 'linear-gradient(90deg, rgba(179,136,255,0.08), transparent)', gap: 8 }}>
        <b style={{ color: 'var(--accent2)', fontSize: 15 }}>∿ Math Synth</b>
        <div className="seg">
          {MODES.map((m) => <button key={m.id} className={mode === m.id ? 'on' : ''} data-tip={m.tip} onClick={() => setMode(m.id)}>{m.name}</button>)}
        </div>
        <span className="spacer" />
        <span className="label">Sound goes to track</span>
        <select value={target?.id ?? ''} onChange={(e) => st().selectTrack(e.target.value)} data-tip="The track whose instrument you are editing. Modes B, D and E create clips here.">
          {project.tracks.map((t) => <option key={t.id} value={t.id}>{t.name}{t.instrument.type !== 'synth' ? ` (${t.instrument.type})` : isMathTrack(t) ? ' ∿' : ''}</option>)}
        </select>
        <button onClick={newMathTrack} data-tip="Create a new track with an equation-based synth">＋ New math track</button>
      </div>
      <div className="grow scroll" style={{ padding: 10 }}>
        {mode === 'B' ? <MelodyMode target={sel ?? target} />
          : mode === 'D' ? <ParametricMode target={sel ?? target} />
            : mode === 'E' ? <DataMode target={sel ?? target} />
              : !target ? (
                <div className="empty"><div>Waveform modes need a synth track.</div><button className="primary" onClick={newMathTrack}>Create a math synth track</button></div>
              ) : mode === 'M' ? <ModulationMode track={target} /> : <WaveMode track={target} spectral={mode === 'C'} />}
      </div>
    </div>
  );
}

// ---------------- shared bits ----------------
export function ExprInput({ value, onChange, vars, label, placeholder, width, optional }: { value: string; onChange: (v: string) => void; vars: string[]; label?: string; placeholder?: string; width?: number | string; optional?: boolean }) {
  const [txt, setTxt] = useState(value);
  useEffect(() => setTxt(value), [value]);
  const ok = (v: string) => (optional && !v.trim()) || !validate(v, vars);
  const err = ok(txt) ? null : validate(txt, vars);
  return (
    <div className="col" style={{ gap: 3, flex: width ? undefined : 1, width }}>
      <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        {label && <span className="mono" style={{ color: 'var(--accent2)', fontSize: 15, whiteSpace: 'nowrap' }}>{label}</span>}
        <input type="text" value={txt} placeholder={placeholder} spellCheck={false}
          style={{ flex: 1, fontFamily: 'var(--mono)', fontSize: 16, padding: '7px 10px', borderColor: err ? 'var(--bad)' : undefined, background: '#07090d' }}
          onChange={(e) => { setTxt(e.target.value); if (ok(e.target.value)) onChange(e.target.value); }}
          onKeyDown={(e) => e.stopPropagation()} />
      </div>
      <div style={{ height: 14 }} className={err ? 'error' : 'hint'}>{err ? `⚠ ${err}` : `Variables: ${vars.join(', ')} · other letters become sliders`}</div>
    </div>
  );
}

export function ParamSliders({ params, onChange, names }: { params: Record<string, number>; names: string[]; onChange: (k: string, v: number) => void }) {
  const ranges = useRef<Record<string, number>>({});
  if (!names.length) return <div className="hint">Tip: use letters like <span className="mono">a</span>, <span className="mono">b</span>, <span className="mono">k</span> in the equation to get live sliders.</div>;
  return (
    <div className="row" style={{ gap: 14 }}>
      {names.map((k) => {
        const v = params[k] ?? 1;
        if (!ranges.current[k]) ranges.current[k] = Math.max(2, Math.ceil(Math.abs(v) * 2.5));
        const R = ranges.current[k];
        return (
          <label key={k} className="field" style={{ gap: 6 }} data-tip={`Parameter ${k} (range ±${R}; type a value to go beyond)`}>
            <span className="mono" style={{ color: 'var(--accent2)', fontSize: 14 }}>{k}</span>
            <input type="range" min={-R} max={R} step={R / 500} value={v} style={{ width: 130 }} onChange={(e) => onChange(k, parseFloat(e.target.value))} />
            <input type="number" value={+v.toFixed(3)} step={R / 100} style={{ width: 66 }} onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => { const x = parseFloat(e.target.value); if (!isNaN(x)) { if (Math.abs(x) > R) ranges.current[k] = Math.ceil(Math.abs(x) * 1.5); onChange(k, x); } }} />
          </label>
        );
      })}
    </div>
  );
}

function useTrackPatch(track: Track) {
  const st = useStore.getState;
  const patch = (track.instrument as { patch: SynthPatch }).patch;
  const update = (fn: (p: Draft<SynthPatch>) => void, key?: string) => st().updateTrack(track.id, (t) => { if (t.instrument.type === 'synth') fn(t.instrument.patch); }, key);
  return { patch, update };
}

/** Hold a sustained note so equation edits can be heard live. */
function useDrone(trackId: string) {
  const [drone, setDrone] = useState<number | null>(null);
  const start = (m: number) => { engine.noteOn(trackId, m, 0.75); setDrone(m); };
  const stop = () => { if (drone !== null) engine.noteOff(trackId, drone); setDrone(null); };
  useEffect(() => () => { if (drone !== null) engine.noteOff(trackId, drone); }, [drone, trackId]);
  return { drone, start, stop, retrigger: () => { if (drone !== null) { engine.noteOff(trackId, drone); engine.noteOn(trackId, drone, 0.75); } } };
}

// ---------------- Mode A & C: waveform / spectrum ----------------
function WaveMode({ track, spectral }: { track: Track; spectral: boolean }) {
  const { patch, update } = useTrackPatch(track);
  const st = useStore.getState;
  const [slot, setSlot] = useState(() => Math.max(0, patch.oscs.findIndex((o) => o.wave === (spectral ? 'spectral' : 'math'))));
  const o = patch.oscs[slot];
  const def: MathWaveDef = o.math ?? mathDef();
  const sdef: SpectralDef = o.spectral ?? spectralDef();
  const active = spectral ? o.wave === 'spectral' : o.wave === 'math';
  const drone = useDrone(track.id);
  const lastTrig = useRef<{ t: number } | null>(null);
  const [view, setView] = useState<View>({ x0: -0.3, x1: 2 * Math.PI + 0.3, y0: -1.6, y1: 1.6 });

  const setOsc = (fn: (x: Draft<OscParams>) => void, key?: string) => update((p) => { fn(p.oscs[slot]); }, key);
  const setDef = (patchDef: Partial<MathWaveDef>, key?: string) => {
    setOsc((x) => { x.wave = 'math'; x.enabled = true; x.math = { ...(x.math ?? mathDef()), ...patchDef } as Draft<MathWaveDef>; }, key);
  };
  const setSDef = (patchDef: Partial<SpectralDef>, key?: string) => {
    setOsc((x) => { x.wave = 'spectral'; x.enabled = true; x.spectral = { ...(x.spectral ?? spectralDef()), ...patchDef } as Draft<SpectralDef>; }, key);
  };

  // retrigger drone when buffer-based sounds change (they can't be hot-swapped)
  const prevDef = useRef(def);
  useEffect(() => {
    if (prevDef.current !== def && def.mode !== 'cycle') drone.retrigger();
    prevDef.current = def;
  }, [def]); // eslint-disable-line

  // track note-on for the playhead
  useEffect(() => engine.onNoteOn((tid) => { if (tid === track.id) lastTrig.current = { t: performance.now() }; }), [track.id]);

  // reset view when switching sub-mode
  useEffect(() => {
    if (spectral) setView({ x0: 0, x1: 2 * Math.PI, y0: -1.3, y1: 1.3 });
    else if (def.mode === 'oneshot') { const pad = (def.xMax - def.xMin) * 0.05; setView({ x0: def.xMin - pad, x1: def.xMax + pad, y0: -1.6, y1: 1.6 }); }
    else if (def.mode === 'evolve') setView({ x0: 0, x1: def.duration, y0: -1.3, y1: 1.3 });
    else setView({ x0: -0.3, x1: 2 * Math.PI + 0.3, y0: -1.6, y1: 1.6 });
  }, [def.mode, spectral]); // eslint-disable-line

  const ce = useMemo(() => tryCompile(def.expr, ['x', 't'], def.params), [def.expr, def.params]);
  const names = useMemo(() => { try { return compile(spectral ? `${sdef.ampExpr}+(${sdef.phaseExpr || 0})` : def.expr, spectral ? ['n'] : ['x', 't']).params; } catch { return []; } }, [def.expr, sdef.ampExpr, sdef.phaseExpr, spectral]);

  // the actual cycle used for synthesis (normalized) + its spectrum
  const cycle = useMemo(() => {
    if (spectral) { const c = spectralCoeffs(sdef); return coeffsToCycle(c.real, c.imag, 1024); }
    if (def.mode === 'cycle') return sampleMathCycle(def, 1024);
    return null;
  }, [def, sdef, spectral]);
  const harmonics = useMemo(() => {
    if (spectral) { const c = spectralCoeffs(sdef); return Array.from({ length: Math.min(32, sdef.count) }, (_, i) => Math.hypot(c.real[i + 1] ?? 0, c.imag[i + 1] ?? 0)); }
    return cycle ? harmonicMagnitudes(cycle, 32) : null;
  }, [cycle, sdef, spectral]);
  const rendered = useMemo(() => {
    if (spectral || def.mode === 'cycle') return null;
    const sr = 8000;
    const data = def.mode === 'evolve' ? renderEvolveData(def, 55, sr) : renderOneshotData(def, sr);
    const pts: { x: number; y: number }[] = [];
    const step = Math.max(1, Math.floor(data.length / 3000));
    for (let i = 0; i < data.length; i += step) {
      const x = def.mode === 'evolve' ? i / sr : def.xMin + ((def.xMax - def.xMin) * i) / data.length;
      pts.push({ x, y: data[i] });
    }
    return pts;
  }, [def, spectral]);

  const series = spectral
    ? [{ points: Array.from(cycle ?? [], (y, i) => ({ x: (i / (cycle?.length ?? 1)) * 2 * Math.PI, y })), color: '#b388ff', label: 'Σ aₙ·sin(n·x + pₙ)', width: 2.5 }]
    : def.mode === 'cycle'
      ? [
        { fn: (x: number) => (ce ? ce.eval2(x + def.phase * 2 * Math.PI, 0) + def.offset : NaN), color: '#b388ff', label: `f(x) = ${def.expr}`, width: 2.5 },
        { points: Array.from(cycle ?? [], (y, i) => ({ x: (i / (cycle?.length ?? 1)) * 2 * Math.PI, y })), color: 'rgba(92,225,230,0.65)', label: 'played (normalized)', width: 1.2 },
      ]
      : [{ points: rendered ?? [], color: '#b388ff', label: def.mode === 'evolve' ? 'rendered @ 55 Hz (x = phase, t = time)' : `f(x) one-shot over ${def.duration}s`, width: 1 },
        ...(def.mode === 'oneshot' ? [{ fn: (x: number) => (ce ? ce.eval2(x, 0) : NaN), color: 'rgba(255,255,255,0.15)', width: 1 }] : [])];

  const playhead = () => {
    const held = engine.hosts.get(track.id)?.held.size ?? 0;
    const lt = lastTrig.current;
    if (spectral || def.mode === 'cycle') {
      if (!held && !engine.playing) return null;
      return ((performance.now() / 1000) * 0.6 * 2 * Math.PI) % (2 * Math.PI);
    }
    if (!lt) return null;
    const el = (performance.now() - lt.t) / 1000;
    if (def.mode === 'evolve') return el <= def.duration ? el : null;
    return el <= def.duration ? def.xMin + (el / def.duration) * (def.xMax - def.xMin) : null;
  };

  const presets = MATH_PRESETS.filter((p) => (spectral ? p.mode === 'C' : p.mode === 'A'));
  const applyPreset = (id: string) => {
    const p = MATH_PRESETS.find((x) => x.id === id)!;
    if (p.mode === 'C') setSDef({ ...spectralDef(), ...p.spectral, manual: new Array(16).fill(1) });
    else setDef({ ...mathDef(), ...p.def });
    st().toast(p.tip);
  };

  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 10, flexWrap: 'nowrap' }}>
      <div className="col grow" style={{ gap: 10 }}>
        <div className="panel"><div className="panel-b col" style={{ gap: 8 }}>
          <div className="row" style={{ gap: 6 }}>
            <span className="label">Oscillator</span>
            <div className="seg">{[0, 1, 2].map((i) => (
              <button key={i} className={slot === i ? 'on' : ''} onClick={() => setSlot(i)} data-tip={`Edit oscillator ${i + 1} (${patch.oscs[i].enabled ? patch.oscs[i].wave : 'off'})`}>
                {i + 1}{patch.oscs[i].enabled ? (patch.oscs[i].wave === 'math' ? ' ∿' : patch.oscs[i].wave === 'spectral' ? ' ≋' : '') : ' ·'}
              </button>))}
            </div>
            {!active && <button className="primary" onClick={() => (spectral ? setSDef({}) : setDef({}))}>Use {spectral ? 'spectrum' : 'equation'} on oscillator {slot + 1}</button>}
            {active && <span className="hint">Oscillator {slot + 1} of “{track.name}” is driven by this {spectral ? 'spectrum' : 'equation'}.</span>}
            <span className="spacer" />
            <span className="label">Presets</span>
            <select value="" onChange={(e) => e.target.value && applyPreset(e.target.value)}>
              <option value="">Choose…</option>
              {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          {spectral ? (
            <div className="row" style={{ gap: 10 }}>
              <ExprInput label="a(n) =" value={sdef.ampExpr} vars={['n']} onChange={(v) => setSDef({ ampExpr: v })} />
              <ExprInput label="phase(n) =" value={sdef.phaseExpr} vars={['n']} width={300} onChange={(v) => setSDef({ phaseExpr: v })} />
            </div>
          ) : (
            <ExprInput label="f(x) =" value={def.expr} vars={['x', 't']} onChange={(v) => setDef({ expr: v })} />
          )}
          <div className="row" style={{ gap: 4 }}>
            {presets.slice(0, 12).map((p) => <span key={p.id} className="chip" data-tip={p.tip} onClick={() => applyPreset(p.id)}>{p.name}</span>)}
          </div>
          <ParamSliders names={names} params={spectral ? sdef.params : def.params} onChange={(k, v) => (spectral ? setSDef({ params: { ...sdef.params, [k]: v } }, 'param-' + k) : setDef({ params: { ...def.params, [k]: v } }, 'param-' + k))} />
        </div></div>
        <Plot series={series} view={view} onView={setView} height={340} playhead={playhead}
          xLabel={spectral || def.mode === 'cycle' ? 'x (phase, one cycle = 2π)' : def.mode === 'evolve' ? 't (seconds)' : 'x'}
          yLabel="amplitude"
          defaultView={spectral || def.mode === 'cycle' ? { x0: -0.3, x1: 2 * Math.PI + 0.3, y0: -1.6, y1: 1.6 } : undefined}
          onInspect={(x) => { if (spectral) return `x=${x.toFixed(3)}`; if (!ce) return null; const y = ce.eval2(x, 0); return `x = ${x.toFixed(4)}   f(x) = ${isFinite(y) ? y.toFixed(5) : 'undefined'}`; }} />
        <div className="row" style={{ gap: 10, alignItems: 'stretch', flexWrap: 'nowrap' }}>
          <div className="panel" style={{ flex: 1 }}>
            <div className="panel-h">Live output (scope + spectrum)</div>
            <div className="panel-b"><Scope height={110} mode="both" color="#b388ff" /></div>
          </div>
          {harmonics && (
            <div className="panel" style={{ width: 330 }}>
              <div className="panel-h">Harmonic content</div>
              <div className="panel-b"><HarmonicBars values={harmonics} /></div>
            </div>
          )}
        </div>
      </div>

      <div className="col" style={{ width: 330, flexShrink: 0, gap: 10 }}>
        <Section title="Play">
          <div className="col" style={{ gap: 8 }}>
            <Keyboard low={48} octaves={2} height={64} />
            <div className="row">
              <button className={drone.drone !== null ? 'on' : ''} data-tip="Hold a sustained note so you can tweak the equation while listening" onClick={() => (drone.drone !== null ? drone.stop() : drone.start(57))}>
                {drone.drone !== null ? '■ Stop drone' : '▶ Hold drone (A3)'}
              </button>
              <span className="hint">or play keys A–K</span>
            </div>
          </div>
        </Section>
        {!spectral && (
          <Section title="Waveform mapping" tip="How the equation becomes sound">
            <div className="col" style={{ gap: 8 }}>
              <div className="seg">
                {(['cycle', 'oneshot', 'evolve'] as const).map((m) => (
                  <button key={m} className={def.mode === m ? 'on' : ''} onClick={() => setDef({ mode: m, ...(m === 'oneshot' && def.xMax <= 2 * Math.PI + 0.01 ? { xMin: 0, xMax: 60 } : {}) })}
                    data-tip={m === 'cycle' ? 'f(x) over x∈[0,2π] is ONE period, repeated at the note frequency (wavetable)' : m === 'oneshot' ? 'x sweeps a range over a fixed time — like a recorded sample, transposed by the keyboard' : 'x = phase at the note pitch and t = time: write sounds that change, e.g. sin(x)*exp(-2t)'}>
                    {m === 'cycle' ? 'Periodic cycle' : m === 'oneshot' ? 'One-shot' : 'Evolving f(x,t)'}
                  </button>
                ))}
              </div>
              <div className="row" style={{ gap: 4 }}>
                {def.mode === 'oneshot' && <>
                  <Knob label="x min" value={def.xMin} min={-100} max={100} def={0} onChange={(v) => setDef({ xMin: Math.min(v, def.xMax - 0.01) }, 'xmin')} />
                  <Knob label="x max" value={def.xMax} min={-100} max={400} def={60} onChange={(v) => setDef({ xMax: Math.max(v, def.xMin + 0.01) }, 'xmax')} />
                </>}
                {def.mode !== 'cycle' && <Knob label="Duration" value={def.duration} min={0.05} max={10} log unit="s" def={1.5} onChange={(v) => setDef({ duration: v }, 'dur')} tip="Length of the rendered sound (at C4)" />}
                <Knob label="Phase" value={def.phase} min={0} max={1} def={0} onChange={(v) => setDef({ phase: v }, 'phase')} tip="Shifts x (fraction of the cycle / range)" />
                <Knob label="Offset" value={def.offset} min={-2} max={2} def={0} bipolar onChange={(v) => setDef({ offset: v }, 'offset')} tip="Adds a constant to f(x) before processing" />
              </div>
              <label className="row"><input type="checkbox" checked={def.normalize} onChange={(e) => setDef({ normalize: e.target.checked })} />Normalize (prevent clipping) — otherwise clamp to ±1</label>
            </div>
          </Section>
        )}
        {spectral && (
          <Section title="Harmonic sliders" tip="Multiply each harmonic's amplitude by hand">
            <div className="col" style={{ gap: 8 }}>
              <label className="field">Harmonics <input type="range" min={1} max={256} value={sdef.count} onChange={(e) => setSDef({ count: Number(e.target.value) }, 'count')} style={{ width: 140 }} /><span className="mono">{sdef.count}</span></label>
              <div className="row" style={{ gap: 3, alignItems: 'flex-end', height: 110 }}>
                {sdef.manual.map((v, i) => (
                  <div key={i} className="col" style={{ gap: 2, alignItems: 'center' }}>
                    <input type="range" min={0} max={2} step={0.01} value={v} data-tip={`Harmonic ${i + 1} × ${v.toFixed(2)}`}
                      style={{ writingMode: 'vertical-lr', direction: 'rtl', width: 16, height: 90 } as React.CSSProperties}
                      onChange={(e) => { const m = [...sdef.manual]; m[i] = parseFloat(e.target.value); setSDef({ manual: m }, 'manual'); }} />
                    <span style={{ fontSize: 9 }} className="muted">{i + 1}</span>
                  </div>
                ))}
              </div>
              <button className="small" onClick={() => setSDef({ manual: new Array(16).fill(1) })}>Reset sliders</button>
            </div>
          </Section>
        )}
        <Section title="Oscillator & tone">
          <div className="row" style={{ gap: 4 }}>
            <Knob label="Level" value={o.level} min={0} max={1} def={0.8} onChange={(v) => setOsc((x) => { x.level = v; }, 'lvl')} tip="Amplitude of this oscillator" />
            <Knob label="Octave" value={o.octave} min={-3} max={3} step={1} def={0} bipolar onChange={(v) => setOsc((x) => { x.octave = v; }, 'oct')} />
            <Knob label="Semi" value={o.semi} min={-12} max={12} step={1} def={0} bipolar onChange={(v) => setOsc((x) => { x.semi = v; }, 'semi')} />
            <Knob label="Fixed Hz" value={o.fixedFreq} min={0} max={2000} def={0} format={(v) => (v < 1 ? 'key' : `${v.toFixed(0)}Hz`)} onChange={(v) => setOsc((x) => { x.fixedFreq = v < 1 ? 0 : v; }, 'ffreq')} tip="Frequency: 'key' follows the keyboard; otherwise a fixed frequency" />
            <Knob label="Unison" value={o.unison} min={1} max={3} step={1} def={1} onChange={(v) => setOsc((x) => { x.unison = v; }, 'uni')} />
            <Knob label="Detune" value={o.detune} min={0} max={50} def={0} unit="¢" onChange={(v) => setOsc((x) => { x.detune = v; }, 'det')} />
          </div>
          <div className="row" style={{ gap: 4, marginTop: 6 }}>
            <Knob label="Cutoff" value={patch.filter.cutoff} min={30} max={18000} log unit="Hz" def={4000} onChange={(v) => update((p) => { p.filter.cutoff = v; }, 'cut')} />
            <Knob label="Reso" value={patch.filter.resonance} min={0.1} max={20} log def={1} onChange={(v) => update((p) => { p.filter.resonance = v; }, 'res')} />
            <Knob label="Attack" value={patch.ampEnv.a} min={0.001} max={4} log unit="s" def={0.01} onChange={(v) => update((p) => { p.ampEnv.a = v; }, 'att')} />
            <Knob label="Decay" value={patch.ampEnv.d} min={0.01} max={6} log unit="s" def={0.4} onChange={(v) => update((p) => { p.ampEnv.d = v; }, 'dec')} />
            <Knob label="Sustain" value={patch.ampEnv.s} min={0} max={1} def={0.7} onChange={(v) => update((p) => { p.ampEnv.s = v; }, 'sus')} />
            <Knob label="Release" value={patch.ampEnv.r} min={0.01} max={8} log unit="s" def={0.4} onChange={(v) => update((p) => { p.ampEnv.r = v; }, 'rel')} />
          </div>
          <div className="row" style={{ marginTop: 6 }}>
            {patch.oscs.map((x, i) => i !== slot && x.enabled && (
              <button key={i} className="small" onClick={() => update((p) => { p.oscs[i].enabled = false; })} data-tip={`Oscillator ${i + 1} (${x.wave}) also sounds — mute it to hear only the equation`}>Mute osc {i + 1}</button>
            ))}
            <button className="small" onClick={() => st().setView('synth')}>Full synth controls →</button>
          </div>
        </Section>
      </div>
    </div>
  );
}

function HarmonicBars({ values }: { values: number[] }) {
  const max = Math.max(1e-9, ...values);
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 110 }}>
      {values.map((v, i) => (
        <div key={i} data-tip={`Harmonic ${i + 1}: ${(v / max * 100).toFixed(1)}%`} style={{ flex: 1, height: `${Math.max(1, (v / max) * 100)}%`, background: `linear-gradient(180deg, #b388ff, #5ce1e6)`, borderRadius: '2px 2px 0 0', opacity: 0.85 }} />
      ))}
    </div>
  );
}

// ---------------- Modulation by equations ----------------
const TARGETS: { id: MathMod['target']; name: string; unit: string; max: number; tip: string }[] = [
  { id: 'pitch', name: 'Pitch', unit: 'semitones', max: 24, tip: 'f(t) × depth semitones added to the note pitch' },
  { id: 'cutoff', name: 'Filter cutoff', unit: 'octaves', max: 6, tip: 'f(t) × depth octaves added to the filter cutoff' },
  { id: 'amp', name: 'Amplitude', unit: '0–1', max: 1, tip: 'Volume = (1 − depth) + depth × f(t). Try exp(-t) for a decay.' },
  { id: 'pan', name: 'Panning', unit: '0–1', max: 1, tip: 'f(t) × depth moves the sound left/right' },
  { id: 'fm', name: 'FM amount', unit: 'index', max: 4, tip: 'Adds to oscillator 2/3 frequency-modulation depth' },
];
const MOD_PRESETS = [
  { expr: 'sin(2pi*5*t)', target: 'pitch', depth: 0.3, name: 'Vibrato' },
  { expr: 'exp(-3t)', target: 'cutoff', depth: 3, name: 'Filter decay' },
  { expr: 'exp(-t)', target: 'amp', depth: 1, name: 'Exp. decay' },
  { expr: 'cos(2pi*0.25*t)', target: 'pan', depth: 0.8, name: 'Slow pan' },
  { expr: 'logistic(floor(t*8), 3.9)*2-1', target: 'cutoff', depth: 2, name: 'Chaotic filter' },
  { expr: 'noise(t*4)', target: 'pitch', depth: 0.5, name: 'Wobbly pitch' },
  { expr: 'square(2pi*4*t)', target: 'amp', depth: 0.8, name: 'Gate stutter' },
  { expr: '-12*min(t,1)', target: 'pitch', depth: 1, name: 'Dive bomb' },
] as const;

function ModulationMode({ track }: { track: Track }) {
  const { patch, update } = useTrackPatch(track);
  const [view, setView] = useState<View>({ x0: 0, x1: 4, y0: -1.5, y1: 1.5 });
  const colors = ['#b388ff', '#5ce1e6', '#ffb86b', '#69db7c', '#f783ac', '#ffd43b'];
  const add = (m?: Partial<MathMod>) => update((p) => { p.mathMods.push({ id: uid('mm'), enabled: true, expr: 'sin(2pi*t)', params: {}, target: 'cutoff', depth: 1, rate: 1, ...m } as Draft<MathMod>); });
  const series = patch.mathMods.map((m, i) => {
    const c = tryCompile(m.expr, ['t'], m.params);
    return { fn: (t: number) => (c && m.enabled ? c.eval1(t * m.rate) : NaN), color: colors[i % colors.length], label: `${m.target}: ${m.expr}`, width: 2 };
  });
  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 10, flexWrap: 'nowrap' }}>
      <div className="col grow" style={{ gap: 10 }}>
        <div className="panel"><div className="panel-b col" style={{ gap: 10 }}>
          <div className="hint" style={{ fontSize: 12 }}>Each equation is a function of <b className="mono">t</b> = seconds since the note started. It is pre-computed per note at 200 points/sec and drives the parameter sample-accurately. Several can run at once on different parameters.</div>
          {patch.mathMods.map((m, i) => {
            const tgt = TARGETS.find((t) => t.id === m.target)!;
            let names: string[] = [];
            try { names = compile(m.expr, ['t']).params; } catch { /* */ }
            return (
              <div key={m.id} className="panel" style={{ background: 'var(--bg2)', borderLeft: `3px solid ${colors[i % colors.length]}` }}>
                <div className="panel-b col" style={{ gap: 6 }}>
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    <input type="checkbox" checked={m.enabled} onChange={(e) => update((p) => { p.mathMods[i].enabled = e.target.checked; })} data-tip="Enable" />
                    <ExprInput label="f(t) =" value={m.expr} vars={['t']} onChange={(v) => update((p) => { p.mathMods[i].expr = v; })} />
                    <span className="label">→</span>
                    <select value={m.target} data-tip={tgt.tip} onChange={(e) => update((p) => { p.mathMods[i].target = e.target.value as MathMod['target']; })}>
                      {TARGETS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                    <Knob label={`Depth (${tgt.unit})`} value={m.depth} min={0} max={tgt.max} def={1} size={30} onChange={(v) => update((p) => { p.mathMods[i].depth = v; }, 'mmd' + m.id)} />
                    <Knob label="Time scale" value={m.rate} min={0.05} max={20} log def={1} size={30} onChange={(v) => update((p) => { p.mathMods[i].rate = v; }, 'mmr' + m.id)} tip="Speeds up / slows down t" />
                    <button className="small danger" onClick={() => update((p) => { p.mathMods.splice(i, 1); })}>✕</button>
                  </div>
                  {names.length > 0 && <ParamSliders names={names} params={m.params} onChange={(k, v) => update((p) => { p.mathMods[i].params = { ...p.mathMods[i].params, [k]: v }; }, 'mmp' + m.id + k)} />}
                </div>
              </div>
            );
          })}
          <div className="row">
            <button className="primary" onClick={() => add()}>＋ Add modulation equation</button>
            <span className="label">Ideas:</span>
            {MOD_PRESETS.map((p) => <span key={p.name} className="chip" onClick={() => add({ expr: p.expr, target: p.target, depth: p.depth })}>{p.name}</span>)}
          </div>
        </div></div>
        <Plot series={series} view={view} onView={setView} height={300} xLabel="t (seconds after note-on)" yLabel="f(t)" defaultView={{ x0: 0, x1: 4, y0: -1.5, y1: 1.5 }}
          onInspect={(x) => `t = ${x.toFixed(3)} s`} />
      </div>
      <div className="col" style={{ width: 330, flexShrink: 0, gap: 10 }}>
        <Section title="Play"><Keyboard low={48} octaves={2} height={64} /><div className="hint" style={{ marginTop: 6 }}>Hold notes to hear the modulation unfold over time.</div></Section>
        <Section title="Live output"><Scope height={110} mode="both" /></Section>
      </div>
    </div>
  );
}

export { mkOsc, mathModCurve, liveTrackId };

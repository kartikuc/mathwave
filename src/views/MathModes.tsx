import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import type { Note, Track } from '../state/types';
import { compile, tryCompile } from '../math/parser';
import { Plot, View } from '../ui/Plot';
import { Knob, Section, useAnimationFrame, useHiDPICanvas, useElementSize } from '../ui/controls';
import { Scope } from '../ui/Visualizers';
import { MELODY_PRESETS } from '../state/presets';
import { graphToMelody, MapRange, ParamTarget, parametricToNotes, ParametricOpts, renderParametric, sampleParametric, parseCSV, dataToNotes, renderData, SAMPLE_CSV, DataMapOpts } from '../math/sonify';
import { NOTE_NAMES, SCALES, noteName } from '../util/music';
import { ExprInput, ParamSliders } from './MathSynth';
import { putAudio } from '../audio/buffers';
import { uid } from '../util/id';

function targetName(t?: Track) { return t ? t.name : 'a new track'; }

/** Find a free bar to place a new clip on a track (after the last clip). */
function placeAt(t: Track | undefined, bar: number) {
  if (!t) return 0;
  const end = t.clips.reduce((a, c) => Math.max(a, c.start + c.length), 0);
  return Math.ceil(end / bar) * bar;
}

function ensureTrack(target: Track | undefined, wantMelodic: boolean, name: string): string {
  const st = useStore.getState();
  if (target && (!wantMelodic || target.instrument.type !== 'drums')) return target.id;
  return st.addTrack('warm-lead', name);
}

// ================= Mode B =================
export function MelodyMode({ target }: { target?: Track }) {
  const project = useStore((s) => s.project);
  const st = useStore.getState;
  const [expr, setExpr] = useState('sin(x) + 0.5sin(3x)');
  const [params, setParams] = useState<Record<string, number>>({});
  const [xMin, setXMin] = useState(0);
  const [xMax, setXMax] = useState(4 * Math.PI);
  const [steps, setSteps] = useState(32);
  const [stepBeats, setStepBeats] = useState(0.5);
  const [gate, setGate] = useState(0.9);
  const [low, setLow] = useState(60);
  const [high, setHigh] = useState(84);
  const [scale, setScale] = useState<string>(project.key.scale === 'chromatic' ? 'pentMinor' : project.key.scale);
  const [root, setRoot] = useState(project.key.root);
  const [slopeVel, setSlopeVel] = useState(true);
  const [curvTimbre, setCurvTimbre] = useState(true);
  const [merge, setMerge] = useState(true);
  const [rest, setRest] = useState(0);
  const [view, setView] = useState<View>({ x0: 0, x1: 4 * Math.PI, y0: -2, y1: 2 });
  const preview = useRef<{ t0: number; spb: number } | null>(null);

  const names = useMemo(() => { try { return compile(expr, ['x']).params; } catch { return []; } }, [expr]);
  const ce = useMemo(() => tryCompile(expr, ['x'], params), [expr, params]);
  const res = useMemo(() => graphToMelody({ expr, params, xMin, xMax, steps, stepBeats, root, scale, lowNote: low, highNote: high, slopeToVelocity: slopeVel, curvatureToTimbre: curvTimbre, mergeRepeats: merge, gate, restBelow: rest > 0 ? rest : undefined }), [expr, params, xMin, xMax, steps, stepBeats, root, scale, low, high, slopeVel, curvTimbre, merge, gate, rest]);

  // auto-fit view on expression / range change
  useEffect(() => {
    const pad = (res.yHi - res.yLo) * 0.15 || 1;
    setView({ x0: xMin - (xMax - xMin) * 0.03, x1: xMax + (xMax - xMin) * 0.03, y0: res.yLo - pad, y1: res.yHi + pad });
  }, [expr, xMin, xMax]); // eslint-disable-line

  const markers = res.samples.filter((s) => s.midi !== null).map((s) => ({ x: s.x, y: s.y, color: `hsl(${180 + s.timbre * 120}, 80%, ${45 + s.vel * 30}%)`, r: 2 + s.vel * 3 }));
  const melodic = target && target.instrument.type !== 'drums' ? target : undefined;

  const play = async () => {
    await engine.resume();
    const tid = melodic?.id;
    const host = tid ? engine.hosts.get(tid) : undefined;
    if (!host) { st().toast('Select a melodic (non-drum) track to preview on', 'error'); return; }
    host.allNotesOff();
    const spb = 60 / project.bpm;
    const t0 = engine.ctx.currentTime + 0.08;
    for (const n of res.notes) host.playNote(n.pitch, n.vel, t0 + n.start * spb, n.dur * spb, n.timbre);
    preview.current = { t0, spb };
  };
  const stop = () => { if (melodic) engine.hosts.get(melodic.id)?.allNotesOff(); preview.current = null; };
  const playhead = () => {
    const p = preview.current;
    if (!p || !engine.ready) return null;
    const beats = (engine.ctx.currentTime - p.t0) / p.spb;
    const total = steps * stepBeats;
    if (beats < 0 || beats > total) return beats > total ? (preview.current = null) : null;
    return xMin + (beats / stepBeats / Math.max(1, steps - 1)) * (xMax - xMin);
  };
  const create = (replace: boolean) => {
    const bar = project.timeSig[0];
    const lenBeats = Math.ceil((steps * stepBeats) / bar) * bar;
    const notes = res.notes.map(({ id: _i, ...n }) => n);
    if (replace) {
      const sel = st().selectedClipId;
      const clip = melodic?.clips.find((c) => c.id === sel && c.kind === 'midi');
      if (!melodic || !clip) { st().toast('Select a MIDI clip on this track in the Studio first', 'error'); return; }
      st().updateClip(melodic.id, clip.id, (c) => { c.notes = notes.map((n) => ({ ...n, id: uid('n') })); c.length = Math.max(c.length, lenBeats); c.name = `y = ${expr}`; });
      st().toast('Clip notes replaced', 'success');
      return;
    }
    const tid = ensureTrack(melodic, true, 'Math Melody');
    const t = useStore.getState().project.tracks.find((x) => x.id === tid);
    const start = placeAt(t, bar);
    const id = st().addClip(tid, start, lenBeats, notes, `y = ${expr}`);
    st().toast(`Melody clip created on “${t?.name}” at bar ${start / bar + 1}`, 'success');
    st().selectClip(tid, id);
  };

  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 10, flexWrap: 'nowrap' }}>
      <div className="col grow" style={{ gap: 10 }}>
        <div className="panel"><div className="panel-b col" style={{ gap: 8 }}>
          <ExprInput label="y =" value={expr} vars={['x']} onChange={setExpr} />
          <div className="row" style={{ gap: 4 }}>
            {MELODY_PRESETS.map((p) => <span key={p.name} className="chip" data-tip={`${p.expr} — ${p.tip}`} onClick={() => { setExpr(p.expr); setXMin(p.xMin); setXMax(p.xMax); }}>{p.name}</span>)}
          </div>
          <ParamSliders names={names} params={params} onChange={(k, v) => setParams({ ...params, [k]: v })} />
        </div></div>
        <Plot series={[{ fn: (x) => (ce ? ce.eval1(x) : NaN), color: '#b388ff', label: `y = ${expr}`, width: 2.5 },
          { points: res.samples.map((s) => ({ x: s.x, y: s.midi === null ? NaN : res.yLo + ((s.midi - low) / Math.max(1, high - low)) * (res.yHi - res.yLo) })), color: 'rgba(92,225,230,0.5)', steps: true, width: 1.5, label: 'quantized pitch' }]}
          markers={markers} view={view} onView={setView} height={320} playhead={playhead} xLabel="x → time" yLabel="y → pitch"
          onInspect={(x) => {
            const i = Math.round(((x - xMin) / (xMax - xMin)) * (steps - 1));
            const s = res.samples[Math.max(0, Math.min(res.samples.length - 1, i))];
            return s ? `step ${i + 1}: x=${s.x.toFixed(3)} y=${s.y.toFixed(3)} → ${s.midi !== null ? noteName(s.midi) : 'rest'} vel ${Math.round(s.vel * 100)}%` : null;
          }} />
        <NotePreview notes={res.notes} low={low} high={high} total={steps * stepBeats} color={melodic?.color ?? '#5ce1e6'} playhead={() => { const p = preview.current; return p && engine.ready ? (engine.ctx.currentTime - p.t0) / p.spb : null; }} />
        {res.error && <div className="error">{res.error}</div>}
      </div>
      <div className="col" style={{ width: 330, flexShrink: 0, gap: 10 }}>
        <Section title="Hear & use it">
          <div className="col" style={{ gap: 8 }}>
            <div className="row">
              <button className="primary" onClick={play} disabled={!melodic}>▶ Preview</button>
              <button onClick={stop}>■</button>
              <span className="hint">{res.notes.length} notes on {targetName(melodic)}</span>
            </div>
            <button className="primary" onClick={() => create(false)} data-tip="Adds a new MIDI clip after the last clip on the target track">＋ Create clip on {targetName(melodic)}</button>
            <button onClick={() => create(true)} data-tip="Overwrite the notes of the clip selected in the Studio">Replace selected clip's notes</button>
            {!melodic && <div className="hint">Tip: choose a melodic track at the top-right (drum tracks can't play melodies). A new “Math Melody” track will be created otherwise.</div>}
          </div>
        </Section>
        <Section title="Mapping">
          <div className="col" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 4 }}>
              <Knob label="x from" value={xMin} min={-50} max={50} def={0} onChange={setXMin} />
              <Knob label="x to" value={xMax} min={-50} max={100} def={12.57} onChange={(v) => setXMax(Math.max(xMin + 0.1, v))} />
              <Knob label="Notes" value={steps} min={2} max={128} step={1} def={32} onChange={setSteps} tip="How many times the graph is sampled" />
              <Knob label="Gate" value={gate} min={0.1} max={1} def={0.9} onChange={setGate} tip="Note length as a fraction of each step" />
              <Knob label="Rest <" value={rest} min={0} max={0.6} def={0} onChange={setRest} tip="Low parts of the graph become silence" format={(v) => (v < 0.01 ? 'off' : `${Math.round(v * 100)}%`)} />
            </div>
            <label className="field">Step
              <select value={stepBeats} onChange={(e) => setStepBeats(Number(e.target.value))}>
                <option value={1}>1/4 note</option><option value={0.5}>1/8 note</option><option value={0.25}>1/16 note</option><option value={1 / 3}>1/8 triplet</option><option value={2}>1/2 note</option>
              </select></label>
            <div className="row">
              <label className="field">Key <select value={root} onChange={(e) => setRoot(Number(e.target.value))}>{NOTE_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}</select></label>
              <select value={scale} onChange={(e) => setScale(e.target.value)} style={{ maxWidth: 150 }}>{Object.entries(SCALES).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</select>
            </div>
            <div className="row" style={{ gap: 4 }}>
              <Knob label={`Low ${noteName(low)}`} value={low} min={24} max={96} step={1} def={60} onChange={(v) => setLow(Math.min(v, high - 1))} />
              <Knob label={`High ${noteName(high)}`} value={high} min={25} max={108} step={1} def={84} onChange={(v) => setHigh(Math.max(v, low + 1))} />
            </div>
            <label className="row" data-tip="Steep parts of the graph play louder"><input type="checkbox" checked={slopeVel} onChange={(e) => setSlopeVel(e.target.checked)} />Slope → velocity (loudness)</label>
            <label className="row" data-tip="Curvy parts change the filter brightness of each note"><input type="checkbox" checked={curvTimbre} onChange={(e) => setCurvTimbre(e.target.checked)} />Curvature → timbre (brightness)</label>
            <label className="row" data-tip="Consecutive equal notes become one longer note"><input type="checkbox" checked={merge} onChange={(e) => setMerge(e.target.checked)} />Merge repeated notes</label>
          </div>
        </Section>
      </div>
    </div>
  );
}

function NotePreview({ notes, low, high, total, color, playhead }: { notes: Note[]; low: number; high: number; total: number; color: string; playhead: () => number | null }) {
  const [box, size] = useElementSize<HTMLDivElement>();
  const H = 90;
  const { ref, ctx2d } = useHiDPICanvas(size.w, H);
  useAnimationFrame(() => {
    const g = ctx2d();
    if (!g || !size.w) return;
    g.fillStyle = '#090b10'; g.fillRect(0, 0, size.w, H);
    const range = Math.max(1, high - low + 1);
    const nh = Math.max(2, H / range);
    for (const n of notes) {
      const x = (n.start / total) * size.w, w = Math.max(2, (n.dur / total) * size.w - 1);
      const y = H - ((n.pitch - low + 1) / range) * H;
      g.globalAlpha = 0.4 + n.vel * 0.6;
      g.fillStyle = color;
      g.fillRect(x, y, w, nh - 1);
    }
    g.globalAlpha = 1;
    const ph = playhead();
    if (ph !== null && ph >= 0 && ph <= total) { g.fillStyle = '#fff'; g.fillRect((ph / total) * size.w, 0, 1.5, H); }
  });
  return <div ref={box} style={{ height: H, borderRadius: 6, overflow: 'hidden', border: '1px solid var(--line)' }} data-tip="Resulting notes (piano-roll view)"><canvas ref={ref} /></div>;
}

// ================= Mode D =================
const PARAM_PRESETS = [
  { name: 'Circle', x: 'cos(t)', y: 'sin(t)', z: '', t: [0, 2 * Math.PI] },
  { name: 'Lissajous 3:2', x: 'sin(3t)', y: 'sin(2t)', z: '', t: [0, 2 * Math.PI] },
  { name: 'Spiral', x: 't*cos(t)', y: 't*sin(t)', z: 't', t: [0, 6 * Math.PI] },
  { name: 'Rose (k=4)', x: 'cos(k*t)*cos(t)', y: 'cos(k*t)*sin(t)', z: '', t: [0, 2 * Math.PI] },
  { name: 'Butterfly', x: 'sin(t)*(exp(cos(t)) - 2cos(4t) - sin(t/12)^5)', y: 'cos(t)*(exp(cos(t)) - 2cos(4t) - sin(t/12)^5)', z: '', t: [0, 4 * Math.PI] },
  { name: 'Heart', x: '16sin(t)^3', y: '13cos(t) - 5cos(2t) - 2cos(3t) - cos(4t)', z: '', t: [0, 2 * Math.PI] },
  { name: 'Helix', x: 'cos(5t)', y: 'sin(5t)', z: 't', t: [0, 2 * Math.PI] },
  { name: 'Damped pendulum', x: 'exp(-0.1t)*sin(t)', y: 'exp(-0.1t)*cos(1.5t)', z: 'exp(-0.1t)', t: [0, 30] },
];
const TARGET_OPTS: { id: ParamTarget; name: string; lo: number; hi: number }[] = [
  { id: 'pitch', name: 'Pitch (MIDI)', lo: 48, hi: 84 }, { id: 'volume', name: 'Volume', lo: 0.1, hi: 1 },
  { id: 'pan', name: 'Pan', lo: -1, hi: 1 }, { id: 'cutoff', name: 'Filter cutoff (Hz)', lo: 300, hi: 8000 }, { id: 'none', name: '— none —', lo: 0, hi: 1 },
];

export function ParametricMode({ target }: { target?: Track }) {
  const project = useStore((s) => s.project);
  const st = useStore.getState;
  const [o, setO] = useState<ParametricOpts>({
    xExpr: 'sin(3t)', yExpr: 'sin(2t)', zExpr: '', params: { k: 4 }, tMin: 0, tMax: 2 * Math.PI, duration: 4, wave: 'sawtooth',
    mapX: { target: 'pitch', lo: 52, hi: 76 }, mapY: { target: 'cutoff', lo: 400, hi: 6000 }, mapZ: { target: 'pan', lo: -1, hi: 1 },
    quantize: { root: project.key.root, scale: project.key.scale === 'chromatic' ? 'pentMinor' : project.key.scale },
  });
  const set = (p: Partial<ParametricOpts>) => setO((x) => ({ ...x, ...p }));
  const res = useMemo(() => sampleParametric(o, 800), [o]);
  const names = useMemo(() => { try { return [...new Set([...compile(o.xExpr, ['t']).params, ...compile(o.yExpr, ['t']).params, ...(o.zExpr ? compile(o.zExpr, ['t']).params : [])])]; } catch { return []; } }, [o.xExpr, o.yExpr, o.zExpr]);
  const fit = (): View => {
    const b = res.bounds;
    const px = (b.x[1] - b.x[0]) * 0.12 || 1, py = (b.y[1] - b.y[0]) * 0.12 || 1;
    return { x0: b.x[0] - px, x1: b.x[1] + px, y0: b.y[0] - py, y1: b.y[1] + py };
  };
  const [view, setView] = useState<View>(fit);
  useEffect(() => setView(fit()), [o.xExpr, o.yExpr, o.tMin, o.tMax]); // eslint-disable-line
  const pv = useRef<{ stop(): void; startTime: number; duration: number } | null>(null);
  const [steps, setSteps] = useState(32);
  const fx = useMemo(() => tryCompile(o.xExpr, ['t'], o.params), [o.xExpr, o.params]);
  const fy = useMemo(() => tryCompile(o.yExpr, ['t'], o.params), [o.yExpr, o.params]);

  const preview = () => {
    pv.current?.stop();
    const r = renderParametric(o, engine.sampleRate);
    if (r.error) { st().toast(r.error, 'error'); return; }
    pv.current = engine.previewBuffer(r.channels, engine.sampleRate);
  };
  const dot = () => {
    const p = pv.current;
    if (!p || !engine.ready || !fx || !fy) return null;
    const el = engine.ctx.currentTime - p.startTime;
    if (el < 0 || el > p.duration) return null;
    const t = o.tMin + (el / p.duration) * (o.tMax - o.tMin);
    return { x: fx.eval1(t), y: fy.eval1(t), color: '#ffb86b' };
  };
  const addAudio = () => {
    const r = renderParametric(o, engine.sampleRate);
    if (r.error) return;
    const id = uid('aud');
    putAudio({ id, name: `Parametric ${o.xExpr}, ${o.yExpr}`, sampleRate: engine.sampleRate, channels: r.channels });
    const tid = ensureTrack(target, false, 'Math Audio');
    const t = useStore.getState().project.tracks.find((x) => x.id === tid);
    const start = placeAt(t, project.timeSig[0]);
    st().addAudioClip(tid, start, id, o.duration * (project.bpm / 60), `(${o.xExpr}, ${o.yExpr})`);
    st().toast(`Audio clip added to “${t?.name}” at bar ${start / project.timeSig[0] + 1}`, 'success');
  };
  const addNotes = () => {
    const stepB = 0.5;
    const ns = parametricToNotes(o, steps, stepB).map(({ id: _i, ...n }) => n);
    const tid = ensureTrack(target, true, 'Math Melody');
    const t = useStore.getState().project.tracks.find((x) => x.id === tid);
    const bar = project.timeSig[0];
    const start = placeAt(t, bar);
    st().addClip(tid, start, Math.ceil((steps * stepB) / bar) * bar, ns, `curve (${o.xExpr}, ${o.yExpr})`);
    st().toast(`Melody from the curve added to “${t?.name}”`, 'success');
  };
  const mapRow = (k: 'mapX' | 'mapY' | 'mapZ', label: string) => {
    const m = o[k];
    const opt = TARGET_OPTS.find((x) => x.id === m.target)!;
    const setM = (p: Partial<MapRange>) => set({ [k]: { ...m, ...p } } as Partial<ParametricOpts>);
    return (
      <div key={k} className="row" style={{ gap: 5, flexWrap: 'nowrap' }}>
        <span className="mono" style={{ width: 30, color: 'var(--accent2)' }}>{label}</span>
        <select value={m.target} style={{ width: 128 }} onChange={(e) => { const t = TARGET_OPTS.find((x) => x.id === e.target.value)!; setM({ target: t.id, lo: t.lo, hi: t.hi }); }}>
          {TARGET_OPTS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        {m.target !== 'none' && <>
          <input type="number" value={m.lo} step={opt.id === 'cutoff' ? 100 : opt.id === 'pitch' ? 1 : 0.1} style={{ width: 58 }} onChange={(e) => setM({ lo: Number(e.target.value) })} onKeyDown={(e) => e.stopPropagation()} data-tip="Value at the minimum of the coordinate" />
          <span className="muted">→</span>
          <input type="number" value={m.hi} step={opt.id === 'cutoff' ? 100 : opt.id === 'pitch' ? 1 : 0.1} style={{ width: 58 }} onChange={(e) => setM({ hi: Number(e.target.value) })} onKeyDown={(e) => e.stopPropagation()} data-tip="Value at the maximum of the coordinate" />
        </>}
      </div>
    );
  };
  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 10, flexWrap: 'nowrap' }}>
      <div className="col grow" style={{ gap: 10 }}>
        <div className="panel"><div className="panel-b col" style={{ gap: 6 }}>
          <ExprInput label="x(t) =" value={o.xExpr} vars={['t']} onChange={(v) => set({ xExpr: v })} />
          <ExprInput label="y(t) =" value={o.yExpr} vars={['t']} onChange={(v) => set({ yExpr: v })} />
          <ExprInput label="z(t) =" value={o.zExpr} vars={['t']} placeholder="(optional third coordinate)" optional onChange={(v) => set({ zExpr: v })} />
          <div className="row" style={{ gap: 4 }}>
            {PARAM_PRESETS.map((p) => <span key={p.name} className="chip" onClick={() => set({ xExpr: p.x, yExpr: p.y, zExpr: p.z, tMin: p.t[0], tMax: p.t[1] })}>{p.name}</span>)}
          </div>
          <ParamSliders names={names} params={o.params} onChange={(k, v) => set({ params: { ...o.params, [k]: v } })} />
        </div></div>
        <Plot series={[{ points: res.pts.map((p) => ({ x: p.x, y: p.y })), color: '#b388ff', width: 2, label: 'trajectory (x, y)' }]}
          view={view} onView={setView} height={380} xLabel="x(t)" yLabel="y(t)" dot={dot} defaultView={fit()}
          markers={res.pts.length ? [{ x: res.pts[0].x, y: res.pts[0].y, color: '#69db7c', r: 5 }] : []}
          onInspect={(x) => `x = ${x.toFixed(3)}`} />
        <div className="hint">Green dot = start (t = {o.tMin.toFixed(2)}). The orange dot follows the sound while previewing. {res.error && <span className="error">{res.error}</span>}</div>
      </div>
      <div className="col" style={{ width: 340, flexShrink: 0, gap: 10 }}>
        <Section title="Hear & use it">
          <div className="col" style={{ gap: 8 }}>
            <div className="row"><button className="primary" onClick={preview}>▶ Preview</button><button onClick={() => pv.current?.stop()}>■</button></div>
            <button className="primary" onClick={addAudio} data-tip="Renders the continuous sound as an audio clip">＋ Add as audio clip to {targetName(target)}</button>
            <div className="row">
              <button onClick={addNotes} data-tip="Samples the curve into discrete notes (editable in the Piano Roll)">＋ Melody clip ({steps} notes)</button>
              <input type="range" min={8} max={64} value={steps} onChange={(e) => setSteps(Number(e.target.value))} style={{ width: 80 }} />
            </div>
          </div>
        </Section>
        <Section title="Coordinates → sound">
          <div className="col" style={{ gap: 6 }}>
            {mapRow('mapX', 'x →')}
            {mapRow('mapY', 'y →')}
            {mapRow('mapZ', 'z →')}
            <label className="row"><input type="checkbox" checked={!!o.quantize} onChange={(e) => set({ quantize: e.target.checked ? { root: project.key.root, scale: project.key.scale === 'chromatic' ? 'pentMinor' : project.key.scale } : null })} />Snap pitch to {NOTE_NAMES[project.key.root]} {SCALES[project.key.scale === 'chromatic' ? 'pentMinor' : project.key.scale]?.name}</label>
          </div>
        </Section>
        <Section title="Timing & tone">
          <div className="row" style={{ gap: 4 }}>
            <Knob label="t from" value={o.tMin} min={-20} max={20} def={0} onChange={(v) => set({ tMin: Math.min(v, o.tMax - 0.01) })} />
            <Knob label="t to" value={o.tMax} min={-20} max={100} def={6.28} onChange={(v) => set({ tMax: Math.max(v, o.tMin + 0.01) })} />
            <Knob label="Duration" value={o.duration} min={0.5} max={30} log unit="s" def={4} onChange={(v) => set({ duration: v })} tip="How long it takes to travel the curve" />
          </div>
          <div className="seg" style={{ marginTop: 8 }}>
            {['sine', 'triangle', 'sawtooth', 'square'].map((w) => <button key={w} className={o.wave === w ? 'on' : ''} onClick={() => set({ wave: w })}>{w}</button>)}
          </div>
        </Section>
        <Section title="Live output"><Scope height={90} mode="both" /></Section>
      </div>
    </div>
  );
}

// ================= Mode E =================
export function DataMode({ target }: { target?: Track }) {
  const project = useStore((s) => s.project);
  const st = useStore.getState;
  const [csv, setCsv] = useState(SAMPLE_CSV);
  const data = useMemo(() => parseCSV(csv), [csv]);
  const numericCols = data.headers.map((h, i) => ({ h, i })).filter(({ i }) => data.rows.some((r) => isFinite(r[i])));
  const [m, setM] = useState<DataMapOpts>({ pitchCol: 1, ampCol: 3, timbreCol: 2, panCol: 4, lowNote: 52, highNote: 84, root: project.key.root, scale: project.key.scale === 'chromatic' ? 'pentMinor' : project.key.scale, stepBeats: 0.5 });
  const setMap = (p: Partial<DataMapOpts>) => setM((x) => ({ ...x, ...p }));
  const fileIn = useRef<HTMLInputElement>(null);
  const pv = useRef<{ stop(): void; startTime: number; duration: number } | null>(null);
  const [view, setView] = useState<View>({ x0: -0.5, x1: Math.max(1, data.rows.length - 0.5), y0: -0.1, y1: 1.1 });
  useEffect(() => setView({ x0: -0.5, x1: Math.max(1, data.rows.length - 0.5), y0: -0.1, y1: 1.1 }), [data.rows.length]);
  // fix column indices if the CSV changes
  useEffect(() => {
    const valid = (c: number) => c >= 0 && numericCols.some((x) => x.i === c);
    if (!valid(m.pitchCol)) setMap({ pitchCol: numericCols[0]?.i ?? -1, ampCol: numericCols[1]?.i ?? -1, timbreCol: numericCols[2]?.i ?? -1, panCol: numericCols[3]?.i ?? -1 });
  }, [csv]); // eslint-disable-line

  const colors = { pitchCol: '#b388ff', ampCol: '#5ce1e6', timbreCol: '#ffb86b', panCol: '#69db7c' } as const;
  const series = (Object.keys(colors) as (keyof typeof colors)[]).filter((k) => m[k] >= 0).map((k) => {
    const c = m[k];
    const vals = data.rows.map((r) => r[c]).filter(isFinite);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    return { points: data.rows.map((r, i) => ({ x: i, y: (r[c] - lo) / (hi - lo || 1) })), color: colors[k], label: `${k.replace('Col', '')}: ${data.headers[c]}`, dots: k === 'pitchCol', width: k === 'pitchCol' ? 2.5 : 1.5 };
  });
  const notes = useMemo(() => dataToNotes(data, m), [data, m]);
  const preview = () => {
    pv.current?.stop();
    if (m.pitchCol < 0) { st().toast('Choose a column for pitch', 'error'); return; }
    pv.current = engine.previewBuffer(renderData(data, m, project.bpm, engine.sampleRate), engine.sampleRate);
  };
  const playhead = () => {
    const p = pv.current;
    if (!p || !engine.ready) return null;
    const el = engine.ctx.currentTime - p.startTime;
    const row = el / ((60 / project.bpm) * m.stepBeats);
    return row >= 0 && row <= data.rows.length ? row : null;
  };
  const addAudio = () => {
    const ch = renderData(data, m, project.bpm, engine.sampleRate);
    const id = uid('aud');
    putAudio({ id, name: 'Data sonification', sampleRate: engine.sampleRate, channels: ch });
    const tid = ensureTrack(target, false, 'Data Audio');
    const t = useStore.getState().project.tracks.find((x) => x.id === tid);
    const start = placeAt(t, project.timeSig[0]);
    st().addAudioClip(tid, start, id, (ch[0].length / engine.sampleRate) * (project.bpm / 60), 'Data sonification');
    st().toast(`Audio clip added to “${t?.name}”`, 'success');
  };
  const addMidi = () => {
    const tid = ensureTrack(target, true, 'Data Melody');
    const t = useStore.getState().project.tracks.find((x) => x.id === tid);
    const bar = project.timeSig[0];
    const start = placeAt(t, bar);
    st().addClip(tid, start, Math.max(bar, Math.ceil((notes.length * m.stepBeats) / bar) * bar), notes.map(({ id: _i, ...n }) => n), `data: ${data.headers[m.pitchCol]}`);
    st().toast(`MIDI clip (${notes.length} notes) added to “${t?.name}”`, 'success');
  };
  const colSel = (k: 'pitchCol' | 'ampCol' | 'timbreCol' | 'panCol', label: string, tip: string) => (
    <label key={k} className="row" style={{ gap: 6 }} data-tip={tip}>
      <span style={{ width: 12, height: 12, borderRadius: 3, background: colors[k] }} />
      <span style={{ width: 74 }}>{label}</span>
      <select value={m[k]} onChange={(e) => setMap({ [k]: Number(e.target.value) } as Partial<DataMapOpts>)} style={{ flex: 1 }}>
        <option value={-1}>— none —</option>
        {numericCols.map(({ h, i }) => <option key={i} value={i}>{h}</option>)}
      </select>
    </label>
  );
  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 10, flexWrap: 'nowrap' }}>
      <div className="col grow" style={{ gap: 10 }}>
        <div className="panel"><div className="panel-h">Data (CSV) <span className="spacer" />
          <button className="small" onClick={() => fileIn.current?.click()}>Import CSV file…</button>
          <button className="small" onClick={() => setCsv(SAMPLE_CSV)}>Sample: climate</button>
          <button className="small" onClick={() => setCsv('n,fibonacci,primes,squares\n' + Array.from({ length: 16 }, (_, i) => { const f = (k: number): number => (k < 2 ? k : f(k - 1) + f(k - 2)); const pr = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53]; return `${i},${f(i + 1)},${pr[i]},${i * i}`; }).join('\n'))}>Sample: sequences</button>
          <input ref={fileIn} type="file" accept=".csv,.tsv,.txt" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); e.target.value = ''; }} />
        </div>
          <div className="panel-b">
            <textarea value={csv} onChange={(e) => setCsv(e.target.value)} onKeyDown={(e) => e.stopPropagation()} spellCheck={false} style={{ width: '100%', height: 110, fontFamily: 'var(--mono)', fontSize: 12, resize: 'vertical' }} />
            <div className="hint">{data.rows.length} rows · {numericCols.length} numeric columns ({numericCols.map((c) => c.h).join(', ')})</div>
          </div>
        </div>
        <Plot series={series} view={view} onView={setView} height={300} xLabel="row → time" yLabel="normalized value" playhead={playhead}
          onInspect={(x) => { const r = data.rows[Math.round(x)]; return r ? `row ${Math.round(x) + 1}: ${data.headers.map((h, i) => `${h}=${isFinite(r[i]) ? +r[i].toFixed(3) : '–'}`).join('  ')}` : null; }} />
      </div>
      <div className="col" style={{ width: 330, flexShrink: 0, gap: 10 }}>
        <Section title="Hear & use it">
          <div className="col" style={{ gap: 8 }}>
            <div className="row"><button className="primary" onClick={preview}>▶ Preview</button><button onClick={() => pv.current?.stop()}>■</button><span className="hint">{notes.length} notes</span></div>
            <button className="primary" onClick={addMidi} data-tip="Editable notes; the timbre column controls filter brightness per note">＋ MIDI clip on {targetName(target && target.instrument.type !== 'drums' ? target : undefined)}</button>
            <button onClick={addAudio} data-tip="Rendered audio including panning from the data">＋ Audio clip (with panning)</button>
          </div>
        </Section>
        <Section title="Columns → sound">
          <div className="col" style={{ gap: 6 }}>
            {colSel('pitchCol', 'Pitch', 'Higher values play higher notes')}
            {colSel('ampCol', 'Loudness', 'Higher values play louder')}
            {colSel('timbreCol', 'Brightness', 'Higher values sound brighter (filter)')}
            {colSel('panCol', 'Pan', 'Low = left, high = right (audio render only)')}
          </div>
        </Section>
        <Section title="Musical range">
          <div className="col" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 4 }}>
              <Knob label={`Low ${noteName(m.lowNote)}`} value={m.lowNote} min={24} max={96} step={1} def={52} onChange={(v) => setMap({ lowNote: Math.min(v, m.highNote - 1) })} />
              <Knob label={`High ${noteName(m.highNote)}`} value={m.highNote} min={25} max={108} step={1} def={84} onChange={(v) => setMap({ highNote: Math.max(v, m.lowNote + 1) })} />
            </div>
            <div className="row">
              <select value={m.root} onChange={(e) => setMap({ root: Number(e.target.value) })}>{NOTE_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}</select>
              <select value={m.scale} onChange={(e) => setMap({ scale: e.target.value })}>{Object.entries(SCALES).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</select>
            </div>
            <label className="field">Row length
              <select value={m.stepBeats} onChange={(e) => setMap({ stepBeats: Number(e.target.value) })}>
                <option value={1}>1/4</option><option value={0.5}>1/8</option><option value={0.25}>1/16</option><option value={2}>1/2</option>
              </select></label>
          </div>
        </Section>
      </div>
    </div>
  );
}

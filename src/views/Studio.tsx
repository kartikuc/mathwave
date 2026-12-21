import { useState } from 'react';
import { useStore } from '../state/store';
import { Arrangement } from './Arrangement';
import { DrumSequencer } from './DrumSequencer';
import { Assistant } from './Assistant';
import { Knob } from '../ui/controls';
import { Scope } from '../ui/Visualizers';
import { PHYS_NAMES } from '../audio/instruments/physical';
import type { Track } from '../state/types';

type Bottom = 'auto' | 'drums' | 'instrument' | 'assist' | 'hidden';

export function Studio() {
  const project = useStore((s) => s.project);
  const selTrackId = useStore((s) => s.selectedTrackId);
  const mutate = useStore((s) => s.mutate);
  const setView = useStore((s) => s.setView);
  const [zoom, setZoom] = useState(26);
  const [bottom, setBottom] = useState<Bottom>('auto');
  const [welcome, setWelcome] = useState(() => !localStorage.getItem('mw-welcome-dismissed'));
  const track = project.tracks.find((t) => t.id === selTrackId) ?? null;
  const panel: Bottom = bottom === 'auto' ? (track?.instrument.type === 'drums' ? 'drums' : track ? 'instrument' : 'assist') : bottom;

  return (
    <div className="view">
      <div className="row" style={{ padding: '6px 10px', borderBottom: '1px solid var(--line)', background: 'var(--bg1)', gap: 10, flexWrap: 'nowrap' }}>
        <button className="primary" style={{ background: 'linear-gradient(90deg,#6d4bd1,#2b8a9c)', borderColor: '#9a7cf0' }} data-tip="Open the Math Synth: type an equation and hear it" onClick={() => setView('math')}>∿ Make a sound from an equation</button>
        <label className="field" data-tip="Snap grid for clips and notes">Snap
          <select value={project.quantize} onChange={(e) => mutate((d) => { d.quantize = Number(e.target.value); })}>
            <option value={4}>1 bar</option><option value={1}>1/4</option><option value={0.5}>1/8</option><option value={0.25}>1/16</option><option value={0.125}>1/32</option><option value={0}>Off</option>
          </select>
        </label>
        <label className="field" data-tip="Horizontal zoom">Zoom <input type="range" min={8} max={80} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} style={{ width: 90 }} /></label>
        <label className="field" data-tip="Song length in bars (timeline extends automatically)">Bars
          <select value={project.lengthBars} onChange={(e) => mutate((d) => { d.lengthBars = Number(e.target.value); })}>{[8, 16, 32, 64, 128].map((n) => <option key={n}>{n}</option>)}</select>
        </label>
        <span className="hint" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Double-click an empty lane to create a clip · double-click a clip to edit its notes</span>
        <span className="spacer" />
        <div style={{ width: 220 }}><Scope height={34} mode="both" /></div>
      </div>
      {welcome && (
        <div className="welcome-card" style={{ margin: 8, padding: '10px 14px', borderRadius: 8, display: 'flex', gap: 14, alignItems: 'center' }}>
          <div style={{ fontSize: 26 }}>∿</div>
          <div style={{ flex: 1, lineHeight: 1.5 }}>
            <b>Welcome to MathWave!</b> Press <kbd>Space</kbd> to play the demo song. Its lead melody was generated from <span className="mono">y = sin(x) + 0.5·sin(3x)</span>.
            Play notes on the selected track with your computer keyboard (<kbd>A</kbd>–<kbd>K</kbd>, <kbd>Z</kbd>/<kbd>X</kbd> = octave).
            Open <b>Math Synth</b> to turn your own equations into sounds and melodies.
          </div>
          <button onClick={() => setView('math')} className="primary">Open Math Synth</button>
          <button onClick={() => useStore.getState().setHelp(true)}>Quick guide</button>
          <button className="icon" onClick={() => { localStorage.setItem('mw-welcome-dismissed', '1'); setWelcome(false); }}>✕</button>
        </div>
      )}
      <Arrangement pxPerBeat={zoom} />
      <div style={{ borderTop: '1px solid var(--line)', background: 'var(--bg1)', flexShrink: 0, display: 'flex', flexDirection: 'column', height: panel === 'hidden' ? 34 : 300 }}>
        <div className="row" style={{ padding: '4px 10px', gap: 6, borderBottom: panel === 'hidden' ? 'none' : '1px solid var(--line)' }}>
          {track && <span style={{ width: 10, height: 10, borderRadius: 3, background: track.color }} />}
          <b style={{ marginRight: 8 }}>{track ? track.name : 'No track selected'}</b>
          <div className="seg">
            <button className={panel === 'drums' ? 'on' : ''} disabled={track?.instrument.type !== 'drums'} onClick={() => setBottom('drums')} data-tip="Step sequencer for drum tracks">Drum Sequencer</button>
            <button className={panel === 'instrument' ? 'on' : ''} disabled={!track} onClick={() => setBottom('instrument')}>Instrument</button>
            <button className={panel === 'assist' ? 'on' : ''} onClick={() => setBottom('assist')} data-tip="Optional helpers: chords, basslines, drum ideas">✦ Assistant</button>
          </div>
          <span className="spacer" />
          <button className="small" onClick={() => setBottom(panel === 'hidden' ? 'auto' : 'hidden')}>{panel === 'hidden' ? '▴ Show panel' : '▾ Hide'}</button>
        </div>
        {panel !== 'hidden' && (
          <div className="grow scroll" style={{ padding: 10 }}>
            {panel === 'drums' && track?.instrument.type === 'drums' && <DrumSequencer track={track} />}
            {panel === 'instrument' && track && <InstrumentQuick track={track} />}
            {panel === 'assist' && <Assistant />}
          </div>
        )}
      </div>
    </div>
  );
}

function InstrumentQuick({ track }: { track: Track }) {
  const st = useStore.getState;
  const setView = useStore((s) => s.setView);
  const inst = track.instrument;
  if (inst.type === 'drums') return <DrumSequencer track={track} />;
  if (inst.type === 'physical') {
    const p = inst.params;
    const set = (k: keyof typeof p) => (v: number) => st().updateTrack(track.id, (t) => { if (t.instrument.type === 'physical') t.instrument.params[k] = v; }, 'phys-' + k);
    return (
      <div className="row" style={{ alignItems: 'flex-start', gap: 20 }}>
        <div className="col" style={{ gap: 6 }}>
          <b>{inst.name}</b>
          <span className="hint">Physical model: {PHYS_NAMES[inst.model]}. Notes are synthesized by simulating a vibrating string / bar.</span>
          <div className="row" style={{ gap: 6 }}>
            <Knob label="Brightness" value={p.brightness} min={0} max={1} def={0.5} onChange={set('brightness')} tip="Pluck/hammer hardness" />
            <Knob label="Sustain" value={p.decay} min={0.2} max={3} def={1} log onChange={set('decay')} tip="How long notes ring" />
            <Knob label="Body" value={p.body} min={0} max={1} def={0} onChange={set('body')} tip="Wooden body resonance" />
            <Knob label="Drive" value={p.drive} min={0} max={1} def={0} onChange={set('drive')} tip="Amp distortion" />
            <Knob label="Gain" value={p.gain} min={0} max={1.5} def={0.9} onChange={set('gain')} />
          </div>
          <span className="hint">Play it with your keyboard (A–K). Changing brightness/sustain re-renders the string model.</span>
        </div>
      </div>
    );
  }
  const patch = inst.patch;
  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 20 }}>
      <div className="col" style={{ gap: 8 }}>
        <b>{patch.name}</b>
        <div className="row" style={{ gap: 6 }}>
          <Knob label="Cutoff" value={patch.filter.cutoff} min={30} max={18000} log unit="Hz" def={4000} onChange={(v) => st().updateTrack(track.id, (t) => { if (t.instrument.type === 'synth') t.instrument.patch.filter.cutoff = v; }, 'q-cut')} tip="Filter brightness" />
          <Knob label="Resonance" value={patch.filter.resonance} min={0.1} max={20} log def={1} onChange={(v) => st().updateTrack(track.id, (t) => { if (t.instrument.type === 'synth') t.instrument.patch.filter.resonance = v; }, 'q-res')} />
          <Knob label="Attack" value={patch.ampEnv.a} min={0.001} max={4} log unit="s" def={0.005} onChange={(v) => st().updateTrack(track.id, (t) => { if (t.instrument.type === 'synth') t.instrument.patch.ampEnv.a = v; }, 'q-a')} />
          <Knob label="Release" value={patch.ampEnv.r} min={0.01} max={6} log unit="s" def={0.3} onChange={(v) => st().updateTrack(track.id, (t) => { if (t.instrument.type === 'synth') t.instrument.patch.ampEnv.r = v; }, 'q-r')} />
          <Knob label="Gain" value={patch.gain} min={0} max={1.5} def={0.8} onChange={(v) => st().updateTrack(track.id, (t) => { if (t.instrument.type === 'synth') t.instrument.patch.gain = v; }, 'q-g')} />
        </div>
        <div className="row">
          <button onClick={() => setView('synth')}>◉ Full editor in Synth Lab</button>
          {patch.oscs.some((o) => o.wave === 'math' || o.wave === 'spectral') && <button onClick={() => setView('math')}>∿ Edit equation in Math Synth</button>}
        </div>
      </div>
    </div>
  );
}

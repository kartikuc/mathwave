import { useEffect } from 'react';
import { useStore, restoreAutosave } from './state/store';
import { engine } from './audio/engine';
import { TopBar, liveTrackId } from './ui/TopBar';
import { TooltipLayer } from './ui/controls';
import { Studio } from './views/Studio';
import { MathSynth } from './views/MathSynth';
import { SynthLab } from './views/SynthLab';
import { PianoRoll } from './views/PianoRoll';
import { Mixer } from './views/Mixer';
import { HelpModal } from './views/Help';

export function App() {
  const view = useStore((s) => s.view);
  const toasts = useStore((s) => s.toasts);
  const help = useStore((s) => s.helpOpen);

  useEffect(() => {
    restoreAutosave().then((restored) => { if (restored) useStore.getState().toast('Restored your last session (Project → New demo project for the demo song)'); });
    // Browsers require a user gesture before audio can start.
    const unlock = () => { engine.resume(); };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
  }, []);

  return (
    <div className="app">
      <TopBar />
      <div className="main">
        {view === 'studio' && <Studio />}
        {view === 'math' && <MathSynth />}
        {view === 'synth' && <SynthLab />}
        {view === 'piano' && <PianoRoll />}
        {view === 'mixer' && <Mixer />}
      </div>
      <StatusBar />
      <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
      <TooltipLayer />
      {help && <HelpModal />}
    </div>
  );
}

function StatusBar() {
  const octave = useStore((s) => s.octave);
  const project = useStore((s) => s.project);
  useStore((s) => s.selectedTrackId);
  useStore((s) => s.view);
  const id = liveTrackId();
  const t = project.tracks.find((x) => x.id === id);
  return (
    <div className="statusbar">
      <span>Keyboard plays: <b style={{ color: t?.color }}>{t ? t.name : '—'}</b></span>
      <span><kbd>A</kbd>…<kbd>K</kbd> notes · <kbd>W</kbd><kbd>E</kbd><kbd>T</kbd><kbd>Y</kbd><kbd>U</kbd> sharps · <kbd>Z</kbd>/<kbd>X</kbd> octave (C{octave})</span>
      <span><kbd>Space</kbd> play/pause · <kbd>R</kbd> record · <kbd>Ctrl+Z</kbd> undo</span>
      <span className="spacer" />
      <span>{project.tracks.length} tracks · {project.bpm} BPM · {project.timeSig.join('/')}</span>
      <span>{engine.ready ? `${(engine.sampleRate / 1000).toFixed(1)} kHz` : 'audio idle — click anywhere'}</span>
    </div>
  );
}

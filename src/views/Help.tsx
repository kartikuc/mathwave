import { useStore } from '../state/store';
import { Modal } from '../ui/controls';

export function HelpModal() {
  const close = () => useStore.getState().setHelp(false);
  return (
    <Modal title="MathWave quick-start" onClose={close} width={720}>
      <ol style={{ paddingLeft: 18, margin: 0 }}>
        <li><b>Play the demo:</b> press <kbd>Space</kbd>. The loop region (cyan bar on the ruler) repeats.</li>
        <li><b>Make a sound from math:</b> open <b>Math Synth</b> (F2), type an equation like <span className="mono">sin(x) + 0.5sin(3x)</span>, and play keys <kbd>A</kbd>–<kbd>K</kbd>. Letters other than x/t become sliders.</li>
        <li><b>Turn a graph into a melody:</b> in Math Synth choose <i>B · Graph → Melody</i>, then “Create clip on track”.</li>
        <li><b>Put it on a track:</b> Math Synth edits the instrument of the selected track — or click “New math track”.</li>
        <li><b>Add drums, bass, keys:</b> Studio → “＋ Add track…”. Select a drum track to open the step sequencer below.</li>
        <li><b>Edit notes:</b> double-click a clip → Piano Roll (F4). Click to add notes, drag to move, drag the right edge to resize.</li>
        <li><b>Mix:</b> Mixer (F5) has faders, meters and effect chains (EQ, compressor, reverb, delay…).</li>
        <li><b>Export:</b> ⤓ Export renders a WAV (16/24/32-bit, 44.1/48 kHz). Project → Export MIDI for .mid.</li>
      </ol>
      <h4>Keyboard</h4>
      <div className="mono" style={{ fontSize: 12, lineHeight: 1.8 }}>
        A W S E D F T G Y H U J K O L P ; → piano keys (C to E)<br />
        Z / X octave down/up · Shift+key = loud · Space play/pause · Enter stop · R record · L loop · M metronome<br />
        Ctrl+Z / Ctrl+Shift+Z undo/redo · Ctrl+S save · Ctrl+E export · F1–F5 switch workspace<br />
        Piano roll: Del delete · Ctrl+A select all · Ctrl+C/V copy/paste · Ctrl+D duplicate · ↑/↓ transpose (Shift: octave) · Q quantize
      </div>
      <h4>Equation syntax</h4>
      <div style={{ fontSize: 12 }}>
        Operators <span className="mono">+ - * / ^ %</span>, implicit multiplication (<span className="mono">2x</span>, <span className="mono">0.5sin(3x)</span>), <span className="mono">|x|</span>, <span className="mono">n!</span>, comparisons return 1/0.
        Functions: sin cos tan asin acos atan atan2 sinh cosh tanh exp log ln log2 log10 sqrt cbrt abs sign floor ceil round frac min max pow mod clamp lerp step smoothstep
        square saw tri pulse sinc gauss noise rand hash logistic gamma fact if. Constants: pi π tau e phi.
        Expressions are parsed by a safe built-in parser — nothing is ever executed as JavaScript.
      </div>
    </Modal>
  );
}

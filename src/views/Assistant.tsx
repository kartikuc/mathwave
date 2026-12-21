import { useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import { PROGRESSIONS, NOTE_NAMES, SCALES, diatonicChord, noteName } from '../util/music';
import { BASS_STYLES, BassStyle, ChordStyle, DRUM_PATTERNS, bassline, chordRootsFromNotes, drumPatternNotes, progressionNotes } from '../util/assist';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

/** Optional helpers that generate clips. Nothing here is forced on the user. */
export function Assistant() {
  const project = useStore((s) => s.project);
  const sel = useStore((s) => s.selectedTrackId);
  const st = useStore.getState;
  const { root, scale } = project.key;
  const bar = project.timeSig[0];
  const melodic = project.tracks.filter((t) => t.instrument.type !== 'drums');
  const drums = project.tracks.filter((t) => t.instrument.type === 'drums');
  const [prog, setProg] = useState(0);
  const [style, setStyle] = useState<ChordStyle>('block');
  const [sev, setSev] = useState(false);
  const [chordTrack, setChordTrack] = useState('');
  const [bassTrack, setBassTrack] = useState('');
  const [bassSrc, setBassSrc] = useState('');
  const [bassStyle, setBassStyle] = useState<BassStyle>('pulse');
  const [drumTrack, setDrumTrack] = useState('');
  const [groove, setGroove] = useState(0);
  const [bars, setBars] = useState(4);

  const pick = (id: string, list: typeof melodic) => list.find((t) => t.id === id)?.id ?? (list.find((t) => t.id === sel)?.id) ?? list[0]?.id;
  const startAt = () => Math.floor(engine.position() / bar) * bar;
  const scaleName = SCALES[scale]?.name ?? scale;
  const chordsInKey = scale === 'chromatic' ? [] : Array.from({ length: Math.min(7, SCALES[scale].steps.length) }, (_, d) => diatonicChord(d, root, scale, 4, 3));

  const allMidiClips = project.tracks.flatMap((t) => t.clips.filter((c) => c.kind === 'midi' && t.instrument.type !== 'drums').map((c) => ({ t, c })));

  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
      <div className="panel" style={{ flex: '1 1 260px' }}>
        <div className="panel-h">Chords in {NOTE_NAMES[root]} {scaleName}</div>
        <div className="panel-b col" style={{ gap: 8 }}>
          {chordsInKey.length ? (
            <div className="row" style={{ gap: 4 }}>
              {chordsInKey.map((ch, d) => {
                const third = ch[1] - ch[0], fifth = ch[2] - ch[0];
                const q = third === 4 ? '' : fifth === 6 ? '°' : 'm';
                const label = (third === 4 ? ROMAN[d] : ROMAN[d].toLowerCase()) + (fifth === 6 ? '°' : '');
                return (
                  <button key={d} className="small" data-tip={`Click to hear ${noteName(ch[0]).replace(/\d/, '')}${q} (${ch.map(noteName).join(' ')}) on the selected track`}
                    onPointerDown={() => { const id = sel ?? melodic[0]?.id; if (id) ch.forEach((m) => engine.noteOn(id, m, 0.7)); }}
                    onPointerUp={() => { const id = sel ?? melodic[0]?.id; if (id) ch.forEach((m) => engine.noteOff(id, m)); }}
                    onPointerLeave={() => { const id = sel ?? melodic[0]?.id; if (id) ch.forEach((m) => engine.noteOff(id, m)); }}>
                    <b>{label}</b>&nbsp;<span className="muted">{noteName(ch[0]).replace(/\d/, '')}{q}</span>
                  </button>
                );
              })}
            </div>
          ) : <div className="hint">Chromatic mode: no scale constraints. Choose a scale in the top bar to get chord suggestions.</div>}
          <div className="row">
            <select value={prog} onChange={(e) => setProg(Number(e.target.value))} style={{ flex: 1 }}>
              {PROGRESSIONS.map((p, i) => <option key={p.name} value={i}>{p.name} · {p.mood}</option>)}
            </select>
          </div>
          <div className="row">
            <select value={style} onChange={(e) => setStyle(e.target.value as ChordStyle)} data-tip="How the chords are played">
              <option value="block">Held chords</option><option value="stabs">Off-beat stabs</option><option value="arp-up">Arpeggio</option><option value="broken">Broken (piano)</option>
            </select>
            <label className="field"><input type="checkbox" checked={sev} onChange={(e) => setSev(e.target.checked)} />7ths</label>
            <select value={pick(chordTrack, melodic) ?? ''} onChange={(e) => setChordTrack(e.target.value)} style={{ maxWidth: 120 }} data-tip="Target track">
              {melodic.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <button className="primary" disabled={!melodic.length} data-tip="Creates a new 4-bar clip at the playhead (one chord per bar)" onClick={() => {
            const tid = pick(chordTrack, melodic)!;
            const p = PROGRESSIONS[prog];
            const sc = scale === 'chromatic' ? 'major' : scale;
            const notes = progressionNotes(p.degrees, root, sc, { beatsPerChord: bar, octave: 4, style, sevenths: sev });
            const id = st().addClip(tid, startAt(), p.degrees.length * bar, notes, p.name.split(' (')[0]);
            st().selectClip(tid, id);
            st().toast(`Chord clip added to ${project.tracks.find((t) => t.id === tid)?.name}`, 'success');
          }}>Generate chord progression</button>
        </div>
      </div>

      <div className="panel" style={{ flex: '1 1 240px' }}>
        <div className="panel-h">Bassline from chords</div>
        <div className="panel-b col" style={{ gap: 8 }}>
          <select value={bassSrc} onChange={(e) => setBassSrc(e.target.value)} data-tip="Clip whose chords the bass follows">
            <option value="">Follow clip: (choose)</option>
            {allMidiClips.map(({ t, c }) => <option key={c.id} value={c.id}>{t.name} · {c.name} (bar {Math.floor(c.start / bar) + 1})</option>)}
          </select>
          <div className="row">
            <select value={bassStyle} onChange={(e) => setBassStyle(e.target.value as BassStyle)}>{BASS_STYLES.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
            <select value={pick(bassTrack, melodic) ?? ''} onChange={(e) => setBassTrack(e.target.value)} style={{ maxWidth: 120 }} data-tip="Target track">
              {melodic.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <button className="primary" disabled={!bassSrc} onClick={() => {
            const src = allMidiClips.find((x) => x.c.id === bassSrc);
            if (!src) return;
            const tid = pick(bassTrack, melodic)!;
            const roots = chordRootsFromNotes(src.c.notes, bar, src.c.length);
            const notes = bassline(roots, bar, bassStyle, root, scale === 'chromatic' ? 'major' : scale, 2);
            st().addClip(tid, src.c.start, src.c.length, notes, 'Bassline');
            st().toast('Bassline generated under the chord clip', 'success');
          }}>Generate bassline</button>
          <div className="hint">Pick a chord clip; the bass plays its lowest notes with the chosen rhythm.</div>
        </div>
      </div>

      <div className="panel" style={{ flex: '1 1 240px' }}>
        <div className="panel-h">Drum pattern ideas</div>
        <div className="panel-b col" style={{ gap: 8 }}>
          <select value={groove} onChange={(e) => setGroove(Number(e.target.value))}>
            {DRUM_PATTERNS.map((p, i) => <option key={p.name} value={i}>{p.name} — {p.tip}</option>)}
          </select>
          <div className="row">
            <label className="field">Bars <select value={bars} onChange={(e) => setBars(Number(e.target.value))}>{[1, 2, 4, 8].map((n) => <option key={n}>{n}</option>)}</select></label>
            <select value={pick(drumTrack, drums) ?? ''} onChange={(e) => setDrumTrack(e.target.value)} style={{ maxWidth: 130 }}>
              {drums.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <button className="primary" onClick={() => {
            let tid = pick(drumTrack, drums);
            if (!tid) tid = st().addTrack('kit-classic', 'Drums');
            const p = DRUM_PATTERNS[groove];
            st().addClip(tid, startAt(), bars * 4, drumPatternNotes(p.rows, bars), p.name);
            st().toast(`“${p.name}” added at the playhead`, 'success');
          }}>Add drum pattern</button>
        </div>
      </div>
    </div>
  );
}

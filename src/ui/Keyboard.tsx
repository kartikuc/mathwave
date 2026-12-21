import { useEffect, useState } from 'react';
import { isBlackKey, noteName, inScale } from '../util/music';
import { liveNoteOff, liveNoteOn, liveNotes, onLiveNotes } from './TopBar';
import { useStore } from '../state/store';

/** Clickable on-screen piano that plays the live (selected) track. */
export function Keyboard({ low = 48, octaves = 3, height = 70 }: { low?: number; octaves?: number; height?: number }) {
  const [, force] = useState(0);
  const key = useStore((s) => s.project.key);
  useEffect(() => onLiveNotes(() => force((n) => n + 1)), []);
  const [down, setDown] = useState(false);
  const notes: number[] = [];
  for (let m = low; m < low + octaves * 12 + 1; m++) notes.push(m);
  const whites = notes.filter((m) => !isBlackKey(m));
  const ww = 100 / whites.length;
  const handlers = (m: number) => ({
    onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); setDown(true); liveNoteOn(m, 0.85); },
    onPointerUp: () => { setDown(false); liveNoteOff(m); },
    onPointerEnter: () => { if (down) liveNoteOn(m, 0.85); },
    onPointerLeave: () => { if (liveNotes.has(m)) liveNoteOff(m); },
  });
  return (
    <div style={{ position: 'relative', height, width: '100%', userSelect: 'none', touchAction: 'none' }} onPointerLeave={() => setDown(false)}>
      {whites.map((m, i) => (
        <div key={m} {...handlers(m)} data-tip={noteName(m)}
          style={{ position: 'absolute', left: `${i * ww}%`, width: `${ww}%`, top: 0, bottom: 0, border: '1px solid #222836', borderRadius: '0 0 4px 4px',
            background: liveNotes.has(m) ? 'var(--accent)' : inScale(m, key.root, key.scale) && key.scale !== 'chromatic' ? '#e7ecf7' : '#c2c8d6', cursor: 'pointer' }}>
          {m % 12 === 0 && <span style={{ position: 'absolute', bottom: 3, left: 3, fontSize: 9, color: '#445' }}>{noteName(m)}</span>}
        </div>
      ))}
      {notes.filter(isBlackKey).map((m) => {
        const wi = whites.filter((w) => w < m).length;
        return (
          <div key={m} {...handlers(m)}
            style={{ position: 'absolute', left: `calc(${wi * ww}% - ${ww * 0.3}%)`, width: `${ww * 0.6}%`, top: 0, height: '62%', zIndex: 2, borderRadius: '0 0 3px 3px',
              background: liveNotes.has(m) ? 'var(--accent)' : '#151922', border: '1px solid #000', cursor: 'pointer' }} />
        );
      })}
    </div>
  );
}

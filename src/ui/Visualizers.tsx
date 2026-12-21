import { useRef } from 'react';
import { engine } from '../audio/engine';
import { useAnimationFrame, useElementSize, useHiDPICanvas } from './controls';

/** Real-time oscilloscope + spectrum of the master output. */
export function Scope({ height = 90, mode = 'wave' as 'wave' | 'spectrum' | 'both', color = '#5ce1e6' }) {
  const [box, size] = useElementSize<HTMLDivElement>();
  const { ref, ctx2d } = useHiDPICanvas(size.w, height);
  const td = useRef<Float32Array | null>(null);
  const fd = useRef<Uint8Array | null>(null);
  useAnimationFrame(() => {
    const g = ctx2d();
    if (!g || !size.w) return;
    const w = size.w, h = height;
    g.fillStyle = '#080a0f';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,0.05)';
    g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
    const an = engine.ready ? engine.analyser : null;
    if (!an) {
      g.fillStyle = '#4a5370'; g.font = '11px sans-serif'; g.fillText('Audio starts on first click / key press', 10, h / 2 - 6);
      return;
    }
    if (mode === 'spectrum' || mode === 'both') {
      if (!fd.current || fd.current.length !== an.frequencyBinCount) fd.current = new Uint8Array(an.frequencyBinCount);
      an.getByteFrequencyData(fd.current as Uint8Array<ArrayBuffer>);
      const sr = engine.sampleRate;
      const bins = fd.current.length;
      const grad = g.createLinearGradient(0, h, 0, 0);
      grad.addColorStop(0, 'rgba(179,136,255,0.15)'); grad.addColorStop(1, 'rgba(179,136,255,0.75)');
      g.fillStyle = grad;
      g.beginPath(); g.moveTo(0, h);
      for (let x = 0; x < w; x++) {
        const f = 20 * Math.pow(1000, x / w); // 20Hz..20kHz log
        const i = Math.min(bins - 1, Math.floor((f / (sr / 2)) * bins));
        const v = fd.current[i] / 255;
        g.lineTo(x, h - v * h * 0.95);
      }
      g.lineTo(w, h); g.closePath(); g.fill();
    }
    if (mode === 'wave' || mode === 'both') {
      if (!td.current || td.current.length !== an.fftSize) td.current = new Float32Array(an.fftSize);
      an.getFloatTimeDomainData(td.current as Float32Array<ArrayBuffer>);
      const d = td.current;
      // trigger on rising zero crossing for a stable display
      let start = 0;
      for (let i = 1; i < d.length / 2; i++) if (d[i - 1] < 0 && d[i] >= 0) { start = i; break; }
      const span = Math.min(d.length - start, 1024);
      g.strokeStyle = color; g.lineWidth = 1.5;
      g.beginPath();
      for (let x = 0; x < w; x++) {
        const v = d[start + Math.floor((x / w) * span)];
        const y = h / 2 - v * h * 0.45;
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    }
  });
  return <div ref={box} style={{ width: '100%', height, borderRadius: 6, overflow: 'hidden', border: '1px solid var(--line)' }}><canvas ref={ref} /></div>;
}

/**
 * Interactive function plot: wheel = zoom (shift: y only, alt: x only),
 * drag = pan, click = inspect point, double-click = reset view.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useAnimationFrame, useElementSize, useHiDPICanvas } from './controls';

export interface Series {
  fn?: (x: number) => number;
  points?: { x: number; y: number }[];
  color: string;
  width?: number;
  label?: string;
  dots?: boolean;
  fill?: boolean;
  steps?: boolean;
}

export interface View { x0: number; x1: number; y0: number; y1: number }

export interface PlotProps {
  series: Series[];
  view: View;
  onView: (v: View) => void;
  defaultView?: View;
  playhead?: () => number | null; // x position
  height?: number | string;
  xLabel?: string;
  yLabel?: string;
  onInspect?: (x: number) => string | null;
  markers?: { x: number; y: number; color: string; r?: number }[];
  overlay?: (g: CanvasRenderingContext2D, toPx: (x: number, y: number) => [number, number]) => void;
  equalAspect?: boolean;
  /** Animated marker evaluated every frame (e.g. current point on a trajectory). */
  dot?: () => { x: number; y: number; color?: string } | null;
}

function niceStep(range: number, target = 8) {
  const raw = range / target;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

export function Plot({ series, view, onView, defaultView, playhead, height = 320, xLabel = 'x', yLabel = 'y', onInspect, markers, overlay, dot }: PlotProps) {
  const [box, size] = useElementSize<HTMLDivElement>();
  const { ref, ctx2d } = useHiDPICanvas(size.w, size.h);
  const [inspect, setInspect] = useState<{ x: number; text: string } | null>(null);
  const drag = useRef<{ px: number; py: number; v: View; moved: boolean } | null>(null);
  const dirty = useRef(true);
  const cache = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => { dirty.current = true; }, [series, view, size.w, size.h, markers, inspect, overlay]);

  const W = size.w, H = size.h;
  const toPx = (x: number, y: number): [number, number] => [((x - view.x0) / (view.x1 - view.x0)) * W, H - ((y - view.y0) / (view.y1 - view.y0)) * H];
  const fromPx = (px: number, py: number) => ({ x: view.x0 + (px / W) * (view.x1 - view.x0), y: view.y0 + ((H - py) / H) * (view.y1 - view.y0) });

  const drawStatic = () => {
    if (!W || !H) return;
    if (!cache.current) cache.current = document.createElement('canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const c = cache.current;
    c.width = W * dpr; c.height = H * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#090b10';
    g.fillRect(0, 0, W, H);
    // grid
    const sx = niceStep(view.x1 - view.x0, W / 70), sy = niceStep(view.y1 - view.y0, H / 45);
    g.lineWidth = 1;
    g.font = '10px ui-monospace, monospace';
    g.fillStyle = '#5a6380';
    for (let x = Math.ceil(view.x0 / sx) * sx; x <= view.x1; x += sx) {
      const [px] = toPx(x, 0);
      g.strokeStyle = Math.abs(x) < sx / 1e3 ? '#3b4462' : '#171b27';
      g.beginPath(); g.moveTo(px + 0.5, 0); g.lineTo(px + 0.5, H); g.stroke();
      g.fillText(+x.toPrecision(4) + '', px + 3, H - 4);
    }
    for (let y = Math.ceil(view.y0 / sy) * sy; y <= view.y1; y += sy) {
      const [, py] = toPx(0, y);
      g.strokeStyle = Math.abs(y) < sy / 1e3 ? '#3b4462' : '#171b27';
      g.beginPath(); g.moveTo(0, py + 0.5); g.lineTo(W, py + 0.5); g.stroke();
      g.fillText(+y.toPrecision(4) + '', 4, py - 3);
    }
    g.fillStyle = '#7d86a5';
    g.fillText(xLabel + ' →', W - 50, H - 16);
    g.fillText('↑ ' + yLabel, 6, 12);
    // series
    for (const s of series) {
      g.strokeStyle = s.color;
      g.lineWidth = s.width ?? 2;
      g.beginPath();
      let pen = false;
      if (s.fn) {
        const n = Math.min(4000, W * 2);
        let prevY = NaN;
        for (let i = 0; i <= n; i++) {
          const x = view.x0 + ((view.x1 - view.x0) * i) / n;
          const y = s.fn(x);
          if (!isFinite(y) || (isFinite(prevY) && Math.abs(y - prevY) > (view.y1 - view.y0) * 4)) { pen = false; prevY = y; continue; }
          const [px, py] = toPx(x, y);
          const cy = Math.max(-1e4, Math.min(1e4, py));
          if (!pen) { g.moveTo(px, cy); pen = true; } else g.lineTo(px, cy);
          prevY = y;
        }
      } else if (s.points) {
        let last: [number, number] | null = null;
        for (const p of s.points) {
          if (!isFinite(p.y)) { pen = false; continue; }
          const [px, py] = toPx(p.x, p.y);
          if (!pen) { g.moveTo(px, py); pen = true; }
          else if (s.steps && last) { g.lineTo(px, last[1]); g.lineTo(px, py); }
          else g.lineTo(px, py);
          last = [px, py];
        }
      }
      if (s.fill) {
        g.save(); g.globalAlpha = 0.12; g.fillStyle = s.color;
        const [, zy] = toPx(0, 0);
        g.lineTo(W, zy); g.lineTo(0, zy); g.fill(); g.restore();
      }
      g.stroke();
      if (s.dots && s.points) {
        g.fillStyle = s.color;
        for (const p of s.points) { if (!isFinite(p.y)) continue; const [px, py] = toPx(p.x, p.y); g.beginPath(); g.arc(px, py, 3, 0, Math.PI * 2); g.fill(); }
      }
    }
    if (markers) for (const m of markers) {
      const [px, py] = toPx(m.x, m.y);
      g.fillStyle = m.color; g.beginPath(); g.arc(px, py, m.r ?? 4, 0, Math.PI * 2); g.fill();
    }
    overlay?.(g, toPx);
    // legend
    let ly = 16;
    for (const s of series) if (s.label) {
      g.fillStyle = s.color; g.fillRect(W - 170, ly - 7, 10, 3);
      g.fillStyle = '#aab3cf'; g.fillText(s.label.slice(0, 26), W - 155, ly - 3);
      ly += 14;
    }
    if (inspect) {
      const s0 = series.find((s) => s.fn);
      const [px] = toPx(inspect.x, 0);
      g.strokeStyle = '#ffb86b'; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(px, 0); g.lineTo(px, H); g.stroke(); g.setLineDash([]);
      if (s0?.fn) {
        const y = s0.fn(inspect.x);
        if (isFinite(y)) { const [, py] = toPx(inspect.x, y); g.fillStyle = '#ffb86b'; g.beginPath(); g.arc(px, py, 5, 0, Math.PI * 2); g.fill(); }
      }
      g.font = '11px ui-monospace, monospace';
      const tw = g.measureText(inspect.text).width;
      const bx = Math.min(W - tw - 14, px + 8);
      g.fillStyle = 'rgba(10,12,17,0.9)'; g.fillRect(bx, 22, tw + 10, 18);
      g.fillStyle = '#ffd8a8'; g.fillText(inspect.text, bx + 5, 35);
    }
  };

  useAnimationFrame(() => {
    const g = ctx2d();
    if (!g || !W) return;
    if (dirty.current) { drawStatic(); dirty.current = false; }
    if (cache.current) g.drawImage(cache.current, 0, 0, W, H);
    const ph = playhead?.();
    if (ph !== null && ph !== undefined && isFinite(ph)) {
      const [px] = toPx(ph, 0);
      g.strokeStyle = '#ffffff'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(px, 0); g.lineTo(px, H); g.stroke();
      const s0 = series.find((s) => s.fn);
      if (s0?.fn) {
        const y = s0.fn(ph);
        if (isFinite(y)) {
          const [, py] = toPx(ph, y);
          g.fillStyle = '#fff'; g.shadowColor = '#5ce1e6'; g.shadowBlur = 12;
          g.beginPath(); g.arc(px, py, 5, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
        }
      }
    }
    const dd = dot?.();
    if (dd && isFinite(dd.x) && isFinite(dd.y)) {
      const [px, py] = toPx(dd.x, dd.y);
      g.fillStyle = dd.color ?? '#fff'; g.shadowColor = dd.color ?? '#5ce1e6'; g.shadowBlur = 14;
      g.beginPath(); g.arc(px, py, 6, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
    }
  });

  const onWheel = (e: React.WheelEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const p = fromPx(e.clientX - r.left, e.clientY - r.top);
    const k = e.deltaY > 0 ? 1.15 : 1 / 1.15;
    const zx = e.shiftKey ? 1 : k, zy = e.altKey ? 1 : k;
    onView({ x0: p.x + (view.x0 - p.x) * zx, x1: p.x + (view.x1 - p.x) * zx, y0: p.y + (view.y0 - p.y) * zy, y1: p.y + (view.y1 - p.y) * zy });
  };
  // prevent page scroll while zooming
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const h = (e: WheelEvent) => e.preventDefault();
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, [box]);

  return (
    <div ref={box} style={{ position: 'relative', width: '100%', height, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--line)', cursor: drag.current ? 'grabbing' : 'crosshair' }}
      onWheel={onWheel}
      onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); drag.current = { px: e.clientX, py: e.clientY, v: view, moved: false }; }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.px, dy = e.clientY - d.py;
        if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
        if (!d.moved) return;
        const ux = ((d.v.x1 - d.v.x0) / W) * dx, uy = ((d.v.y1 - d.v.y0) / H) * dy;
        onView({ x0: d.v.x0 - ux, x1: d.v.x1 - ux, y0: d.v.y0 + uy, y1: d.v.y1 + uy });
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (d && !d.moved && onInspect) {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const p = fromPx(e.clientX - r.left, e.clientY - r.top);
          const text = onInspect(p.x);
          setInspect(text ? { x: p.x, text } : null);
        }
      }}
      onDoubleClick={() => defaultView && onView(defaultView)}
    >
      <canvas ref={ref} />
      <div style={{ position: 'absolute', right: 6, bottom: 4, fontSize: 10, color: '#4f5875', pointerEvents: 'none' }}>wheel: zoom · drag: pan · click: inspect · dbl-click: reset</div>
    </div>
  );
}

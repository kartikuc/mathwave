import React, { useCallback, useEffect, useRef, useState } from 'react';

// ---------------- Tooltip (global, data-tip attribute) ----------------
export function TooltipLayer() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    const over = (e: MouseEvent) => {
      const el = (e.target as HTMLElement).closest?.('[data-tip]') as HTMLElement | null;
      clearTimeout(timer);
      if (!el) { setTip(null); return; }
      const text = el.getAttribute('data-tip') || '';
      if (!text) return;
      timer = window.setTimeout(() => {
        const r = el.getBoundingClientRect();
        setTip({ text, x: Math.min(window.innerWidth - 290, Math.max(4, r.left)), y: r.bottom + 6 > window.innerHeight - 60 ? r.top - 44 : r.bottom + 6 });
      }, 450);
    };
    const down = () => { clearTimeout(timer); setTip(null); };
    document.addEventListener('mouseover', over);
    document.addEventListener('mousedown', down);
    return () => { document.removeEventListener('mouseover', over); document.removeEventListener('mousedown', down); };
  }, []);
  if (!tip) return null;
  return <div className="tipbox" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>;
}

// ---------------- Knob ----------------
export interface KnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  def?: number;
  step?: number;
  log?: boolean;
  unit?: string;
  tip?: string;
  size?: number;
  format?: (v: number) => string;
  disabled?: boolean;
  color?: string;
  bipolar?: boolean;
}

export function fmtNum(v: number, unit = '') {
  if (unit === 'Hz' && Math.abs(v) >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)}k`;
  if (unit === 's' && Math.abs(v) < 1) return `${Math.round(v * 1000)}ms`;
  const a = Math.abs(v);
  const s = a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(2);
  return `${s}${unit && unit !== 's' ? unit : unit === 's' ? 's' : ''}`;
}

export function Knob({ label, value, min, max, onChange, def, step, log, unit, tip, size = 36, format, disabled, color = 'var(--accent)', bipolar }: KnobProps) {
  const toNorm = (v: number) => (log ? Math.log(Math.max(v, 1e-6) / min) / Math.log(max / min) : (v - min) / (max - min));
  const fromNorm = (n: number) => {
    n = Math.max(0, Math.min(1, n));
    let v = log ? min * Math.pow(max / min, n) : min + n * (max - min);
    if (step) v = Math.round(v / step) * step;
    return Math.max(min, Math.min(max, v));
  };
  const drag = useRef<{ y: number; n: number } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if (disabled) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, n: toNorm(value) };
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const sens = e.shiftKey ? 0.0015 : 0.006;
    const n = drag.current.n + (drag.current.y - e.clientY) * sens;
    const v = fromNorm(n);
    if (v !== value) onChange(v);
  };
  const onUp = () => { drag.current = null; };
  const onWheel = (e: React.WheelEvent) => {
    if (disabled) return;
    const n = toNorm(value) + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.005 : 0.025);
    onChange(fromNorm(n));
  };
  const n = Math.max(0, Math.min(1, toNorm(value)));
  const r = size / 2 - 3;
  const a0 = -135, a1 = 135;
  const ang = a0 + n * (a1 - a0);
  const pt = (a: number, rr = r) => [size / 2 + rr * Math.sin((a * Math.PI) / 180), size / 2 - rr * Math.cos((a * Math.PI) / 180)];
  const arc = (from: number, to: number) => {
    const [x0, y0] = pt(from), [x1, y1] = pt(to);
    const large = Math.abs(to - from) > 180 ? 1 : 0;
    return `M ${x0} ${y0} A ${r} ${r} 0 ${large} ${to > from ? 1 : 0} ${x1} ${y1}`;
  };
  const center = bipolar ? 0 : a0;
  const [px, py] = pt(ang, r - 4);
  return (
    <div className={`knob ${disabled ? 'disabled' : ''}`} data-tip={tip ? `${label}: ${tip}` : undefined}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onWheel={onWheel}
      onDoubleClick={() => def !== undefined && onChange(def)}>
      <svg width={size} height={size}>
        <path d={arc(a0, a1)} stroke="var(--bg4)" strokeWidth={3} fill="none" strokeLinecap="round" />
        {Math.abs(ang - center) > 0.5 && <path d={arc(Math.min(center, ang), Math.max(center, ang))} stroke={color} strokeWidth={3} fill="none" strokeLinecap="round" />}
        <circle cx={size / 2} cy={size / 2} r={r - 5} fill="var(--bg2)" stroke="var(--line2)" />
        <line x1={size / 2} y1={size / 2} x2={px} y2={py} stroke="var(--text)" strokeWidth={2} strokeLinecap="round" />
      </svg>
      <div className="kv">{format ? format(value) : fmtNum(value, unit)}</div>
      <div className="kl">{label}</div>
    </div>
  );
}

// ---------------- Labeled slider ----------------
export function Slider({ label, value, min, max, step = 0.01, onChange, tip, width = 120, unit = '' }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; tip?: string; width?: number; unit?: string }) {
  return (
    <label className="field" data-tip={tip}>
      <span style={{ minWidth: 0 }}>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} style={{ width }} onChange={(e) => onChange(parseFloat(e.target.value))} />
      <span className="mono" style={{ color: 'var(--accent)', minWidth: 38 }}>{fmtNum(value, unit)}</span>
    </label>
  );
}

export function NumberInput({ value, onChange, min, max, step = 1, width = 60, tip }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; width?: number; tip?: string }) {
  const [txt, setTxt] = useState(String(value));
  useEffect(() => setTxt(String(value)), [value]);
  const commit = () => {
    let v = parseFloat(txt);
    if (isNaN(v)) { setTxt(String(value)); return; }
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    onChange(v);
    setTxt(String(v));
  };
  return <input type="number" data-tip={tip} value={txt} step={step} min={min} max={max} style={{ width }}
    onChange={(e) => setTxt(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); } e.stopPropagation(); }} />;
}

// ---------------- Peak meter ----------------
export function Meter({ get, height = 120, width = 14 }: { get: () => [number, number]; height?: number; width?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useAnimationFrame(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    const [l, r] = get();
    g.clearRect(0, 0, c.width, c.height);
    const bar = (v: number, x: number, w: number) => {
      const db = v > 0 ? 20 * Math.log10(v) : -60;
      const n = Math.max(0, Math.min(1, (db + 60) / 66));
      const h = n * c.height;
      const grad = g.createLinearGradient(0, c.height, 0, 0);
      grad.addColorStop(0, '#2fb87a'); grad.addColorStop(0.75, '#c8e64a'); grad.addColorStop(0.9, '#ffb84a'); grad.addColorStop(1, '#ff4d5e');
      g.fillStyle = '#0a0d12'; g.fillRect(x, 0, w, c.height);
      g.fillStyle = grad; g.fillRect(x, c.height - h, w, h);
    };
    const w = (c.width - 2) / 2;
    bar(l, 0, w); bar(r, w + 2, w);
    // 0 dB tick
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillRect(0, c.height * (1 - 60 / 66), c.width, 1);
  });
  return <canvas ref={ref} width={width} height={height} style={{ width, height, borderRadius: 2 }} />;
}

// ---------------- hooks ----------------
export function useAnimationFrame(cb: (t: number) => void, active = true) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (!active) return;
    let id = 0;
    const loop = (t: number) => { ref.current(t); id = requestAnimationFrame(loop); };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [active]);
}

export function useElementSize<T extends HTMLElement>(): [React.RefObject<T>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/** Canvas sized to its container with devicePixelRatio handling. */
export function useHiDPICanvas(w: number, h: number) {
  const ref = useRef<HTMLCanvasElement>(null);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.width = Math.max(1, Math.floor(w * dpr));
    c.height = Math.max(1, Math.floor(h * dpr));
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
  }, [w, h, dpr]);
  const ctx2d = useCallback(() => {
    const c = ref.current;
    if (!c) return null;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return g;
  }, [dpr]);
  return { ref, ctx2d, dpr };
}

// ---------------- Menu ----------------
export function Menu({ label, children, tip, className }: { label: React.ReactNode; children: (close: () => void) => React.ReactNode; tip?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <div className="menu-wrap" ref={ref}>
      <button className={className} data-tip={tip} onClick={() => setOpen(!open)}>{label}</button>
      {open && <div className="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, width }: { title: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; width?: number }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" style={width ? { width } : undefined}>
        <h2>{title}<span className="spacer" /><button className="icon small" onClick={onClose}>✕</button></h2>
        <div className="body">{children}</div>
        {footer && <div className="foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Section({ title, children, defaultOpen = true, right, tip }: { title: string; children: React.ReactNode; defaultOpen?: boolean; right?: React.ReactNode; tip?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="panel" style={{ flexShrink: 0 }}>
      <div className="panel-h" style={{ cursor: 'pointer' }} onClick={() => setOpen(!open)} data-tip={tip}>
        <span style={{ width: 10 }}>{open ? '▾' : '▸'}</span>{title}<span className="spacer" />
        <span onClick={(e) => e.stopPropagation()}>{right}</span>
      </div>
      {open && <div className="panel-b">{children}</div>}
    </div>
  );
}

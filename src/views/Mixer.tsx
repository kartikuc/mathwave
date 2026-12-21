import { useState } from 'react';
import { useStore } from '../state/store';
import { engine } from '../audio/engine';
import type { EffectSlot, EffectType } from '../state/types';
import { EFFECT_DEFS } from '../audio/effects';
import { Knob, Meter } from '../ui/controls';
import { Scope } from '../ui/Visualizers';
import { fx } from '../state/presets';
import type { Draft } from 'immer';

type Sel = { owner: string; fxId: string } | null; // owner = track id or 'master'

export function Mixer() {
  const project = useStore((s) => s.project);
  const selTrack = useStore((s) => s.selectedTrackId);
  const st = useStore.getState;
  const [sel, setSel] = useState<Sel>(null);

  const effectsOf = (owner: string): EffectSlot[] => (owner === 'master' ? project.master.effects : project.tracks.find((t) => t.id === owner)?.effects ?? []);
  const mutFx = (owner: string, fn: (list: Draft<EffectSlot>[]) => void, key?: string) => st().mutate((d) => {
    const list = owner === 'master' ? d.master.effects : d.tracks.find((t) => t.id === owner)?.effects;
    if (list) fn(list);
  }, key);
  const selFx = sel ? effectsOf(sel.owner).find((e) => e.id === sel.fxId) : undefined;
  const selOwnerName = sel ? (sel.owner === 'master' ? 'Master' : project.tracks.find((t) => t.id === sel.owner)?.name) : '';

  const fxList = (owner: string) => {
    const list = effectsOf(owner);
    return (
      <div className="col" style={{ gap: 3, width: '100%' }}>
        {list.map((e, i) => (
          <div key={e.id} className="row" style={{ gap: 2, flexWrap: 'nowrap', background: sel?.fxId === e.id ? 'var(--bg4)' : 'var(--bg2)', borderRadius: 4, padding: '2px 3px', border: `1px solid ${sel?.fxId === e.id ? 'var(--accent)' : 'var(--line)'}` }}>
            <input type="checkbox" checked={e.enabled} onChange={(ev) => mutFx(owner, (l) => { l[i].enabled = ev.target.checked; })} data-tip="Bypass / enable" style={{ margin: 0 }} />
            <span style={{ flex: 1, fontSize: 11, cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', opacity: e.enabled ? 1 : 0.5 }} onClick={() => setSel({ owner, fxId: e.id })} data-tip={`${EFFECT_DEFS[e.type].tip} — click to edit`}>{EFFECT_DEFS[e.type].name}</span>
            <span style={{ cursor: 'pointer', fontSize: 10, color: 'var(--text3)' }} onClick={() => i > 0 && mutFx(owner, (l) => { const [x] = l.splice(i, 1); l.splice(i - 1, 0, x); })} data-tip="Move up (effects run top to bottom)">▲</span>
            <span style={{ cursor: 'pointer', fontSize: 10, color: 'var(--text3)' }} onClick={() => mutFx(owner, (l) => { l.splice(i, 1); })} data-tip="Remove">✕</span>
          </div>
        ))}
        <select value="" style={{ fontSize: 11, padding: 1 }} onChange={(ev) => {
          const t = ev.target.value as EffectType;
          if (!t) return;
          const slot = fx(t);
          mutFx(owner, (l) => { l.push(slot as Draft<EffectSlot>); });
          setSel({ owner, fxId: slot.id });
        }} data-tip="Add an insert effect">
          <option value="">＋ effect</option>
          {Object.values(EFFECT_DEFS).map((d) => <option key={d.type} value={d.type}>{d.name}</option>)}
        </select>
      </div>
    );
  };

  return (
    <div className="view">
      <div className="row" style={{ padding: '6px 10px', borderBottom: '1px solid var(--line)', background: 'var(--bg1)', gap: 10 }}>
        <b style={{ color: 'var(--accent)', fontSize: 15 }}>☰ Mixer</b>
        <span className="hint">Effects are processed top to bottom in each channel. Double-click a fader to reset it to 0 dB.</span>
        <span className="spacer" />
      </div>
      <div className="row grow" style={{ alignItems: 'stretch', flexWrap: 'nowrap', gap: 0, minHeight: 0 }}>
        <div className="scroll grow" style={{ display: 'flex', gap: 6, padding: 10, alignItems: 'stretch' }}>
          {project.tracks.map((t) => (
            <div key={t.id} className="panel" onClick={() => st().selectTrack(t.id)}
              style={{ width: 118, flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: 6, borderColor: t.id === selTrack ? 'var(--accent)' : undefined }}>
              <div style={{ height: 4, width: '100%', background: t.color, borderRadius: 2 }} />
              <b style={{ fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>{t.name}</b>
              <div className="grow" style={{ width: '100%', minHeight: 60, overflow: 'auto' }}>{fxList(t.id)}</div>
              <Knob label="Pan" value={t.pan} min={-1} max={1} def={0} bipolar size={32} format={(v) => (Math.abs(v) < 0.01 ? 'C' : v < 0 ? `${Math.round(-v * 100)}L` : `${Math.round(v * 100)}R`)} onChange={(v) => st().updateTrack(t.id, (d) => { d.pan = v; }, 'pan' + t.id)} />
              <div className="row" style={{ gap: 6, flexWrap: 'nowrap', alignItems: 'stretch' }}>
                <Fader value={t.volume} onChange={(v) => st().updateTrack(t.id, (d) => { d.volume = v; }, 'vol' + t.id)} />
                <Meter get={() => engine.channels.get(t.id)?.peaks() ?? [0, 0]} height={170} width={12} />
              </div>
              <div className="mono" style={{ fontSize: 11, color: 'var(--accent)' }}>{t.volume <= -60 ? '-∞' : t.volume.toFixed(1)} dB</div>
              <div className="row" style={{ gap: 3 }}>
                <button className="small" style={t.mute ? { background: 'var(--warn)', color: '#000' } : undefined} onClick={(e) => { e.stopPropagation(); st().updateTrack(t.id, (d) => { d.mute = !d.mute; }); }}>M</button>
                <button className={`small ${t.solo ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); st().updateTrack(t.id, (d) => { d.solo = !d.solo; }); }}>S</button>
              </div>
            </div>
          ))}
          <div className="panel" style={{ width: 130, flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: 6, borderColor: 'var(--accent2)', marginLeft: 8 }}>
            <div style={{ height: 4, width: '100%', background: 'linear-gradient(90deg,var(--accent),var(--accent2))', borderRadius: 2 }} />
            <b>MASTER</b>
            <div className="grow" style={{ width: '100%', minHeight: 60, overflow: 'auto' }}>{fxList('master')}</div>
            <div style={{ height: 38 }} />
            <div className="row" style={{ gap: 6, flexWrap: 'nowrap', alignItems: 'stretch' }}>
              <Fader value={project.master.volume} onChange={(v) => st().mutate((d) => { d.master.volume = v; }, 'mvol')} />
              <Meter get={() => (engine.ready ? engine.master.peaks() : [0, 0])} height={170} width={16} />
            </div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--accent)' }}>{project.master.volume.toFixed(1)} dB</div>
            <div style={{ height: 22 }} />
          </div>
        </div>
        <div style={{ width: 380, flexShrink: 0, borderLeft: '1px solid var(--line)', background: 'var(--bg1)', display: 'flex', flexDirection: 'column', gap: 10, padding: 10, overflow: 'auto' }}>
          <div className="panel">
            <div className="panel-h">Master spectrum &amp; waveform</div>
            <div className="panel-b col" style={{ gap: 6 }}>
              <Scope height={120} mode="spectrum" />
              <Scope height={70} mode="wave" />
            </div>
          </div>
          {selFx && sel ? (
            <div className="panel">
              <div className="panel-h">{selOwnerName} › {EFFECT_DEFS[selFx.type].name}<span className="spacer" />
                <label className="row" style={{ textTransform: 'none' }}><input type="checkbox" checked={selFx.enabled} onChange={(e) => mutFx(sel.owner, (l) => { const x = l.find((y) => y.id === sel.fxId); if (x) x.enabled = e.target.checked; })} />On</label>
              </div>
              <div className="panel-b col" style={{ gap: 8 }}>
                <div className="hint">{EFFECT_DEFS[selFx.type].tip}</div>
                <div className="row" style={{ gap: 6 }}>
                  {EFFECT_DEFS[selFx.type].params.map((pd) => (
                    pd.options ? (
                      <label key={pd.key} className="col" style={{ gap: 3 }} data-tip={pd.tip}>
                        <span className="label">{pd.label}</span>
                        <select value={Math.round(selFx.params[pd.key] ?? pd.def)} onChange={(e) => mutFx(sel.owner, (l) => { const x = l.find((y) => y.id === sel.fxId); if (x) x.params[pd.key] = Number(e.target.value); })}>
                          {pd.options.map((o, i) => <option key={o} value={i + pd.min}>{o}</option>)}
                        </select>
                      </label>
                    ) : (
                      <Knob key={pd.key} label={pd.label} value={selFx.params[pd.key] ?? pd.def} min={pd.min} max={pd.max} step={pd.step} log={pd.log} unit={pd.unit} def={pd.def} tip={pd.tip}
                        onChange={(v) => mutFx(sel.owner, (l) => { const x = l.find((y) => y.id === sel.fxId); if (x) x.params[pd.key] = v; }, `fx-${sel.fxId}-${pd.key}`)} />
                    )
                  ))}
                </div>
              </div>
            </div>
          ) : <div className="hint">Click an effect in any channel to edit its parameters here.</div>}
          <div className="panel">
            <div className="panel-h">Quick chains</div>
            <div className="panel-b row" style={{ gap: 4 }}>
              {[
                { name: 'Vocal-ish space', fx: [fx('eq', { hpf: 120 }), fx('compressor'), fx('reverb', { mix: 0.25 })] },
                { name: 'Lo-fi', fx: [fx('saturation', { drive: 0.6 }), fx('eq', { high: -8, hpf: 150 }), fx('chorus', { depth: 0.3 })] },
                { name: 'Big lead', fx: [fx('distortion', { drive: 0.3, mix: 0.4 }), fx('delay', { mix: 0.25 }), fx('reverb', { mix: 0.3 })] },
                { name: 'Wide pad', fx: [fx('chorus'), fx('width', { width: 1.7 }), fx('reverb', { decay: 5, mix: 0.45 })] },
                { name: 'Punchy drums', fx: [fx('eq', { low: 3, high: 2 }), fx('compressor', { threshold: -20, ratio: 4, attack: 0.005, makeup: 4 }), fx('saturation', { drive: 0.2 })] },
              ].map((q) => (
                <span key={q.name} className="chip" data-tip={`Replace the selected track's effects with: ${q.fx.map((f) => EFFECT_DEFS[f.type].name).join(' → ')}`} onClick={() => {
                  if (!selTrack) return;
                  st().updateTrack(selTrack, (d) => { d.effects = q.fx.map((f) => ({ ...f, id: f.id + Math.random().toString(36).slice(2, 5) })) as Draft<EffectSlot>[]; });
                  st().toast(`Applied “${q.name}” to ${project.tracks.find((t) => t.id === selTrack)?.name}`, 'success');
                }}>{q.name}</span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Fader({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <input type="range" min={-60} max={6} step={0.5} value={value} onChange={(e) => onChange(parseFloat(e.target.value))}
      onDoubleClick={() => onChange(0)} data-tip={`${value.toFixed(1)} dB — double-click for 0 dB`}
      style={{ writingMode: 'vertical-lr', direction: 'rtl', width: 26, height: 170 } as React.CSSProperties} />
  );
}

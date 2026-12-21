/** Insert effects. Each effect is an input→output unit with live-updatable params. */
import type { EffectSlot, EffectType } from '../../state/types';
import { driveCurve } from '../instruments/synth';

export interface ParamDef { key: string; label: string; min: number; max: number; step?: number; def: number; unit?: string; tip?: string; log?: boolean; options?: string[] }
export interface EffectDef { type: EffectType; name: string; tip: string; params: ParamDef[] }

export const EFFECT_DEFS: Record<EffectType, EffectDef> = {
  eq: {
    type: 'eq', name: 'EQ', tip: '3-band equalizer with low-cut. Boost or cut lows, mids and highs.',
    params: [
      { key: 'hpf', label: 'Low Cut', min: 20, max: 1000, def: 20, unit: 'Hz', log: true, tip: 'Removes rumble below this frequency' },
      { key: 'low', label: 'Low', min: -18, max: 18, def: 0, unit: 'dB', step: 0.5, tip: 'Bass shelf at 120 Hz' },
      { key: 'mid', label: 'Mid', min: -18, max: 18, def: 0, unit: 'dB', step: 0.5 },
      { key: 'midFreq', label: 'Mid Freq', min: 200, max: 6000, def: 1000, unit: 'Hz', log: true },
      { key: 'high', label: 'High', min: -18, max: 18, def: 0, unit: 'dB', step: 0.5, tip: 'Treble shelf at 8 kHz' },
    ],
  },
  compressor: {
    type: 'compressor', name: 'Compressor', tip: 'Evens out loud and quiet parts; makes things punchier.',
    params: [
      { key: 'threshold', label: 'Threshold', min: -60, max: 0, def: -18, unit: 'dB', tip: 'Level above which compression starts' },
      { key: 'ratio', label: 'Ratio', min: 1, max: 20, def: 4, step: 0.1, tip: 'How strongly to compress' },
      { key: 'attack', label: 'Attack', min: 0.001, max: 0.3, def: 0.01, unit: 's', log: true },
      { key: 'release', label: 'Release', min: 0.02, max: 1, def: 0.2, unit: 's', log: true },
      { key: 'knee', label: 'Knee', min: 0, max: 30, def: 6, unit: 'dB' },
      { key: 'makeup', label: 'Makeup', min: 0, max: 24, def: 3, unit: 'dB', step: 0.5 },
    ],
  },
  reverb: {
    type: 'reverb', name: 'Reverb', tip: 'Simulated room/hall ambience.',
    params: [
      { key: 'decay', label: 'Size', min: 0.2, max: 8, def: 2.2, unit: 's', step: 0.1, tip: 'Reverb tail length' },
      { key: 'predelay', label: 'Pre-delay', min: 0, max: 0.2, def: 0.02, unit: 's', step: 0.005 },
      { key: 'damp', label: 'Damping', min: 0, max: 1, def: 0.5, step: 0.01, tip: 'Darker tail when higher' },
      { key: 'mix', label: 'Mix', min: 0, max: 1, def: 0.3, step: 0.01 },
    ],
  },
  delay: {
    type: 'delay', name: 'Delay', tip: 'Echoes, optionally synced to tempo and ping-ponged across speakers.',
    params: [
      { key: 'division', label: 'Time', min: 0, max: 6, def: 3, step: 1, options: ['1/32', '1/16', '1/8T', '1/8', '1/8D', '1/4', '1/2'], tip: 'Echo time in note values' },
      { key: 'feedback', label: 'Feedback', min: 0, max: 0.92, def: 0.35, step: 0.01, tip: 'Number of repeats' },
      { key: 'tone', label: 'Tone', min: 500, max: 16000, def: 5000, unit: 'Hz', log: true },
      { key: 'pingpong', label: 'Ping-Pong', min: 0, max: 1, def: 1, step: 1, options: ['Off', 'On'] },
      { key: 'mix', label: 'Mix', min: 0, max: 1, def: 0.25, step: 0.01 },
    ],
  },
  chorus: {
    type: 'chorus', name: 'Chorus', tip: 'Thickens sound with modulated copies; wide stereo shimmer.',
    params: [
      { key: 'rate', label: 'Rate', min: 0.05, max: 8, def: 0.8, unit: 'Hz', log: true },
      { key: 'depth', label: 'Depth', min: 0, max: 1, def: 0.5, step: 0.01 },
      { key: 'delay', label: 'Delay', min: 0.005, max: 0.04, def: 0.018, unit: 's', step: 0.001 },
      { key: 'mix', label: 'Mix', min: 0, max: 1, def: 0.5, step: 0.01 },
    ],
  },
  distortion: {
    type: 'distortion', name: 'Distortion', tip: 'Aggressive clipping for crunch and grit.',
    params: [
      { key: 'drive', label: 'Drive', min: 0, max: 1, def: 0.5, step: 0.01 },
      { key: 'tone', label: 'Tone', min: 500, max: 12000, def: 4000, unit: 'Hz', log: true },
      { key: 'mix', label: 'Mix', min: 0, max: 1, def: 1, step: 0.01 },
      { key: 'output', label: 'Output', min: -24, max: 6, def: -6, unit: 'dB', step: 0.5 },
    ],
  },
  saturation: {
    type: 'saturation', name: 'Saturation', tip: 'Gentle tape/tube warmth.',
    params: [
      { key: 'drive', label: 'Drive', min: 0, max: 1, def: 0.3, step: 0.01 },
      { key: 'warmth', label: 'Warmth', min: 0, max: 9, def: 3, unit: 'dB', step: 0.5 },
      { key: 'output', label: 'Output', min: -12, max: 6, def: -1, unit: 'dB', step: 0.5 },
    ],
  },
  width: {
    type: 'width', name: 'Stereo Width', tip: '0 = mono, 1 = unchanged, 2 = extra wide.',
    params: [{ key: 'width', label: 'Width', min: 0, max: 2, def: 1.4, step: 0.01 }],
  },
  filter: {
    type: 'filter', name: 'Auto Filter', tip: 'Resonant filter with optional LFO sweep.',
    params: [
      { key: 'type', label: 'Type', min: 0, max: 3, def: 0, step: 1, options: ['Low-pass', 'High-pass', 'Band-pass', 'Notch'] },
      { key: 'cutoff', label: 'Cutoff', min: 40, max: 18000, def: 2000, unit: 'Hz', log: true },
      { key: 'q', label: 'Resonance', min: 0.1, max: 20, def: 2, step: 0.1 },
      { key: 'lfoRate', label: 'LFO Rate', min: 0.05, max: 10, def: 0.5, unit: 'Hz', log: true },
      { key: 'lfoDepth', label: 'LFO Depth', min: 0, max: 4, def: 0, unit: 'oct', step: 0.05 },
    ],
  },
  limiter: {
    type: 'limiter', name: 'Limiter', tip: 'Brick-wall-style peak control; keeps the master from clipping.',
    params: [
      { key: 'threshold', label: 'Threshold', min: -24, max: 0, def: -3, unit: 'dB', step: 0.5 },
      { key: 'gain', label: 'Gain', min: 0, max: 18, def: 2, unit: 'dB', step: 0.5 },
    ],
  },
};

export function defaultParams(type: EffectType): Record<string, number> {
  const p: Record<string, number> = {};
  for (const d of EFFECT_DEFS[type].params) p[d.key] = d.def;
  return p;
}

const DIVISIONS = [0.125, 0.25, 1 / 3, 0.5, 0.75, 1, 2]; // beats

export interface EffectUnit {
  input: GainNode;
  output: GainNode;
  update(params: Record<string, number>, bpm: number): void;
  dispose(): void;
}

const dB = (v: number) => Math.pow(10, v / 20);

function makeIR(ctx: BaseAudioContext, decay: number, damp: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * Math.min(8, decay + 0.1));
  const ir = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.pow(10, (-3 * t) / decay);
      const k = 0.05 + (1 - damp) * 0.9 * Math.exp(-t * damp * 3); // gets darker over time
      lp += (Math.random() * 2 - 1 - lp) * k;
      d[i] = lp * env;
    }
    // early reflections
    for (let r = 0; r < 12; r++) {
      const idx = Math.floor(sr * (0.005 + Math.random() * 0.06));
      if (idx < len) d[idx] += (Math.random() * 2 - 1) * 0.5;
    }
  }
  return ir;
}

export function createEffect(ctx: BaseAudioContext, slot: EffectSlot, bpm: number): EffectUnit {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const nodes: AudioNode[] = [input, output];
  const sources: AudioScheduledSourceNode[] = [];
  const mk = <T extends AudioNode>(n: T) => { nodes.push(n); return n; };
  let update: (p: Record<string, number>, bpm: number) => void = () => {};

  const wetDry = () => {
    const dry = mk(ctx.createGain()), wet = mk(ctx.createGain());
    input.connect(dry).connect(output);
    wet.connect(output);
    return { dry, wet, setMix: (m: number) => { dry.gain.value = Math.cos((m * Math.PI) / 2); wet.gain.value = Math.sin((m * Math.PI) / 2); } };
  };

  switch (slot.type) {
    case 'eq': {
      const hp = mk(ctx.createBiquadFilter()); hp.type = 'highpass'; hp.Q.value = 0.7;
      const lo = mk(ctx.createBiquadFilter()); lo.type = 'lowshelf'; lo.frequency.value = 120;
      const mid = mk(ctx.createBiquadFilter()); mid.type = 'peaking'; mid.Q.value = 0.9;
      const hi = mk(ctx.createBiquadFilter()); hi.type = 'highshelf'; hi.frequency.value = 8000;
      input.connect(hp).connect(lo).connect(mid).connect(hi).connect(output);
      update = (p) => {
        hp.frequency.value = p.hpf; lo.gain.value = p.low; mid.gain.value = p.mid;
        mid.frequency.value = p.midFreq; hi.gain.value = p.high;
      };
      break;
    }
    case 'compressor': case 'limiter': {
      const c = mk(ctx.createDynamicsCompressor());
      const mu = mk(ctx.createGain());
      input.connect(c).connect(mu).connect(output);
      update = slot.type === 'compressor'
        ? (p) => {
          c.threshold.value = p.threshold; c.ratio.value = p.ratio; c.attack.value = p.attack;
          c.release.value = p.release; c.knee.value = p.knee; mu.gain.value = dB(p.makeup);
        }
        : (p) => {
          c.threshold.value = p.threshold; c.ratio.value = 20; c.attack.value = 0.001;
          c.release.value = 0.08; c.knee.value = 0; mu.gain.value = 1;
          input.gain.value = dB(p.gain);
        };
      break;
    }
    case 'reverb': {
      const { wet, setMix } = wetDry();
      const pre = mk(ctx.createDelay(0.5));
      const conv = mk(ctx.createConvolver());
      input.connect(pre).connect(conv).connect(wet);
      let lastKey = '';
      update = (p) => {
        pre.delayTime.value = p.predelay;
        const k = `${p.decay.toFixed(2)}|${p.damp.toFixed(2)}`;
        if (k !== lastKey) { conv.buffer = makeIR(ctx, p.decay, p.damp); lastKey = k; }
        setMix(p.mix);
      };
      break;
    }
    case 'delay': {
      // Two topologies built once and cross-faded with gains:
      //  normal:    in → dL ⟲(tone·fb) ; dL → L and R
      //  ping-pong: in → dL → dR ⟲(tone·fb → dL) ; dL → L, dR → R
      const { wet, setMix } = wetDry();
      const mono = mk(ctx.createGain()); mono.channelCount = 1; mono.channelCountMode = 'explicit';
      const dl = mk(ctx.createDelay(4)), dr = mk(ctx.createDelay(4));
      const toneN = mk(ctx.createBiquadFilter()), toneP = mk(ctx.createBiquadFilter());
      toneN.type = 'lowpass'; toneP.type = 'lowpass';
      const fbN = mk(ctx.createGain()), fbP = mk(ctx.createGain()), gPP = mk(ctx.createGain()), gNR = mk(ctx.createGain());
      const merger = mk(ctx.createChannelMerger(2));
      input.connect(mono).connect(dl);
      dl.connect(toneN).connect(fbN).connect(dl);
      dl.connect(gPP).connect(dr);
      dr.connect(toneP).connect(fbP).connect(dl);
      dl.connect(merger, 0, 0);
      dl.connect(gNR).connect(merger, 0, 1);
      dr.connect(merger, 0, 1);
      merger.connect(wet);
      update = (p, b) => {
        const t = Math.min(3.9, DIVISIONS[Math.round(p.division)] * (60 / b));
        dl.delayTime.value = t; dr.delayTime.value = t;
        toneN.frequency.value = p.tone; toneP.frequency.value = p.tone;
        const ping = Math.round(p.pingpong) === 1;
        gPP.gain.value = ping ? 1 : 0;
        fbP.gain.value = ping ? p.feedback : 0;
        fbN.gain.value = ping ? 0 : p.feedback;
        gNR.gain.value = ping ? 0 : 1;
        setMix(p.mix);
      };
      break;
    }
    case 'chorus': {
      const { wet, setMix } = wetDry();
      const split = mk(ctx.createChannelSplitter(2));
      const merger = mk(ctx.createChannelMerger(2));
      const dL = mk(ctx.createDelay(0.1)), dR = mk(ctx.createDelay(0.1));
      const lfo = mk(ctx.createOscillator());
      const gL = mk(ctx.createGain()), gR = mk(ctx.createGain());
      lfo.connect(gL).connect(dL.delayTime);
      lfo.connect(gR).connect(dR.delayTime);
      lfo.start();
      sources.push(lfo);
      input.connect(split);
      split.connect(dL, 0); split.connect(dR, 1);
      dL.connect(merger, 0, 0); dR.connect(merger, 0, 1);
      merger.connect(wet);
      update = (p) => {
        lfo.frequency.value = p.rate;
        dL.delayTime.value = p.delay; dR.delayTime.value = p.delay;
        const depth = p.depth * p.delay * 0.45;
        gL.gain.value = depth; gR.gain.value = -depth;
        setMix(p.mix);
      };
      break;
    }
    case 'distortion': case 'saturation': {
      const { wet, setMix } = wetDry();
      const pre = mk(ctx.createGain());
      const ws = mk(ctx.createWaveShaper()); ws.oversample = '4x';
      const tone = mk(ctx.createBiquadFilter());
      const post = mk(ctx.createGain());
      tone.type = slot.type === 'distortion' ? 'lowpass' : 'lowshelf';
      if (slot.type === 'saturation') tone.frequency.value = 200;
      input.connect(pre).connect(ws).connect(tone).connect(post).connect(wet);
      let lastDrive = -1;
      update = (p) => {
        if (slot.type === 'distortion') {
          pre.gain.value = 1 + p.drive * 30;
          tone.frequency.value = p.tone;
          setMix(p.mix);
        } else {
          pre.gain.value = 1 + p.drive * 4;
          tone.gain.value = p.warmth;
          setMix(1);
        }
        if (p.drive !== lastDrive) { ws.curve = driveCurve(slot.type === 'distortion' ? Math.min(1, 0.5 + p.drive * 0.5) : p.drive * 0.4); lastDrive = p.drive; }
        post.gain.value = dB(p.output);
      };
      break;
    }
    case 'width': {
      const split = mk(ctx.createChannelSplitter(2));
      const merger = mk(ctx.createChannelMerger(2));
      const ll = mk(ctx.createGain()), lr = mk(ctx.createGain()), rl = mk(ctx.createGain()), rr = mk(ctx.createGain());
      input.connect(split);
      split.connect(ll, 0); split.connect(lr, 0); split.connect(rl, 1); split.connect(rr, 1);
      ll.connect(merger, 0, 0); rl.connect(merger, 0, 0);
      rr.connect(merger, 0, 1); lr.connect(merger, 0, 1);
      merger.connect(output);
      update = (p) => {
        const w = p.width;
        const a = (1 + w) / 2, b = (1 - w) / 2;
        ll.gain.value = a; rr.gain.value = a; rl.gain.value = b; lr.gain.value = b;
      };
      break;
    }
    case 'filter': {
      const f = mk(ctx.createBiquadFilter());
      const lfo = mk(ctx.createOscillator());
      const lg = mk(ctx.createGain());
      lfo.connect(lg).connect(f.detune);
      lfo.start();
      sources.push(lfo);
      input.connect(f).connect(output);
      const types: BiquadFilterType[] = ['lowpass', 'highpass', 'bandpass', 'notch'];
      update = (p) => {
        f.type = types[Math.round(p.type)] ?? 'lowpass';
        f.frequency.value = p.cutoff; f.Q.value = p.q;
        lfo.frequency.value = p.lfoRate; lg.gain.value = p.lfoDepth * 1200;
      };
      break;
    }
  }
  update({ ...defaultParams(slot.type), ...slot.params }, bpm);
  return {
    input,
    output,
    update: (p, b) => update({ ...defaultParams(slot.type), ...p }, b),
    dispose() {
      sources.forEach((s) => { try { s.stop(); } catch { /* */ } });
      nodes.forEach((n) => { try { n.disconnect(); } catch { /* */ } });
    },
  };
}

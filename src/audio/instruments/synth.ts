/**
 * Polyphonic subtractive / additive / equation synth voice.
 *
 * Signal flow per voice:
 *   osc1..3 (+unison) ─► level ─► mix ─► [drive] ─► filter(12/24dB) ─► ampEnv ─► modAmp ─► pan ─► out
 * Modulation buses (ConstantSource / LFO oscillators) are summed into
 * AudioParams by connection, so envelopes, LFOs and equation curves stack.
 */
import type { MathMod, ModDest, OscParams, SynthPatch } from '../../state/types';
import { getMathBuffer, getNoise, getPeriodicWave, mathModCurve } from '../waves';
import { PlayOpts, Voice, releaseADSR, scheduleADSR } from './voice';
import { midiToFreq } from '../../util/music';

const driveCurves = new Map<number, Float32Array<ArrayBuffer>>();
export function driveCurve(amount: number): Float32Array<ArrayBuffer> {
  const k = Math.round(amount * 20) / 20;
  let c = driveCurves.get(k);
  if (!c) {
    c = new Float32Array(1024);
    const g = 1 + k * 12;
    const norm = Math.tanh(g);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 1023) * 2 - 1;
      c[i] = Math.tanh(g * x) / norm;
    }
    driveCurves.set(k, c);
  }
  return c;
}

function oscRatio(o: OscParams) {
  return Math.pow(2, (o.octave * 12 + o.semi + o.fine / 100) / 12);
}

interface OscVoice {
  nodes: (OscillatorNode | AudioBufferSourceNode)[];
  gain: GainNode;
  freq: number;
}

export function playSynthVoice(ctx: BaseAudioContext, dest: AudioNode, patch: SynthPatch, o: PlayOpts): Voice {
  const t = o.time;
  const baseFreq = midiToFreq(o.midi);
  const vel = 1 - patch.velSens + patch.velSens * o.vel;
  const all: AudioNode[] = [];
  const sources: AudioScheduledSourceNode[] = [];
  const track = <T extends AudioNode>(n: T): T => { all.push(n); return n; };

  // ---- output chain ----
  const panner = track(ctx.createStereoPanner());
  panner.connect(dest);
  const modAmp = track(ctx.createGain());
  modAmp.connect(panner);
  const ampEnv = track(ctx.createGain());
  ampEnv.gain.value = 0;
  ampEnv.connect(modAmp);

  // filter
  const f = patch.filter;
  const filters: BiquadFilterNode[] = [];
  let filterIn: AudioNode = ampEnv;
  let cutoff = f.cutoff * Math.pow(2, ((o.midi - 60) / 12) * f.keyTrack);
  if (o.timbre !== undefined) cutoff *= Math.pow(2, (o.timbre - 0.5) * 3);
  cutoff = Math.min(20000, Math.max(20, cutoff));
  if (f.enabled) {
    const n = f.slope === 24 ? 2 : 1;
    let next: AudioNode = ampEnv;
    for (let i = n - 1; i >= 0; i--) {
      const bq = track(ctx.createBiquadFilter());
      bq.type = f.type;
      bq.frequency.value = cutoff;
      bq.Q.value = n === 2 ? Math.max(0.5, f.resonance * 0.7) : f.resonance;
      bq.connect(next);
      next = bq;
      filters.unshift(bq);
    }
    filterIn = filters[0];
  }
  let mixIn: AudioNode = filterIn;
  if (f.enabled && f.drive > 0.01) {
    const ws = track(ctx.createWaveShaper());
    ws.curve = driveCurve(f.drive);
    ws.oversample = '2x';
    const pre = track(ctx.createGain());
    pre.gain.value = 1 + f.drive * 2;
    pre.connect(ws);
    ws.connect(filterIn);
    mixIn = pre;
  }
  const mix = track(ctx.createGain());
  mix.gain.value = 0.42 * patch.gain;
  mix.connect(mixIn);

  // ---- oscillators ----
  const osc1Freq = patch.oscs[0].fixedFreq > 0 ? patch.oscs[0].fixedFreq : baseFreq * oscRatio(patch.oscs[0]);
  const oscVoices: (OscVoice | null)[] = [null, null, null];
  const usesOsc1AsMod = patch.oscs.slice(1).some((x) => x.enabled && (x.fm > 0 || x.am > 0 || x.sync))
    || patch.mathMods.some((m) => m.enabled && m.target === 'fm');
  const osc3IsModSource = patch.mods.some((m) => m.source === 'osc3' && m.amount !== 0);

  const makeOsc = (idx: number): OscVoice | null => {
    const op = patch.oscs[idx];
    const needed = op.enabled || (idx === 0 && usesOsc1AsMod) || (idx === 2 && osc3IsModSource);
    if (!needed) return null;
    const freq = op.fixedFreq > 0 ? op.fixedFreq : baseFreq * oscRatio(op);
    const gain = track(ctx.createGain());
    const uni = Math.max(1, Math.min(3, Math.round(op.unison)));
    gain.gain.value = op.enabled ? op.level / Math.sqrt(uni) : 0;
    const nodes: (OscillatorNode | AudioBufferSourceNode)[] = [];
    for (let u = 0; u < uni; u++) {
      const spread = uni === 1 ? 0 : ((u / (uni - 1)) * 2 - 1) * op.detune;
      let src: OscillatorNode | AudioBufferSourceNode;
      if (op.wave === 'white' || op.wave === 'pink') {
        const b = ctx.createBufferSource();
        b.buffer = getNoise(ctx, op.wave);
        b.loop = true;
        src = b;
        b.start(t, Math.random() * 1.5);
      } else if (op.wave === 'math' && op.math && op.math.mode !== 'cycle') {
        const b = ctx.createBufferSource();
        b.buffer = getMathBuffer(ctx, op.math, o.midi);
        if (op.math.mode === 'oneshot') b.playbackRate.value = freq / 261.6256; // rendered at C4
        else b.playbackRate.value = freq / midiToFreq(Math.round(o.midi)) || 1;
        b.detune.value = spread;
        src = b;
        b.start(t);
      } else {
        const osc = ctx.createOscillator();
        const sync = idx > 0 && op.sync;
        const ratio = sync ? freq / osc1Freq : 0;
        osc.setPeriodicWave(getPeriodicWave(ctx, op, ratio));
        const playF = sync ? osc1Freq : freq;
        if (o.glideFrom !== undefined && patch.glide > 0 && op.fixedFreq <= 0) {
          const from = playF * Math.pow(2, (o.glideFrom - o.midi) / 12);
          osc.frequency.setValueAtTime(from, t);
          osc.frequency.exponentialRampToValueAtTime(playF, t + patch.glide);
        } else osc.frequency.value = playF;
        osc.detune.value = spread;
        src = osc;
        osc.start(t);
      }
      track(src);
      sources.push(src);
      src.connect(gain);
      nodes.push(src);
    }
    if (op.enabled) gain.connect(mix);
    return { nodes, gain, freq };
  };
  for (let i = 0; i < 3; i++) oscVoices[i] = makeOsc(i);

  // FM / AM from osc1 into osc2/3
  const fmGains: (GainNode | null)[] = [null, null, null];
  const osc1 = oscVoices[0];
  for (let i = 1; i < 3; i++) {
    const ov = oscVoices[i];
    const op = patch.oscs[i];
    if (!ov || !osc1) continue;
    const wantsFm = op.fm > 0 || patch.mods.some((m) => m.dest === 'fm') || patch.mathMods.some((m) => m.enabled && m.target === 'fm');
    if (wantsFm) {
      const fg = track(ctx.createGain());
      fg.gain.value = op.fm * 8 * ov.freq;
      osc1.nodes.forEach((n) => n.connect(fg));
      ov.nodes.forEach((n) => { if (n instanceof OscillatorNode) fg.connect(n.frequency); });
      fmGains[i] = fg;
    }
    if (op.am > 0) {
      const ag = track(ctx.createGain());
      ag.gain.value = op.am * op.level;
      ov.gain.gain.value = op.level * (1 - op.am * 0.5);
      osc1.nodes.forEach((n) => n.connect(ag));
      ag.connect(ov.gain.gain);
    }
  }

  const detuneTargets = (which: 'all' | 0 | 1 | 2): AudioParam[] => {
    const out: AudioParam[] = [];
    oscVoices.forEach((ov, i) => {
      if (!ov || (which !== 'all' && which !== i)) return;
      ov.nodes.forEach((n) => out.push(n.detune));
    });
    return out;
  };

  // ---- envelopes ----
  const peak = vel;
  const gate = o.dur;
  let endTime = scheduleADSR(ampEnv.gain, t, patch.ampEnv, peak, 0, gate);

  const filterEnvAmt = f.enabled ? f.envAmount * 1200 : 0;
  if (filterEnvAmt !== 0) for (const bq of filters) scheduleADSR(bq.detune, t, patch.filterEnv, filterEnvAmt, 0, gate);

  let pitchEnvSrc: ConstantSourceNode | null = null;
  if (patch.pitchEnv.amount !== 0) {
    pitchEnvSrc = track(ctx.createConstantSource());
    pitchEnvSrc.offset.value = 0;
    scheduleADSR(pitchEnvSrc.offset, t, patch.pitchEnv, patch.pitchEnv.amount * 100, 0, gate);
    detuneTargets('all').forEach((p) => pitchEnvSrc!.connect(p));
    pitchEnvSrc.start(t);
    sources.push(pitchEnvSrc);
  }

  // ---- modulation matrix ----
  const destParams = (d: ModDest): { params: AudioParam[]; scale: number } => {
    switch (d) {
      case 'pitch': return { params: detuneTargets('all'), scale: 1200 };
      case 'osc1pitch': return { params: detuneTargets(0), scale: 1200 };
      case 'osc2pitch': return { params: detuneTargets(1), scale: 1200 };
      case 'osc3pitch': return { params: detuneTargets(2), scale: 1200 };
      case 'cutoff': return { params: filters.map((b) => b.detune), scale: 4800 };
      case 'resonance': return { params: filters.map((b) => b.Q), scale: 10 };
      case 'amp': return { params: [modAmp.gain], scale: 1 };
      case 'pan': return { params: [panner.pan], scale: 1 };
      case 'fm': {
        const ps: AudioParam[] = [];
        let sc = 0;
        fmGains.forEach((g, i) => { if (g) { ps.push(g.gain); sc = 8 * (oscVoices[i]?.freq ?? 0); } });
        return { params: ps, scale: sc };
      }
    }
  };

  const srcCache = new Map<string, AudioNode>();
  const getSource = (s: string): AudioNode | null => {
    if (srcCache.has(s)) return srcCache.get(s)!;
    let node: AudioNode | null = null;
    if (s === 'lfo1' || s === 'lfo2') {
      const lp = patch.lfos[s === 'lfo1' ? 0 : 1];
      const rate = lp.sync ? (o.bpm / 60) / Math.max(0.0625, lp.rate) : lp.rate;
      let lfoSrc: AudioScheduledSourceNode;
      if (lp.wave === 'random') {
        // sample & hold: a buffer of random steps, looped at the LFO rate
        const per = Math.max(1, Math.floor(ctx.sampleRate / Math.max(0.05, rate)));
        const b = ctx.createBuffer(1, Math.min(per * 16, ctx.sampleRate * 60), ctx.sampleRate);
        const d = b.getChannelData(0);
        let v = 0;
        for (let i = 0; i < d.length; i++) { if (i % per === 0) v = Math.random() * 2 - 1; d[i] = v; }
        const bs = ctx.createBufferSource();
        bs.buffer = b; bs.loop = true;
        lfoSrc = bs;
      } else {
        const lo = ctx.createOscillator();
        lo.type = lp.wave;
        lo.frequency.value = rate;
        lfoSrc = lo;
      }
      track(lfoSrc);
      lfoSrc.start(t);
      sources.push(lfoSrc);
      const fade = track(ctx.createGain());
      if (lp.delay > 0) {
        fade.gain.setValueAtTime(0, t);
        fade.gain.linearRampToValueAtTime(1, t + lp.delay);
      }
      lfoSrc.connect(fade);
      node = fade;
    } else if (s === 'filterEnv' || s === 'pitchEnv') {
      const cs = track(ctx.createConstantSource());
      cs.offset.value = 0;
      scheduleADSR(cs.offset, t, s === 'filterEnv' ? patch.filterEnv : patch.pitchEnv, 1, 0, gate);
      cs.start(t);
      sources.push(cs);
      node = cs;
    } else if (s === 'velocity') {
      const cs = track(ctx.createConstantSource());
      cs.offset.value = o.vel;
      cs.start(t);
      sources.push(cs);
      node = cs;
    } else if (s === 'osc3') {
      const ov = oscVoices[2];
      if (ov) {
        const g = track(ctx.createGain());
        g.gain.value = 1;
        ov.nodes.forEach((n) => n.connect(g));
        node = g;
      }
    }
    if (node) srcCache.set(s, node);
    return node;
  };

  for (const r of patch.mods) {
    if (!r.amount) continue;
    const src = getSource(r.source);
    if (!src) continue;
    const { params, scale } = destParams(r.dest);
    if (!params.length || !scale) continue;
    const g = track(ctx.createGain());
    g.gain.value = r.amount * scale;
    src.connect(g);
    params.forEach((p) => g.connect(p));
  }

  // ---- equation modulators ----
  const curveSecs = gate !== undefined ? Math.min(30, gate + patch.ampEnv.r * 1.3 + 0.1) : 16;
  for (const mm of patch.mathMods) applyMathMod(mm);
  function applyMathMod(mm: MathMod) {
    if (!mm.enabled || !mm.depth) return;
    const curve = mathModCurve(mm.expr, mm.params, mm.rate, curveSecs);
    if (!curve) return;
    let params: AudioParam[] = [];
    let scale = 1;
    switch (mm.target) {
      case 'pitch': params = detuneTargets('all'); scale = mm.depth * 100; break;
      case 'cutoff': params = filters.map((b) => b.detune); scale = mm.depth * 1200; break;
      case 'pan': params = [panner.pan]; scale = mm.depth; break;
      case 'fm': { const d = destParams('fm'); params = d.params; scale = mm.depth * (d.scale / 8); break; }
      case 'amp': params = [modAmp.gain]; scale = mm.depth; modAmp.gain.value = 1 - mm.depth; break;
    }
    if (!params.length) return;
    const cs = track(ctx.createConstantSource());
    cs.offset.value = 0;
    const scaled = new Float32Array(curve.length);
    for (let i = 0; i < curve.length; i++) scaled[i] = curve[i] * scale;
    cs.offset.setValueCurveAtTime(scaled, t, curveSecs);
    params.forEach((p) => cs.connect(p));
    cs.start(t);
    sources.push(cs);
  }

  // ---- lifecycle ----
  let released = gate !== undefined;
  let stopped = false;
  const stopAll = (when: number) => {
    if (stopped) return;
    stopped = true;
    for (const s of sources) { try { s.stop(when); } catch { /* already stopped */ } }
  };
  if (endTime !== Infinity) stopAll(endTime + 0.05);
  const cleanupSrc = sources[0];
  if (cleanupSrc) cleanupSrc.onended = () => { for (const n of all) { try { n.disconnect(); } catch { /* */ } } };

  const voice: Voice = {
    midi: o.midi,
    startTime: t,
    endTime,
    release(time: number) {
      if (released) return;
      released = true;
      endTime = releaseADSR(ampEnv.gain, t, time, patch.ampEnv, peak, 0);
      if (filterEnvAmt) for (const bq of filters) releaseADSR(bq.detune, t, time, patch.filterEnv, filterEnvAmt, 0);
      voice.endTime = endTime;
      stopAll(endTime + 0.05);
    },
    kill(time: number) {
      ampEnv.gain.cancelScheduledValues(time);
      ampEnv.gain.setTargetAtTime(0, time, 0.008);
      released = true;
      voice.endTime = time + 0.06;
      stopped = false;
      stopAll(time + 0.06);
    },
    refresh(p: unknown) {
      // Live update: rebuild periodic waves / levels / filter for a sounding voice.
      const np = p as SynthPatch;
      oscVoices.forEach((ov, i) => {
        if (!ov) return;
        const op = np.oscs[i];
        if (op.enabled) ov.gain.gain.setTargetAtTime(op.level / Math.sqrt(ov.nodes.length), ctx.currentTime, 0.02);
        if (op.wave === 'white' || op.wave === 'pink' || (op.wave === 'math' && op.math?.mode !== 'cycle')) return;
        if (i > 0 && op.sync) return;
        const w = getPeriodicWave(ctx, op, 0);
        ov.nodes.forEach((n) => { if (n instanceof OscillatorNode) n.setPeriodicWave(w); });
      });
      for (const bq of filters) {
        bq.type = np.filter.type;
        bq.frequency.setTargetAtTime(Math.min(20000, np.filter.cutoff * Math.pow(2, ((o.midi - 60) / 12) * np.filter.keyTrack)), ctx.currentTime, 0.02);
        bq.Q.setTargetAtTime(np.filter.resonance, ctx.currentTime, 0.02);
      }
      mix.gain.setTargetAtTime(0.42 * np.gain, ctx.currentTime, 0.02);
    },
  };
  return voice;
}

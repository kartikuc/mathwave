/** Mixer channel strip: input → insert FX chain → pan → fader → mute → out (+ meters). */
import type { EffectSlot } from '../state/types';
import { createEffect, EffectUnit } from './effects';
import { dbToGain } from '../util/music';

export class Channel {
  ctx: BaseAudioContext;
  input: GainNode;
  private fxOut: GainNode;
  panner: StereoPannerNode;
  fader: GainNode;
  muteGain: GainNode;
  output: GainNode;
  private analyserL?: AnalyserNode;
  private analyserR?: AnalyserNode;
  private buf?: Float32Array;
  private units: { slot: EffectSlot; unit: EffectUnit }[] = [];
  private structKey = '';
  peakHold = [0, 0];

  constructor(ctx: BaseAudioContext, dest: AudioNode, meters = true, safetyClip = false) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.fxOut = ctx.createGain();
    this.panner = ctx.createStereoPanner();
    this.fader = ctx.createGain();
    this.muteGain = ctx.createGain();
    this.output = ctx.createGain();
    this.input.connect(this.fxOut);
    this.fxOut.connect(this.panner).connect(this.fader).connect(this.muteGain);
    if (safetyClip) {
      // Transparent below -2 dBFS, then a smooth knee that never exceeds 0 dBFS.
      const ws = ctx.createWaveShaper();
      const n = 4096, c = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 4 - 2, a = Math.abs(x), k = 0.8;
        c[i] = Math.sign(x) * (a < k ? a : k + (1 - k) * Math.tanh((a - k) / (1 - k)));
      }
      ws.curve = c;
      // curve spans x ∈ [-2, 2]; the shaper's input domain is [-1, 1], so pre-scale by 0.5
      const pre = ctx.createGain();
      pre.gain.value = 0.5;
      this.muteGain.connect(pre).connect(ws).connect(this.output);
    } else this.muteGain.connect(this.output);
    this.output.connect(dest);
    if (meters) {
      const split = ctx.createChannelSplitter(2);
      this.analyserL = ctx.createAnalyser();
      this.analyserR = ctx.createAnalyser();
      this.analyserL.fftSize = this.analyserR.fftSize = 1024;
      this.muteGain.connect(split);
      split.connect(this.analyserL, 0);
      split.connect(this.analyserR, 1);
      this.buf = new Float32Array(1024);
    }
  }

  setEffects(slots: EffectSlot[], bpm: number) {
    const key = slots.filter((s) => s.enabled).map((s) => `${s.id}:${s.type}`).join(',');
    if (key !== this.structKey) {
      // rebuild chain
      this.input.disconnect();
      this.units.forEach((u) => u.unit.dispose());
      this.units = [];
      let prev: AudioNode = this.input;
      for (const s of slots) {
        if (!s.enabled) continue;
        const unit = createEffect(this.ctx, s, bpm);
        prev.connect(unit.input);
        prev = unit.output;
        this.units.push({ slot: s, unit });
      }
      prev.connect(this.fxOut);
      this.structKey = key;
    } else {
      for (const u of this.units) {
        const s = slots.find((x) => x.id === u.slot.id)!;
        if (s.params !== u.slot.params || bpm !== (u as { bpm?: number }).bpm) {
          u.unit.update(s.params, bpm);
          u.slot = s;
          (u as { bpm?: number }).bpm = bpm;
        }
      }
    }
  }

  set(volumeDb: number, pan: number, audible: boolean) {
    const now = this.ctx.currentTime;
    this.fader.gain.setTargetAtTime(dbToGain(volumeDb), now, 0.01);
    this.panner.pan.setTargetAtTime(pan, now, 0.01);
    this.muteGain.gain.setTargetAtTime(audible ? 1 : 0, now, 0.01);
  }

  /** Instant set (offline rendering). */
  setNow(volumeDb: number, pan: number, audible: boolean) {
    this.fader.gain.value = dbToGain(volumeDb);
    this.panner.pan.value = pan;
    this.muteGain.gain.value = audible ? 1 : 0;
  }

  /** Peak levels [L, R] in linear amplitude, with smoothed fall-off. */
  peaks(): [number, number] {
    if (!this.analyserL || !this.analyserR || !this.buf) return [0, 0];
    const out: [number, number] = [0, 0];
    [this.analyserL, this.analyserR].forEach((a, i) => {
      a.getFloatTimeDomainData(this.buf! as Float32Array<ArrayBuffer>);
      let pk = 0;
      for (let j = 0; j < this.buf!.length; j++) { const v = Math.abs(this.buf![j]); if (v > pk) pk = v; }
      this.peakHold[i] = Math.max(pk, this.peakHold[i] * 0.88);
      out[i] = this.peakHold[i];
    });
    return out;
  }

  dispose() {
    this.units.forEach((u) => u.unit.dispose());
    [this.input, this.fxOut, this.panner, this.fader, this.muteGain, this.output].forEach((n) => { try { n.disconnect(); } catch { /* */ } });
  }
}

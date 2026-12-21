/** Wraps any InstrumentDef behind a single note interface with voice management. */
import type { InstrumentDef } from '../../state/types';
import { playDrum } from './drums';
import { playPhysVoice, renderPhysData, isPhysCached } from './physical';
import { playSynthVoice } from './synth';
import type { Voice } from './voice';

export class InstrumentHost {
  ctx: BaseAudioContext;
  out: GainNode;
  def: InstrumentDef;
  voices: Voice[] = [];
  held = new Map<number, Voice>(); // live-held notes by midi
  lastLiveMidi: number | undefined;
  bpm = 120;

  constructor(ctx: BaseAudioContext, dest: AudioNode, def: InstrumentDef) {
    this.ctx = ctx;
    this.def = def;
    this.out = ctx.createGain();
    this.out.connect(dest);
  }

  setDef(def: InstrumentDef) {
    const prev = this.def;
    this.def = def;
    // Live-refresh sounding synth voices (lets you tweak equations while listening)
    if (def.type === 'synth' && prev.type === 'synth') {
      const now = this.ctx.currentTime;
      for (const v of this.voices) if (v.endTime > now && v.refresh) v.refresh(def.patch);
    }
  }

  private prune() {
    const now = this.ctx.currentTime;
    if (this.voices.length > 8) this.voices = this.voices.filter((v) => v.endTime > now - 0.1);
  }

  private steal(time: number) {
    const max = this.def.type === 'synth' ? this.def.patch.polyphony : 24;
    const active = this.voices.filter((v) => v.endTime > time);
    if (active.length >= max) {
      active.sort((a, b) => a.startTime - b.startTime);
      active[0].kill(time);
    }
  }

  /** Schedule a complete note (sequencer). Duration in seconds. */
  playNote(midi: number, vel: number, time: number, dur: number, timbre?: number) {
    this.prune();
    const d = this.def;
    if (d.type === 'drums') {
      const pad = d.kit.pads.find((p) => p.note === midi);
      if (pad) {
        // open-hat choke by closed hat
        playDrum(this.ctx, this.out, d.kit, pad, time, vel);
      }
      return;
    }
    this.steal(time);
    const opts = { time, midi, vel, dur, timbre, bpm: this.bpm };
    const v = d.type === 'synth'
      ? playSynthVoice(this.ctx, this.out, d.patch, opts)
      : playPhysVoice(this.ctx, this.out, d.model, d.params, opts);
    this.voices.push(v);
  }

  /** Live note on (keyboard). */
  noteOn(midi: number, vel: number, time = this.ctx.currentTime) {
    const d = this.def;
    if (d.type === 'drums') { this.playNote(midi, vel, time, 0.2); return; }
    this.noteOff(midi, time);
    this.prune();
    this.steal(time);
    const glideFrom = d.type === 'synth' && d.patch.glide > 0 && this.held.size > 0 ? this.lastLiveMidi : undefined;
    const opts = { time, midi, vel, bpm: this.bpm, glideFrom };
    const v = d.type === 'synth'
      ? playSynthVoice(this.ctx, this.out, d.patch, opts)
      : playPhysVoice(this.ctx, this.out, d.model, d.params, opts);
    this.voices.push(v);
    this.held.set(midi, v);
    this.lastLiveMidi = midi;
  }

  noteOff(midi: number, time = this.ctx.currentTime) {
    const v = this.held.get(midi);
    if (v) { v.release(time); this.held.delete(midi); }
  }

  allNotesOff() {
    const now = this.ctx.currentTime;
    for (const v of this.voices) if (v.endTime > now) v.kill(now);
    this.voices = [];
    this.held.clear();
  }

  /** Warm caches for pitches about to be used (physical models render lazily). */
  prepare(pitches: Iterable<number>, sync = false) {
    const d = this.def;
    if (d.type !== 'physical') return;
    const todo = [...new Set(pitches)].filter((m) => !isPhysCached(d.model, d.params, m, this.ctx.sampleRate));
    if (sync) { todo.forEach((m) => renderPhysData(d.model, d.params, m, this.ctx.sampleRate)); return; }
    const step = () => {
      const m = todo.shift();
      if (m === undefined || this.def !== d) return;
      renderPhysData(d.model, d.params, m, this.ctx.sampleRate);
      setTimeout(step, 4);
    };
    setTimeout(step, 0);
  }

  dispose() {
    this.allNotesOff();
    setTimeout(() => { try { this.out.disconnect(); } catch { /* */ } }, 200);
  }
}

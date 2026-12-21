// Shared voice interfaces & envelope helpers (work with realtime and offline contexts).
import type { ADSR } from '../../state/types';

export interface PlayOpts {
  time: number;      // audio-clock start time
  midi: number;
  vel: number;       // 0..1
  dur?: number;      // seconds gate length; undefined = held until release()
  timbre?: number;   // 0..1
  bpm: number;
  glideFrom?: number;// midi note to glide from
}

export interface Voice {
  midi: number;
  startTime: number;
  /** Time after which the voice is silent (Infinity while held). */
  endTime: number;
  release(time: number): void;
  kill(time: number): void;
  /** Optional live update while the note sounds (Math Synth tweaking). */
  refresh?(patch: unknown): void;
}

const MIN = 0.0005;

/** Value of an ADSR (0..1 scale) `tRel` seconds after gate-on. */
export function adsrValue(env: ADSR, tRel: number): number {
  const a = Math.max(MIN, env.a);
  if (tRel < a) return tRel / a;
  const tc = Math.max(MIN, env.d) / 3;
  return env.s + (1 - env.s) * Math.exp(-(tRel - a) / tc);
}

/**
 * Schedule ADSR on a param: value = base + peak * env(t).
 * If gateDur is given, schedules the release too and returns end time.
 */
export function scheduleADSR(param: AudioParam, t0: number, env: ADSR, peak: number, base = 0, gateDur?: number): number {
  const a = Math.max(MIN, env.a);
  const tc = Math.max(MIN, env.d) / 3;
  param.cancelScheduledValues(t0);
  param.setValueAtTime(base, t0);
  if (gateDur !== undefined && gateDur < a) {
    // released during attack
    const v = gateDur / a;
    param.linearRampToValueAtTime(base + peak * v, t0 + gateDur);
    param.setTargetAtTime(base, t0 + gateDur, Math.max(MIN, env.r) / 4);
    return t0 + gateDur + Math.max(MIN, env.r) * 1.3;
  }
  param.linearRampToValueAtTime(base + peak, t0 + a);
  param.setTargetAtTime(base + peak * env.s, t0 + a, tc);
  if (gateDur !== undefined) {
    const v = adsrValue(env, gateDur);
    param.setValueAtTime(base + peak * v, t0 + gateDur);
    param.setTargetAtTime(base, t0 + gateDur, Math.max(MIN, env.r) / 4);
    return t0 + gateDur + Math.max(MIN, env.r) * 1.3;
  }
  return Infinity;
}

/** Release a held ADSR at time t (computes current value analytically; no cancelAndHold needed). */
export function releaseADSR(param: AudioParam, t0: number, t: number, env: ADSR, peak: number, base = 0): number {
  const v = adsrValue(env, Math.max(0, t - t0));
  param.cancelScheduledValues(t);
  param.setValueAtTime(base + peak * v, t);
  param.setTargetAtTime(base, t, Math.max(MIN, env.r) / 4);
  return t + Math.max(MIN, env.r) * 1.3;
}

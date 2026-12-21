/**
 * MathWave audio engine (singleton).
 *
 * - One AudioContext for the whole app; nodes are created per voice only.
 * - Lookahead scheduler: a Worker timer wakes us every 25 ms (not throttled
 *   like setInterval in background tabs), but every event is scheduled on the
 *   AudioContext clock (ctx.currentTime), ~120 ms ahead → sample-accurate timing.
 * - Mixer channels / instrument hosts are kept in sync with the project.
 */
import type { Project, Track } from '../state/types';
import { Channel } from './mixer';
import { InstrumentHost } from './instruments/host';
import { audibleTracks, collectAudio, collectNotes } from './sequencer';
import { audioBufferFor, getAudio } from './buffers';
import { loadWorklets, PcmRecorder } from './worklets';

const LOOKAHEAD = 0.12;   // seconds scheduled ahead
const TICK_MS = 25;

const TIMER_SRC = `let id=null;onmessage=e=>{if(e.data==='start'){if(id)clearInterval(id);id=setInterval(()=>postMessage('t'),${TICK_MS});}else if(e.data==='stop'){clearInterval(id);id=null;}}`;

interface Anchor { time: number; beat: number; bpm: number }

export interface EngineHooks {
  onRecordedNote?(trackId: string, midi: number, vel: number, startBeat: number, durBeats: number): void;
  onAudioRecorded?(trackId: string | null, startBeat: number, l: Float32Array, r: Float32Array, sampleRate: number): void;
  onStop?(): void;
}

class AudioEngine {
  ctx!: AudioContext;
  master!: Channel;
  analyser!: AnalyserNode;
  private metroGain!: GainNode;
  channels = new Map<string, Channel>();
  hosts = new Map<string, InstrumentHost>();
  private project!: Project;
  hooks: EngineHooks = {};

  playing = false;
  recording = false;
  private anchors: Anchor[] = [];
  private nextBeat = 0;
  private nextTime = 0;
  private jump = true;
  private startBeat = 0;
  private timer?: Worker;
  private fallbackTimer?: number;
  private activeAudio: AudioBufferSourceNode[] = [];
  private liveHeld = new Map<string, { trackId: string; beat: number; vel: number }>();
  private micStream?: MediaStream;
  private micRecorder?: PcmRecorder;
  private micTrack: string | null = null;
  private masterRecorder?: PcmRecorder;
  private recStartBeat = 0;
  workletsReady = false;

  get ready() { return !!this.ctx; }

  init() {
    if (this.ctx) return;
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.analyser.smoothingTimeConstant = 0.75;
    this.master = new Channel(this.ctx, this.ctx.destination, true, true);
    this.master.output.connect(this.analyser);
    this.metroGain = this.ctx.createGain();
    this.metroGain.gain.value = 0.35;
    this.metroGain.connect(this.ctx.destination);
    try {
      this.timer = new Worker(URL.createObjectURL(new Blob([TIMER_SRC], { type: 'application/javascript' })));
      this.timer.onmessage = () => this.tick();
    } catch {
      this.timer = undefined;
    }
    loadWorklets(this.ctx).then((ok) => (this.workletsReady = ok));
    if (this.project) this.sync(this.project);
  }

  async resume() {
    this.init();
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  // ---------------- project sync ----------------
  sync(p: Project) {
    const prev = this.project;
    this.project = p;
    if (!this.ctx) return;
    const ids = new Set(p.tracks.map((t) => t.id));
    for (const [id, ch] of this.channels) {
      if (!ids.has(id)) {
        this.hosts.get(id)?.dispose();
        this.hosts.delete(id);
        ch.dispose();
        this.channels.delete(id);
      }
    }
    const audible = new Set(audibleTracks(p).map((t) => t.id));
    for (const t of p.tracks) {
      let ch = this.channels.get(t.id);
      if (!ch) {
        ch = new Channel(this.ctx, this.master.input);
        this.channels.set(t.id, ch);
      }
      ch.setEffects(t.effects, p.bpm);
      ch.set(t.volume, t.pan, audible.has(t.id));
      let host = this.hosts.get(t.id);
      if (!host) {
        host = new InstrumentHost(this.ctx, ch.input, t.instrument);
        this.hosts.set(t.id, host);
        this.prepareTrack(t, host);
      } else if (host.def !== t.instrument) {
        host.setDef(t.instrument);
        this.prepareTrack(t, host);
      } else if (prev && prevTrackClips(prev, t.id) !== t.clips) {
        this.prepareTrack(t, host);
      }
      host.bpm = p.bpm;
    }
    this.master.setEffects(p.master.effects, p.bpm);
    this.master.set(p.master.volume, 0, true);
  }

  private prepareTrack(t: Track, host: InstrumentHost) {
    if (t.instrument.type !== 'physical') return;
    const pitches: number[] = [];
    t.clips.forEach((c) => c.notes.forEach((n) => pitches.push(n.pitch)));
    host.prepare(pitches);
  }

  // ---------------- transport ----------------
  /** Current playhead position in beats. */
  position(): number {
    if (!this.ctx || !this.playing) return this.startBeat;
    const now = this.ctx.currentTime - (this.ctx.outputLatency || this.ctx.baseLatency || 0);
    let a = this.anchors[0];
    for (const x of this.anchors) if (x.time <= now) a = x;
    if (!a) return this.startBeat;
    return Math.max(0, a.beat + ((now - a.time) * a.bpm) / 60);
  }

  async play(fromBeat?: number) {
    await this.resume();
    if (this.playing) this.stopScheduling();
    this.startBeat = fromBeat ?? this.startBeat;
    this.nextBeat = this.startBeat;
    this.nextTime = this.ctx.currentTime + 0.06;
    this.anchors = [{ time: this.nextTime, beat: this.nextBeat, bpm: this.project.bpm }];
    this.jump = true;
    this.playing = true;
    if (this.timer) this.timer.postMessage('start');
    else this.fallbackTimer = window.setInterval(() => this.tick(), TICK_MS);
    this.tick();
  }

  private stopScheduling() {
    this.timer?.postMessage('stop');
    if (this.fallbackTimer) clearInterval(this.fallbackTimer);
    this.fallbackTimer = undefined;
  }

  /** Pause keeps the position; stop returns to `returnTo`. */
  pause() {
    if (!this.playing) return;
    const pos = this.position();
    this.halt();
    this.startBeat = pos;
  }

  stop(returnTo = 0) {
    this.halt();
    this.startBeat = returnTo;
  }

  private halt() {
    if (this.recording) this.stopRecording();
    this.playing = false;
    this.stopScheduling();
    for (const h of this.hosts.values()) h.allNotesOff();
    for (const s of this.activeAudio) { try { s.stop(); } catch { /* */ } }
    this.activeAudio = [];
    this.hooks.onStop?.();
  }

  seek(beat: number) {
    if (this.playing) this.play(beat);
    else this.startBeat = Math.max(0, beat);
  }

  private tick() {
    if (!this.playing || !this.ctx) return;
    const p = this.project;
    const horizon = this.ctx.currentTime + LOOKAHEAD;
    // If we fell behind (tab suspended), resync instead of a burst of late notes.
    if (this.nextTime < this.ctx.currentTime - 0.2) {
      const pos = this.position();
      this.nextTime = this.ctx.currentTime + 0.05;
      this.nextBeat = pos;
      this.anchors.push({ time: this.nextTime, beat: pos, bpm: p.bpm });
      this.jump = true;
    }
    let guard = 0;
    while (this.nextTime < horizon && guard++ < 8) {
      const bps = p.bpm / 60;
      let b0 = this.nextBeat;
      let b1 = b0 + (horizon - this.nextTime) * bps;
      const loop = p.loop.enabled && p.loop.end > p.loop.start + 0.01 && b0 < p.loop.end;
      let wrapped = false;
      if (loop && b1 >= p.loop.end) { b1 = p.loop.end; wrapped = true; }
      this.scheduleRange(b0, b1, this.nextTime);
      const t1 = this.nextTime + (b1 - b0) / bps;
      if (wrapped) {
        b0 = p.loop.start;
        this.nextBeat = b0;
        this.nextTime = t1;
        this.anchors.push({ time: t1, beat: b0, bpm: p.bpm });
        this.jump = true;
      } else {
        this.nextBeat = b1;
        this.nextTime = t1;
      }
      if (this.anchors.length > 32) this.anchors.splice(0, this.anchors.length - 16);
      const last = this.anchors[this.anchors.length - 1];
      if (last.bpm !== p.bpm) this.anchors.push({ time: this.nextTime, beat: this.nextBeat, bpm: p.bpm });
    }
  }

  private beatToTime(beat: number, b0: number, t0: number) {
    return t0 + ((beat - b0) * 60) / this.project.bpm;
  }

  private scheduleRange(b0: number, b1: number, t0: number) {
    const p = this.project;
    const spb = 60 / p.bpm;
    const tracks = audibleTracks(p);
    for (const ev of collectNotes(p, b0, b1, tracks)) {
      const host = this.hosts.get(ev.track.id);
      if (!host) continue;
      host.playNote(ev.midi, ev.vel, this.beatToTime(ev.beat, b0, t0), ev.dur * spb, ev.timbre);
    }
    for (const ev of collectAudio(p, b0, b1, this.jump, tracks)) this.startAudioClip(ev.track.id, ev.clip, this.beatToTime(ev.beat, b0, t0), ev.offsetBeats * spb, (ev.clip.length - ev.offsetBeats) * spb);
    this.jump = false;
    if (p.metronome || (this.recording && p.metronome)) {
      for (let b = Math.ceil(b0 - 1e-9); b < b1; b++) this.click(this.beatToTime(b, b0, t0), b % p.timeSig[0] === 0);
    }
  }

  private startAudioClip(trackId: string, clip: { audioId?: string; audioOffset?: number; gain?: number }, time: number, offsetSec: number, durSec: number) {
    const ch = this.channels.get(trackId);
    if (!ch || !clip.audioId) return;
    const buf = audioBufferFor(this.ctx, clip.audioId);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = clip.gain ?? 1;
    src.connect(g).connect(ch.input);
    const off = (clip.audioOffset ?? 0) + offsetSec;
    if (off >= buf.duration) return;
    src.start(Math.max(time, this.ctx.currentTime), off, Math.max(0.01, Math.min(durSec, buf.duration - off)));
    this.activeAudio.push(src);
    src.onended = () => {
      g.disconnect();
      this.activeAudio = this.activeAudio.filter((s) => s !== src);
    };
  }

  private click(time: number, accent: boolean) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.value = accent ? 1760 : 1100;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(accent ? 0.9 : 0.5, time + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    o.connect(g).connect(this.metroGain);
    o.start(time);
    o.stop(time + 0.06);
    o.onended = () => g.disconnect();
  }

  // ---------------- live playing ----------------
  private noteListeners = new Set<(trackId: string, midi: number) => void>();
  onNoteOn(f: (trackId: string, midi: number) => void) { this.noteListeners.add(f); return () => { this.noteListeners.delete(f); }; }

  noteOn(trackId: string, midi: number, vel = 0.8) {
    if (!this.ctx) this.init();
    this.noteListeners.forEach((f) => f(trackId, midi));
    if (this.ctx.state !== 'running') this.ctx.resume();
    const host = this.hosts.get(trackId);
    if (!host) return;
    host.noteOn(midi, vel);
    if (this.recording) this.liveHeld.set(`${trackId}:${midi}`, { trackId, beat: this.position(), vel });
  }

  noteOff(trackId: string, midi: number) {
    const host = this.hosts.get(trackId);
    host?.noteOff(midi);
    const k = `${trackId}:${midi}`;
    const h = this.liveHeld.get(k);
    if (h) {
      this.liveHeld.delete(k);
      let end = this.position();
      if (end < h.beat) end = h.beat + 0.25; // loop wrapped during note
      this.hooks.onRecordedNote?.(h.trackId, midi, h.vel, h.beat, Math.max(0.05, end - h.beat));
    }
  }

  /** Audition a raw buffer through the master (Math Synth Mode D/E preview). */
  previewBuffer(channels: Float32Array[], sampleRate: number): { stop(): void; startTime: number; duration: number } {
    this.init();
    if (this.ctx.state !== 'running') this.ctx.resume();
    const b = this.ctx.createBuffer(channels.length, channels[0].length, sampleRate);
    channels.forEach((c, i) => b.copyToChannel(c as Float32Array<ArrayBuffer>, i));
    const s = this.ctx.createBufferSource();
    s.buffer = b;
    s.connect(this.master.input);
    const startTime = this.ctx.currentTime + 0.02;
    s.start(startTime);
    return { stop: () => { try { s.stop(); } catch { /* */ } }, startTime, duration: b.duration };
  }

  // ---------------- recording ----------------
  /**
   * Start recording: MIDI from the keyboard goes to armed tracks; if `micTrackId`
   * is set, the microphone is captured (AudioWorklet PCM) into an audio clip.
   */
  async startRecording(opts: { micTrackId?: string | null; fromBeat?: number }) {
    await this.resume();
    this.recStartBeat = opts.fromBeat ?? this.startBeat;
    if (opts.micTrackId && this.workletsReady) {
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        const src = this.ctx.createMediaStreamSource(this.micStream);
        this.micRecorder = new PcmRecorder(this.ctx, src);
        this.micTrack = opts.micTrackId;
      } catch (e) {
        console.warn('Microphone unavailable', e);
        alert('Microphone access was denied or is unavailable. Recording MIDI only.');
      }
    }
    this.recording = true;
    await this.play(this.recStartBeat);
    this.micRecorder?.start();
  }

  async stopRecording() {
    if (!this.recording) return;
    this.recording = false;
    // flush held notes
    for (const [k, h] of this.liveHeld) {
      const midi = Number(k.split(':').pop());
      this.hooks.onRecordedNote?.(h.trackId, midi, h.vel, h.beat, Math.max(0.1, this.position() - h.beat));
    }
    this.liveHeld.clear();
    if (this.micRecorder) {
      const rec = this.micRecorder;
      const track = this.micTrack;
      this.micRecorder = undefined;
      const [l, r] = await rec.stop();
      // compensate input+output latency roughly
      const lat = (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0);
      const trim = Math.min(l.length, Math.floor(lat * this.ctx.sampleRate));
      this.hooks.onAudioRecorded?.(track, this.recStartBeat, l.subarray(trim), r.subarray(trim), this.ctx.sampleRate);
      this.micStream?.getTracks().forEach((t) => t.stop());
      this.micStream = undefined;
    }
  }

  /** Record whatever the master outputs (live performance capture). */
  async startMasterCapture(): Promise<boolean> {
    await this.resume();
    if (!this.workletsReady) await loadWorklets(this.ctx);
    try {
      this.masterRecorder = new PcmRecorder(this.ctx, this.master.output);
      this.masterRecorder.start();
      return true;
    } catch (e) { console.warn(e); return false; }
  }
  async stopMasterCapture(): Promise<[Float32Array, Float32Array] | null> {
    if (!this.masterRecorder) return null;
    const r = await this.masterRecorder.stop();
    this.masterRecorder = undefined;
    return r;
  }

  get sampleRate() { return this.ctx?.sampleRate ?? 48000; }
  hasAudio(id: string) { return !!getAudio(id); }
}

function prevTrackClips(p: Project, id: string) {
  return p.tracks.find((t) => t.id === id)?.clips;
}

export const engine = new AudioEngine();
// Expose for debugging/testing in the console.
(globalThis as unknown as { mathwaveEngine: AudioEngine }).mathwaveEngine = engine;

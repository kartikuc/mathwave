/** Offline (faster-than-realtime) rendering of a project or single track. */
import type { Project } from '../state/types';
import { Channel } from './mixer';
import { InstrumentHost } from './instruments/host';
import { audibleTracks, collectAudio, collectNotes, projectEndBeat } from './sequencer';
import { audioBufferFor } from './buffers';

export interface RenderOpts {
  sampleRate: 44100 | 48000;
  trackId?: string;        // render a single track (solo)
  fromBeat?: number;
  toBeat?: number;
  tail?: number;           // seconds of release/reverb tail
  includeMaster?: boolean; // apply master chain (default true)
}

export async function renderProject(p: Project, o: RenderOpts): Promise<AudioBuffer> {
  const from = o.fromBeat ?? 0;
  const to = o.toBeat ?? Math.max(projectEndBeat(p), p.timeSig[0]);
  const spb = 60 / p.bpm;
  const tail = o.tail ?? 2.5;
  const dur = (to - from) * spb + tail;
  const ctx = new OfflineAudioContext(2, Math.ceil(dur * o.sampleRate), o.sampleRate);
  const master = new Channel(ctx, ctx.destination, false, o.includeMaster !== false);
  if (o.includeMaster !== false) {
    master.setEffects(p.master.effects, p.bpm);
    master.setNow(p.master.volume, 0, true);
  }
  const tracks = o.trackId ? p.tracks.filter((t) => t.id === o.trackId) : audibleTracks(p);
  const hosts = new Map<string, InstrumentHost>();
  const chans = new Map<string, Channel>();
  for (const t of tracks) {
    const ch = new Channel(ctx, master.input, false);
    ch.setEffects(t.effects, p.bpm);
    ch.setNow(t.volume, t.pan, true);
    const h = new InstrumentHost(ctx, ch.input, t.instrument);
    h.bpm = p.bpm;
    hosts.set(t.id, h);
    chans.set(t.id, ch);
  }
  const notes = collectNotes(p, from, to, tracks);
  // pre-render physical models synchronously
  for (const [id, h] of hosts) h.prepare(notes.filter((n) => n.track.id === id).map((n) => n.midi), true);
  const t0 = 0.01;
  for (const ev of notes) {
    hosts.get(ev.track.id)!.playNote(ev.midi, ev.vel, t0 + (ev.beat - from) * spb, ev.dur * spb, ev.timbre);
  }
  for (const ev of collectAudio(p, from, to, true, tracks)) {
    const buf = ev.clip.audioId ? audioBufferFor(ctx, ev.clip.audioId) : null;
    const ch = chans.get(ev.track.id);
    if (!buf || !ch) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = ev.clip.gain ?? 1;
    src.connect(g).connect(ch.input);
    const off = (ev.clip.audioOffset ?? 0) + ev.offsetBeats * spb;
    if (off < buf.duration) src.start(t0 + (ev.beat - from) * spb, off, Math.min(buf.duration - off, (ev.clip.length - ev.offsetBeats) * spb));
  }
  return ctx.startRendering();
}

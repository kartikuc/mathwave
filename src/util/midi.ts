/** Standard MIDI File (type 1) writer and a minimal reader. */
import type { Project, Track, Note } from '../state/types';

const PPQ = 480;

function vlq(n: number): number[] {
  const bytes = [n & 0x7f];
  n >>= 7;
  while (n > 0) { bytes.unshift((n & 0x7f) | 0x80); n >>= 7; }
  return bytes;
}
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const text = (s: string) => [...new TextEncoder().encode(s)];

function chunk(type: string, data: number[]) { return [...text(type), ...u32(data.length), ...data]; }

function trackChunk(t: Track, channel: number): number[] {
  const evs: { tick: number; data: number[]; order: number }[] = [];
  const name = text(t.name);
  evs.push({ tick: 0, data: [0xff, 0x03, ...vlq(name.length), ...name], order: 0 });
  const ch = t.instrument.type === 'drums' ? 9 : channel;
  for (const c of t.clips) {
    if (c.kind !== 'midi') continue;
    for (const n of c.notes) {
      if (n.start >= c.length) continue;
      const on = Math.round((c.start + n.start) * PPQ);
      const off = Math.round((c.start + Math.min(c.length, n.start + n.dur)) * PPQ);
      const vel = Math.max(1, Math.min(127, Math.round(n.vel * 127)));
      const pitch = Math.max(0, Math.min(127, n.pitch));
      evs.push({ tick: on, data: [0x90 | ch, pitch, vel], order: 2 });
      evs.push({ tick: Math.max(on + 1, off), data: [0x80 | ch, pitch, 0], order: 1 });
    }
  }
  evs.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const out: number[] = [];
  let last = 0;
  for (const e of evs) { out.push(...vlq(e.tick - last), ...e.data); last = e.tick; }
  out.push(0, 0xff, 0x2f, 0);
  return chunk('MTrk', out);
}

export function projectToMidi(p: Project, onlyTrackId?: string): Blob {
  const tracks = onlyTrackId ? p.tracks.filter((t) => t.id === onlyTrackId) : p.tracks;
  const tempo = Math.round(60000000 / p.bpm);
  const [num, den] = p.timeSig;
  const meta = chunk('MTrk', [
    0, 0xff, 0x51, 0x03, (tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff,
    0, 0xff, 0x58, 0x04, num, Math.log2(den), 24, 8,
    0, 0xff, 0x2f, 0,
  ]);
  let chn = 0;
  const trackChunks = tracks.map((t) => { const c = trackChunk(t, chn % 16 === 9 ? ++chn % 16 : chn % 16); chn++; return c; });
  const header = chunk('MThd', [...u16(1), ...u16(tracks.length + 1), ...u16(PPQ)]);
  const bytes = new Uint8Array([...header, ...meta, ...trackChunks.flat()]);
  return new Blob([bytes], { type: 'audio/midi' });
}

/** Parse a MIDI file into per-track note lists (beats). */
export function parseMidi(buf: ArrayBuffer): { name: string; notes: Omit<Note, 'id'>[] }[] {
  const d = new DataView(buf);
  let p = 0;
  const rd = (n: number) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 8) | d.getUint8(p++); return v; };
  const rdVlq = () => { let v = 0; let b; do { b = d.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
  const tag = () => String.fromCharCode(rd(1), rd(1), rd(1), rd(1));
  if (tag() !== 'MThd') throw new Error('Not a MIDI file');
  const hl = rd(4);
  rd(2); const ntr = rd(2); const div = rd(2);
  p += hl - 6;
  const ppq = div & 0x8000 ? 480 : div;
  const out: { name: string; notes: Omit<Note, 'id'>[] }[] = [];
  for (let t = 0; t < ntr && p < d.byteLength; t++) {
    if (tag() !== 'MTrk') break;
    const len = rd(4);
    const end = p + len;
    let tick = 0, status = 0, name = `Track ${t + 1}`;
    const open = new Map<number, { tick: number; vel: number }>();
    const notes: Omit<Note, 'id'>[] = [];
    while (p < end) {
      tick += rdVlq();
      let b = d.getUint8(p);
      if (b & 0x80) { status = b; p++; } else b = status;
      const type = status & 0xf0;
      if (status === 0xff) {
        const mt = rd(1); const ml = rdVlq();
        if (mt === 0x03) name = new TextDecoder().decode(new Uint8Array(buf, p, ml));
        p += ml;
      } else if (status === 0xf0 || status === 0xf7) { p += rdVlq(); }
      else if (type === 0x90 || type === 0x80) {
        const pitch = rd(1), vel = rd(1);
        if (type === 0x90 && vel > 0) open.set(pitch, { tick, vel });
        else {
          const o = open.get(pitch);
          if (o) { notes.push({ pitch, start: o.tick / ppq, dur: Math.max(1, tick - o.tick) / ppq, vel: o.vel / 127 }); open.delete(pitch); }
        }
      } else if (type === 0xc0 || type === 0xd0) p += 1;
      else p += 2;
    }
    p = end;
    if (notes.length) out.push({ name, notes });
  }
  return out;
}

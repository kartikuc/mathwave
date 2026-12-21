/** Registry of audio clip buffers (recordings, rendered math sounds, imports). */

export interface StoredAudio { id: string; name: string; sampleRate: number; channels: Float32Array[] }

const registry = new Map<string, StoredAudio>();
const listeners = new Set<() => void>();

export function putAudio(a: StoredAudio) {
  registry.set(a.id, a);
  listeners.forEach((l) => l());
}
export function getAudio(id: string): StoredAudio | undefined { return registry.get(id); }
export function allAudio(): StoredAudio[] { return [...registry.values()]; }
export function onAudioChange(l: () => void) { listeners.add(l); return () => listeners.delete(l); }
export function clearAudio() { registry.clear(); }

export function audioDuration(id: string): number {
  const a = registry.get(id);
  return a ? a.channels[0].length / a.sampleRate : 0;
}

const bufs = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
export function audioBufferFor(ctx: BaseAudioContext, id: string): AudioBuffer | null {
  const a = registry.get(id);
  if (!a) return null;
  let m = bufs.get(ctx);
  if (!m) { m = new Map(); bufs.set(ctx, m); }
  let b = m.get(id);
  if (!b || b.length !== a.channels[0].length) {
    b = ctx.createBuffer(a.channels.length, a.channels[0].length, a.sampleRate);
    a.channels.forEach((c, i) => b!.copyToChannel(c as Float32Array<ArrayBuffer>, i));
    m.set(id, b);
  }
  return b;
}

export function fromAudioBuffer(id: string, name: string, b: AudioBuffer): StoredAudio {
  const channels: Float32Array[] = [];
  for (let i = 0; i < b.numberOfChannels; i++) channels.push(new Float32Array(b.getChannelData(i)));
  return { id, name, sampleRate: b.sampleRate, channels };
}

/** Peaks for waveform drawing. */
const peakCache = new Map<string, Float32Array>();
export function audioPeaks(id: string, buckets = 400): Float32Array | null {
  const a = registry.get(id);
  if (!a) return null;
  const key = `${id}|${buckets}|${a.channels[0].length}`;
  const hit = peakCache.get(key);
  if (hit) return hit;
  const d = a.channels[0];
  const out = new Float32Array(buckets);
  const per = Math.max(1, Math.floor(d.length / buckets));
  for (let b = 0; b < buckets; b++) {
    let pk = 0;
    for (let i = b * per; i < Math.min(d.length, (b + 1) * per); i++) pk = Math.max(pk, Math.abs(d[i]));
    out[b] = pk;
  }
  peakCache.set(key, out);
  return out;
}

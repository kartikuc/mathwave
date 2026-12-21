/** WAV encoding: 16/24-bit PCM (with TPDF dither) or 32-bit float. */
export type BitDepth = 16 | 24 | 32;

export function encodeWav(channels: Float32Array[], sampleRate: number, bits: BitDepth = 16): Blob {
  const nCh = channels.length;
  const len = channels[0].length;
  const bytesPer = bits / 8;
  const dataSize = len * nCh * bytesPer;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataSize, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, bits === 32 ? 3 : 1, true); // 3 = IEEE float
  v.setUint16(22, nCh, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * nCh * bytesPer, true); v.setUint16(32, nCh * bytesPer, true);
  v.setUint16(34, bits, true);
  str(36, 'data'); v.setUint32(40, dataSize, true);
  let o = 44;
  const dither = bits === 16 ? 1 / 32768 : bits === 24 ? 1 / 8388608 : 0;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < nCh; c++) {
      let s = channels[c][i];
      if (bits === 32) { v.setFloat32(o, s, true); o += 4; continue; }
      s += (Math.random() - Math.random()) * dither;
      s = Math.max(-1, Math.min(1, s));
      if (bits === 16) { v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
      else {
        const x = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff);
        v.setUint8(o, x & 0xff); v.setUint8(o + 1, (x >> 8) & 0xff); v.setUint8(o + 2, (x >> 16) & 0xff);
        o += 3;
      }
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export function audioBufferToWav(b: AudioBuffer, bits: BitDepth = 16): Blob {
  const ch: Float32Array[] = [];
  for (let i = 0; i < b.numberOfChannels; i++) ch.push(b.getChannelData(i));
  return encodeWav(ch, b.sampleRate, bits);
}

/** Decode a WAV/any audio file via an AudioContext. */
export async function decodeFile(ctx: BaseAudioContext, file: Blob): Promise<AudioBuffer> {
  const ab = await file.arrayBuffer();
  return ctx.decodeAudioData(ab);
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Peak-normalize in place to target dBFS (returns gain applied). */
export function normalizeChannels(ch: Float32Array[], targetDb = -1): number {
  let pk = 0;
  for (const c of ch) for (let i = 0; i < c.length; i++) pk = Math.max(pk, Math.abs(c[i]));
  if (pk < 1e-6) return 1;
  const g = Math.pow(10, targetDb / 20) / pk;
  for (const c of ch) for (let i = 0; i < c.length; i++) c[i] *= g;
  return g;
}

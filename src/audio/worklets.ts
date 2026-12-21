/**
 * AudioWorklet processors, loaded from an inline Blob module.
 * - mw-recorder: captures raw PCM from any node (mic input, master bus) and
 *   posts Float32 blocks to the main thread → lossless recordings.
 */
const RECORDER_SRC = `
class MWRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.recording = false;
    this.chunk = 4096;
    this.bufL = new Float32Array(this.chunk);
    this.bufR = new Float32Array(this.chunk);
    this.n = 0;
    this.port.onmessage = (e) => {
      if (e.data === 'start') { this.recording = true; this.n = 0; }
      if (e.data === 'stop') { this.flush(); this.recording = false; this.port.postMessage({ done: true }); }
    };
  }
  flush() {
    if (this.n > 0) {
      this.port.postMessage({ l: this.bufL.slice(0, this.n), r: this.bufR.slice(0, this.n) });
      this.n = 0;
    }
  }
  process(inputs) {
    const inp = inputs[0];
    if (this.recording && inp && inp.length) {
      const l = inp[0], r = inp[1] || inp[0];
      for (let i = 0; i < l.length; i++) {
        this.bufL[this.n] = l[i]; this.bufR[this.n] = r[i]; this.n++;
        if (this.n === this.chunk) this.flush();
      }
    }
    return true;
  }
}
registerProcessor('mw-recorder', MWRecorder);
`;

const loaded = new WeakMap<BaseAudioContext, Promise<boolean>>();

export function loadWorklets(ctx: BaseAudioContext): Promise<boolean> {
  let p = loaded.get(ctx);
  if (!p) {
    p = (async () => {
      if (!ctx.audioWorklet) return false;
      const url = URL.createObjectURL(new Blob([RECORDER_SRC], { type: 'application/javascript' }));
      try { await ctx.audioWorklet.addModule(url); return true; } catch (e) { console.warn('Worklet load failed', e); return false; }
      finally { URL.revokeObjectURL(url); }
    })();
    loaded.set(ctx, p);
  }
  return p;
}

/** A PCM recorder tapping `source`. */
export class PcmRecorder {
  private node: AudioWorkletNode;
  private l: Float32Array[] = [];
  private r: Float32Array[] = [];
  private done?: (v: [Float32Array, Float32Array]) => void;
  startTime = 0;

  constructor(private ctx: AudioContext, source: AudioNode) {
    this.node = new AudioWorkletNode(ctx, 'mw-recorder', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' });
    source.connect(this.node);
    this.node.port.onmessage = (e) => {
      if (e.data.done) {
        const join = (parts: Float32Array[]) => {
          const len = parts.reduce((a, b) => a + b.length, 0);
          const out = new Float32Array(len);
          let o = 0;
          for (const p of parts) { out.set(p, o); o += p.length; }
          return out;
        };
        this.done?.([join(this.l), join(this.r)]);
      } else { this.l.push(e.data.l); this.r.push(e.data.r); }
    };
    this.source = source;
  }
  private source: AudioNode;
  start() { this.l = []; this.r = []; this.startTime = this.ctx.currentTime; this.node.port.postMessage('start'); }
  stop(): Promise<[Float32Array, Float32Array]> {
    return new Promise((res) => {
      this.done = (v) => { try { this.source.disconnect(this.node); } catch { /* */ } res(v); };
      this.node.port.postMessage('stop');
    });
  }
}

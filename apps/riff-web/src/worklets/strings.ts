import type { Strings } from "../audio/protocol.ts";

export class StringBank {
  private readonly voices = Array.from({ length: 6 }, () => ({
    data: new Float32Array(1024), size: 0, cursor: 0, damping: 0,
  }));
  private volume = 0.88;
  private tone = 0.64;
  private filtered = 0;
  private random = 0x1234567;
  private readonly rate: number;

  constructor(rate: number) {
    this.rate = rate;
  }

  update(event: Strings) {
    if (event.type === "damp") {
      for (const voice of this.voices) voice.size = 0;
      this.filtered = 0;
    } else if (event.type === "guitarControls") {
      this.volume = Math.min(1, Math.max(0, event.volume));
      this.tone = 0.08 + Math.min(1, Math.max(0, event.tone)) * 0.78;
    } else {
      const voice = this.voices[event.index];
      if (!voice || !Number.isFinite(event.freq) || !Number.isFinite(event.velocity)) return;
      voice.size = Math.min(1000, Math.max(32, Math.round(this.rate / Math.max(55, event.freq))));
      voice.cursor = 0;
      voice.damping = 0.992 + event.index * 0.0008;
      const amp = Math.min(0.95, Math.max(0.15, event.velocity)) * 0.65;
      let previous = 0;
      for (let i = 0; i < voice.size; i++) {
        let x = this.random;
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        this.random = x >>> 0;
        previous = previous * 0.55 + (this.random / 0xffffffff * 2 - 1) * 0.45;
        voice.data[i] = previous * amp;
      }
    }
  }

  mix(samples: Float32Array, length: number) {
    let active = false;
    for (let j = 0; j < 6; j++) {
      const voice = this.voices[j];
      if (!voice.size) continue;
      active = true;
      let peak = 0;
      for (let i = 0; i < length; i++) {
        const k = voice.cursor;
        const next = k + 1 === voice.size ? 0 : k + 1;
        const value = voice.data[k];
        voice.data[k] = (value + voice.data[next]) * 0.5 * voice.damping;
        voice.cursor = next;
        peak = Math.max(peak, Math.abs(value));
        samples[i] += value;
      }
      if (peak < 0.0004) {
        let k = 0;
        while (k < voice.size && Math.abs(voice.data[k]) < 0.0004) k++;
        if (k === voice.size) voice.size = 0;
      }
    }
    if (!active) return;
    for (let i = 0; i < length; i++) {
      this.filtered += this.tone * (samples[i] - this.filtered);
      samples[i] = this.filtered * this.volume;
    }
  }
}

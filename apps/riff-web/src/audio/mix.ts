export const OUTPUT_LIMIT = 0.95;

export function dbGain(db: number, maximum: number) {
  return 10 ** (Math.max(-60, Math.min(maximum, Number.isFinite(db) ? db : -60)) / 20);
}

export function rampGain(gain: AudioParam, value: number, time: number) {
  if (typeof gain.cancelAndHoldAtTime === "function") {
    gain.cancelAndHoldAtTime(time);
    gain.linearRampToValueAtTime(value, time + 0.035);
  } else {
    gain.cancelScheduledValues(time);
    gain.setTargetAtTime(value, time, 0.012);
  }
}

// Both inputs retain their channel layout. Web Audio centers mono guitar in
// the stereo sum and applies the protection curve independently per channel.
export class MixGraph {
  readonly guitar: GainNode;
  readonly backing: GainNode;
  readonly master: GainNode;
  readonly output: WaveShaperNode;
  private readonly meters: { channels: AnalyserNode[]; buffer: Float32Array<ArrayBuffer> }[];

  readonly context: BaseAudioContext;

  constructor(context: BaseAudioContext) {
    this.context = context;
    this.guitar = context.createGain();
    this.backing = context.createGain();
    this.master = context.createGain();
    this.output = context.createWaveShaper();
    this.master.channelCount = 2;
    this.master.channelCountMode = "explicit";
    this.output.curve = Float32Array.from({ length: 4097 }, (_, i) =>
      Math.max(-OUTPUT_LIMIT, Math.min(OUTPUT_LIMIT, i / 2048 - 1)));
    this.guitar.connect(this.master);
    this.backing.connect(this.master);
    this.master.connect(this.output).connect(context.destination);

    this.meters = [this.guitar, this.backing, this.output].map((source, index) => {
      if (index === 0) {
        const analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
        return { channels: [analyser], buffer: new Float32Array(analyser.fftSize) };
      }
      const split = context.createChannelSplitter(2);
      source.connect(split);
      const channels = [0, 1].map((channel) => {
        const analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        split.connect(analyser, channel);
        return analyser;
      });
      return { channels, buffer: new Float32Array(channels[0].fftSize) };
    });
  }

  level(channel: number) {
    const { channels, buffer } = this.meters[channel];
    let peak = 0;
    for (const meter of channels) {
      meter.getFloatTimeDomainData(buffer);
      for (const sample of buffer) peak = Math.max(peak, Math.abs(sample));
    }
    return Number.isFinite(peak) ? peak : 0;
  }
}

export class StudioMix {
  private graph?: MixGraph;
  private backingDb = -14;
  private masterDb = -3;
  private backingMuted = false;
  private emergency = false;

  get active() { return Boolean(this.graph); }
  get muted() { return this.emergency; }

  start() {
    if (this.graph) return this.graph;
    const preferred = new AudioContext({ latencyHint: "interactive" });
    const supported = preferred.sampleRate === 44_100 || preferred.sampleRate === 48_000;
    if (!supported) void preferred.close().catch(() => {});
    const context = supported ? preferred : new AudioContext({ latencyHint: "interactive", sampleRate: 48_000 });
    this.graph = new MixGraph(context);
    this.graph.backing.gain.value = this.backingMuted ? 0 : dbGain(this.backingDb, -6);
    this.graph.master.gain.value = this.emergency ? 0 : dbGain(this.masterDb, 0);
    return this.graph;
  }

  setBacking(db: number, muted: boolean) {
    this.backingDb = db;
    this.backingMuted = muted;
    if (this.graph) {
      rampGain(this.graph.backing.gain, muted ? 0 : dbGain(db, -6), this.graph.context.currentTime);
    }
  }

  setMaster(db: number) {
    this.masterDb = db;
    if (this.graph && !this.emergency) {
      rampGain(this.graph.master.gain, dbGain(db, 0), this.graph.context.currentTime);
    }
  }

  emergencyMute(muted: boolean) {
    this.emergency = muted;
    if (!this.graph) return;
    const { gain } = this.graph.master;
    const now = this.graph.context.currentTime;
    if (muted) {
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(0, now);
    } else {
      rampGain(gain, dbGain(this.masterDb, 0), now);
    }
  }

  level(channel: number) { return this.graph?.level(channel) ?? 0; }

  close() {
    const graph = this.graph;
    this.graph = undefined;
    if (graph) void (graph.context as AudioContext).close().catch(() => {});
  }
}

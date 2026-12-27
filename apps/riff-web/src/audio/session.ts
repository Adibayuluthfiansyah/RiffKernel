import { dbGain, rampGain } from "./mix.ts";
import { demo } from "./demo.ts";
import { mergeControl, type Control, type Report, type Setup, type Strings } from "./protocol.ts";
import type { Stage } from "../wasm/engine.ts";

export type Input = { mode: "pluck" } | { mode: "demo"; loop?: boolean } | { mode: "guitar"; url: string; loop: boolean } |
  { mode: "file"; file: File; loop: boolean } |
  { mode: "live"; device: string };
export type Levels = Extract<Report, { type: "levels" }>;

export function compatible() {
  return isSecureContext && typeof AudioContext !== "undefined" && typeof AudioWorkletNode !== "undefined"
    && typeof WebAssembly !== "undefined";
}

export type EngineAssets = { loadModule: () => Promise<WebAssembly.Module>; workletUrl: string };
type SessionOptions = {
  strings?: boolean;
  keepDemoPlaying?: boolean;
  input: Input;
  stages: Stage[];
  levels: (event: Levels) => void;
  fault: (message: string) => void;
  changed: () => void;
  assets: EngineAssets;
  shared?: { context: AudioContext; guitar: AudioNode };
};

export class Session {
  private readonly options: SessionOptions;
  private readonly context: AudioContext;
  private readonly monitor: GainNode;
  private readonly trim?: GainNode;
  private worklet?: AudioWorkletNode;
  private source?: AudioBufferSourceNode;
  private stream?: MediaStream;
  private buffer?: AudioBuffer;
  private demoFetch?: AbortController;
  private liveNode?: MediaStreamAudioSourceNode;
  private ready = false;
  private closed = false;
  private armed = false;
  private interrupted = false;
  private awaitingAck = false;
  private pending?: Control;
  private awaitingReady?: (error: Error) => void;
  private offset = 0;
  private startedAt = 0;
  private master = -24;
  private readonly deviceChange = () => this.interrupt("Audio devices changed. Stop and start again to confirm routing.");
  private readonly endTrack = () => this.interrupt("The input device stopped. Stop and start to choose another input.");

  constructor(options: SessionOptions) {
    this.options = options;
    if (!compatible()) throw new Error("Use a browser with AudioWorklet and WebAssembly over HTTPS or localhost.");
    if (options.shared) {
      this.context = options.shared.context;
      this.trim = this.context.createGain();
      this.context.addEventListener("statechange", this.stateChanged);
    } else {
      const preferred = new AudioContext({ latencyHint: "interactive" });
      if (preferred.sampleRate !== 44100 && preferred.sampleRate !== 48000) {
        void preferred.close().catch(() => {});
        this.context = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 });
      } else {
        this.context = preferred;
      }
      this.context.onstatechange = this.stateChanged;
    }
    this.monitor = this.context.createGain();
    this.monitor.gain.value = 0;
    this.monitor.connect(options.shared?.guitar ?? this.context.destination);
  }

  private readonly stateChanged = () => {
    if (this.ready && this.context.state !== "running") {
      this.interrupt("Audio was interrupted. Stop and start again before enabling monitoring.");
    }
  };

  setInputTrim(db: number) {
    if (this.trim) rampGain(this.trim.gain, dbGain(db, 12), this.context.currentTime);
  }

  get input() { return this.options.input; }
  get rate() { return this.context.sampleRate; }
  get monitoring() { return this.armed; }
  get playing() { return Boolean(this.source); }
  get usable() { return this.ready && !this.closed && !this.interrupted; }
  get canConfigure() { return this.usable && !this.awaitingAck && !this.pending; }

  async start() {
    // Call start directly from the user's gesture. Both permission and resume
    // start before awaiting any generated asset or decoding work.
    const running = this.context.resume();
    const source = this.openInput();
    const [module] = await Promise.all([
      this.options.assets.loadModule(), source, running, this.context.audioWorklet.addModule(this.options.assets.workletUrl),
    ]);
    if (this.closed) return;
    if (this.context.state !== "running") throw new Error("The browser did not activate the audio context.");
    const setup: Setup = { module, stages: this.options.stages, strings: this.options.strings };
    const node = new AudioWorkletNode(this.context, "riff-processor", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: "explicit",
      channelInterpretation: "discrete",
      processorOptions: setup,
    });
    this.worklet = node;
    node.connect(this.monitor);
    this.trim?.connect(node);
    node.onprocessorerror = () => this.interrupt("AudioWorklet stopped unexpectedly. Monitoring was muted.");
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.awaitingReady?.(new Error("AudioWorklet did not become ready.")), 5000);
      this.awaitingReady = (error) => {
        clearTimeout(timer);
        this.awaitingReady = undefined;
        reject(error);
      };
      node.port.onmessage = ({ data }: MessageEvent<Report>) => {
        if (data.type === "ready") {
          clearTimeout(timer);
          this.awaitingReady = undefined;
          resolve();
        } else if (data.type === "error") {
          this.interrupt(data.message);
        } else if (data.type === "ack") {
          this.awaitingAck = false;
          this.flush();
          this.options.changed();
        } else if (data.type === "levels" && this.usable) {
          this.options.levels(data);
        }
      };
    });
    if (this.closed) return;
    this.ready = true;
    if (this.stream) {
      const track = this.stream.getAudioTracks()[0];
      if (track.readyState !== "live") throw new Error("The selected audio input ended during setup.");
      track.addEventListener("ended", this.endTrack);
      track.addEventListener("mute", this.endTrack);
      navigator.mediaDevices.addEventListener("devicechange", this.deviceChange);
      this.context.addEventListener("sinkchange", this.deviceChange);
      this.liveNode = this.context.createMediaStreamSource(this.stream);
      this.liveNode.connect(this.trim ?? node);
    } else {
      this.play();
    }
  }

  private async openInput() {
    if (this.input.mode === "pluck") return;
    if (this.input.mode === "demo") {
      this.buffer = demo(this.context);
    } else if (this.input.mode === "guitar") {
      this.demoFetch = new AbortController();
      try {
        const response = await fetch(this.input.url, { signal: this.demoFetch.signal });
        if (!response.ok) throw new Error("The guitar demo is unavailable.");
        await this.decodeInput(await response.arrayBuffer());
      } catch (cause) {
        throw new Error("Could not load the guitar demo. Reconnect and try again, or choose Synthetic demo.", { cause });
      } finally {
        this.demoFetch = undefined;
      }
    } else if (this.input.mode === "file") {
      const { file } = this.input;
      if (!file.size || file.size > 32 * 1024 * 1024) {
        throw new Error("Choose a nonempty audio file no larger than 32 MiB.");
      }
      await this.decodeInput(await file.arrayBuffer());
    } else {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Audio capture is unavailable in this browser session.");
      const caps = navigator.mediaDevices.getSupportedConstraints();
      const audio: MediaTrackConstraints = {
        ...(caps.echoCancellation ? { echoCancellation: false } : {}),
        ...(caps.autoGainControl ? { autoGainControl: false } : {}),
        ...(caps.noiseSuppression ? { noiseSuppression: false } : {}),
        ...(this.input.device ? { deviceId: { exact: this.input.device } } : {}),
      };
      const stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
      if (this.closed) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      if (!stream.getAudioTracks()[0]) throw new Error("The selected device has no audio track.");
    }
  }

  private async decodeInput(bytes: ArrayBuffer) {
    if (this.closed) return;
    let buffer: AudioBuffer;
    try {
      buffer = await this.context.decodeAudioData(bytes);
    } catch {
      throw new Error("This browser could not decode the selected audio file.");
    }
    if (this.closed) return;
    if (buffer.duration > 180) throw new Error("Choose an audio file of three minutes or less.");
    if (buffer.length * buffer.numberOfChannels * 4 > 96 * 1024 * 1024) {
      throw new Error("Decoded audio is too large. Try a shorter mono or stereo file.");
    }
    this.buffer = buffer;
  }

  settings() {
    return this.stream?.getAudioTracks()[0]?.getSettings();
  }

  setLoop(enabled: boolean) {
    if (this.input.mode === "live" || this.input.mode === "pluck") return;
    this.input.loop = enabled;
    if (!this.source || !this.buffer) return;
    if (this.source.loop && !enabled) {
      const now = this.context.currentTime;
      this.offset = (this.offset + now - this.startedAt) % this.buffer.duration;
      this.startedAt = now;
    }
    this.source.loop = enabled;
  }

  play() {
    if (!this.usable || !this.buffer || !this.worklet || this.source) return;
    const node = this.context.createBufferSource();
    node.buffer = this.buffer;
    node.loop = this.input.mode !== "live" && this.input.mode !== "pluck" && (this.input.loop ?? true);
    node.connect(this.trim ?? this.worklet);
    node.onended = () => {
      if (this.source !== node) return;
      node.disconnect();
      this.source = undefined;
      this.offset = 0;
      this.mute();
      this.options.fault("Playback ended. Select Play to listen again.");
    };
    node.start(0, this.offset);
    this.startedAt = this.context.currentTime;
    this.source = node;
  }

  pause() {
    if (!this.source || !this.buffer) return;
    const elapsed = this.offset + this.context.currentTime - this.startedAt;
    this.offset = this.source.loop ? elapsed % this.buffer.duration : Math.min(elapsed, this.buffer.duration);
    this.mute();
    this.stopSource();
  }

  private stopSource() {
    const node = this.source;
    this.source = undefined;
    if (!node) return;
    node.onended = null;
    node.stop();
    node.disconnect();
  }

  strings(message: Strings) {
    if (!this.options.strings || !this.usable || this.input.mode === "live") return;
    if (message.type !== "pluck" || this.armed) this.worklet?.port.postMessage(message);
  }

  update(control: Control) {
    if (!this.usable) return;
    if (control.stages && (!this.options.keepDemoPlaying || this.input.mode === "live")) this.mute();
    this.pending = mergeControl(this.pending, control);
    this.flush();
  }

  private flush() {
    if (!this.worklet || !this.pending || this.awaitingAck || !this.usable) return;
    this.awaitingAck = true;
    this.worklet.port.postMessage(this.pending);
    this.pending = undefined;
  }

  mute() {
    this.strings({ type: "damp" });
    this.armed = false;
    const now = this.context.currentTime;
    this.monitor.gain.cancelScheduledValues(now);
    this.monitor.gain.setValueAtTime(0, now);
  }

  enable() {
    if (!this.canConfigure || this.context.state !== "running" ||
      (this.input.mode !== "live" && this.input.mode !== "pluck" && !this.source)) return;
    this.armed = true;
    this.setMaster(this.master);
  }

  setMaster(db: number) {
    this.master = Math.max(-60, Math.min(-6, Number.isFinite(db) ? db : -60));
    if (!this.armed) return;
    const now = this.context.currentTime;
    rampGain(this.monitor.gain, dbGain(this.master, -6), now);
  }

  private interrupt(message: string) {
    if (this.closed || this.interrupted) return;
    this.interrupted = true;
    this.mute();
    if (this.awaitingReady) this.awaitingReady(new Error(message));
    else this.options.fault(message);
  }

  close() {
    if (this.closed) return;
    this.mute();
    this.closed = true;
    this.demoFetch?.abort();
    this.awaitingReady?.(new Error("Audio session stopped."));
    this.stopSource();
    this.worklet?.disconnect();
    this.worklet?.port.close();
    this.liveNode?.disconnect();
    this.monitor.disconnect();
    this.trim?.disconnect();
    this.buffer = undefined;
    if (this.stream) {
      navigator.mediaDevices.removeEventListener("devicechange", this.deviceChange);
      this.context.removeEventListener("sinkchange", this.deviceChange);
      for (const track of this.stream.getTracks()) {
        track.removeEventListener("ended", this.endTrack);
        track.removeEventListener("mute", this.endTrack);
        track.stop();
      }
    }
    if (this.options.shared) {
      this.context.removeEventListener("statechange", this.stateChanged);
    } else {
      this.context.onstatechange = null;
      void this.context.close().catch(() => {});
    }
  }
}

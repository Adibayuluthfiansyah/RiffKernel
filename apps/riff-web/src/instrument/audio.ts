import { engineAssets } from "../audio/assets.ts";
import { StudioMix } from "../audio/mix.ts";
import { Session, type Input, type Levels } from "../audio/session.ts";
import { planUpdate, type Instance } from "../studio/rig.ts";

const clips = import.meta.glob<string>("../audio/guitar/*.wav", { eager: true, query: "?url", import: "default" });
type Mode = "synthetic" | "pluck" | "file" | "guitar" | "live";
type Request = {
  mode: Mode;
  clipId?: string;
  device?: string;
  file?: File;
  stages: Instance[];
  armMonitoring?: boolean;
};
type Events = {
  onState: () => void;
  onLevels: (report: Levels) => void;
  onInterrupt: () => void;
  onFault: (message: string) => void;
};

export class InstrumentAudio {
  readonly mix = new StudioMix();
  private readonly events: Events;
  private session?: Session;
  private stages: Instance[] = [];
  private firstPluck?: Promise<boolean>;
  private clipId = "guitar-rhythm.wav";
  private loop = true;
  private trim = 0;
  private guitarDb = -14;
  private volume = 0.88;
  private tone = 0.72;
  private resumeAudible = false;
  private pendingArm = false;
  sourceMode: Mode = "guitar";
  starting = false;

  constructor(events: Events) { this.events = events; }

  get arming() { return this.pendingArm; }
  get running() { return Boolean(this.session?.usable); }
  get playing() { return Boolean(this.session?.playing); }
  get monitoring() { return Boolean(this.session?.monitoring); }
  get emergencyMuted() { return this.mix.muted; }
  get live() { return this.sourceMode === "live" && Boolean(this.session); }
  get device() { return this.session?.settings(); }

  getState() {
    return {
      running: this.running, monitoring: this.monitoring, playing: this.playing,
      emergencyMuted: this.emergencyMuted, sourceMode: this.sourceMode,
      clipId: this.clipId, sampleRate: this.session?.rate,
      paused: this.resumeAudible && !this.playing,
    };
  }

  connectTrack(element: HTMLMediaElement, backing: boolean) {
    const graph = this.mix.start();
    const source = (graph.context as AudioContext).createMediaElementSource(element);
    source.connect(backing ? graph.backing : graph.master);
    return source;
  }

  private input(request: Request): Input {
    const loop = this.loop;
    switch (request.mode) {
      case "pluck": return { mode: "pluck" };
      case "live": return { mode: "live", device: request.device ?? "" };
      case "synthetic": return { mode: "demo", loop };
      case "file":
        if (!request.file) throw new Error("Choose an audio file first.");
        return { mode: "file", file: request.file, loop };
      case "guitar": {
        const url = clips["../audio/guitar/" + this.clipId];
        if (!url) throw new Error("Choose a guitar recording.");
        return { mode: "guitar", url, loop };
      }
    }
  }

  async start(request: Request) {
    if (this.emergencyMuted || this.live) return false;
    this.stop();
    this.starting = true;
    this.sourceMode = request.mode;
    this.clipId = request.clipId ?? this.clipId;
    this.stages = request.stages;
    const initial = this.stages;
    let next: Session | undefined;
    try {
      const input = this.input(request);
      const graph = this.mix.start();
      next = new Session({
        input, stages: initial, assets: engineAssets, strings: true, keepDemoPlaying: true,
        shared: { context: graph.context as AudioContext, guitar: graph.guitar },
        levels: this.events.onLevels,
        changed: () => {
          if (this.session === next && this.pendingArm && next?.canConfigure) this.enableMonitoring();
        },
        fault: message => {
          if (this.session !== next) return;
          if (!next?.usable) {
            this.events.onInterrupt();
            this.stop();
          }
          this.events.onState();
          this.events.onFault(message);
        },
      });
      this.session = next;
      next.setMaster(this.guitarDb);
      next.setInputTrim(this.trim);
      this.events.onState();
      await next.start();
      if (this.session !== next || !next.usable || this.emergencyMuted) return false;
      const changes = planUpdate(initial, this.stages);
      if (changes) next.update(changes);
      this.setGuitarControls({});
      if (request.armMonitoring && input.mode !== "live") this.enableMonitoring();
      return true;
    } catch (error) {
      if (this.session === next) {
        this.stop();
        this.events.onFault(error instanceof Error ? error.message : "Could not start audio.");
      }
      return false;
    } finally {
      if (this.session === next) {
        this.starting = false;
        this.events.onState();
      }
    }
  }

  updateStages(stages: Instance[]) {
    const change = planUpdate(this.stages, stages);
    this.stages = stages;
    if (!change || !this.running) return;
    const disarm = change.stages && this.live;
    if (disarm) this.muteMonitoring();
    this.session?.update(change);
    if (disarm) this.events.onFault("Rig changed. Check levels before enabling monitoring again.");
  }

  prepareStrings(stages: Instance[]) {
    if (this.live || this.emergencyMuted) return Promise.resolve(false);
    if (this.monitoring) return Promise.resolve(true);
    if (!this.firstPluck) {
      const pending = this.start({ mode: "pluck", stages, armMonitoring: true });
      this.firstPluck = pending;
      void pending.finally(() => { if (this.firstPluck === pending) this.firstPluck = undefined; });
    }
    return this.firstPluck;
  }

  async pluckString({ index, freq, velocity, stages }: { index: number; freq: number; velocity: number; stages: Instance[] }) {
    if (await this.prepareStrings(stages) && this.monitoring && !this.emergencyMuted) {
      this.session?.strings({ type: "pluck", index, freq, velocity });
    }
  }

  setGuitarControls({volume, tone}: {volume?: number; tone?: number}) {
    this.volume = volume ?? this.volume;
    this.tone = tone ?? this.tone;
    this.session?.strings({ type: "guitarControls", volume: this.volume, tone: this.tone });
  }
  setMasterDb(value: number) { this.mix.setMaster(value); }
  setGuitarDb(value: number) { this.guitarDb = value; this.session?.setMaster(value); }
  setInputTrimDb(value: number) { this.trim = value; this.session?.setInputTrim(value); }
  setLoop(value: boolean) { this.loop = value; this.session?.setLoop(value); }

  togglePlay() {
    if (!this.running || this.emergencyMuted || this.live) return;
    if (this.playing) {
      this.resumeAudible = this.monitoring;
      this.pendingArm = false;
      this.session?.pause();
    } else {
      this.session?.play();
      if (this.resumeAudible) this.enableMonitoring();
      this.resumeAudible = false;
    }
    this.events.onState();
  }

  enableMonitoring() {
    if (!this.running || this.emergencyMuted) return;
    this.pendingArm = !this.session?.canConfigure;
    if (!this.pendingArm) this.session?.enable();
    this.events.onState();
  }

  muteMonitoring() {
    this.pendingArm = this.resumeAudible = false;
    this.session?.mute();
    this.events.onState();
  }

  cancelPendingStart() { if (this.starting) this.stop(); }
  triggerEmergencyMute() {
    this.mix.emergencyMute(true);
    this.cancelPendingStart();
    this.muteMonitoring();
  }
  restoreMaster() {
    this.muteMonitoring();
    this.mix.emergencyMute(false);
    this.events.onState();
  }
  stop() {
    const current = this.session;
    this.session = undefined;
    this.firstPluck = undefined;
    this.pendingArm = this.resumeAudible = this.starting = false;
    current?.close();
    this.events.onState();
  }
}

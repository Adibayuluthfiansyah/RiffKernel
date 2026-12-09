import { CAPACITY, Dsp } from "../wasm/engine.ts";
import type { Control, Report, Setup } from "../audio/protocol.ts";

declare const sampleRate: number;
declare function registerProcessor(name: string, processor: typeof RiffProcessor): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}

class RiffProcessor extends AudioWorkletProcessor {
  private dsp?: Dsp;
  private inputPeak = 0;
  private outputPeak = 0;
  private count = 0;
  private processed = 0;
  private fault = false;

  constructor({ processorOptions }: { processorOptions: Setup }) {
    super();
    try {
      this.dsp = new Dsp(processorOptions.module, sampleRate, CAPACITY);
      this.dsp.configure(processorOptions.stages);
      this.port.onmessage = ({ data }: MessageEvent<Control>) => this.update(data);
      this.send({ type: "ready" });
    } catch (error) {
      this.fail(String(error));
    }
  }

  private update(control: Control) {
    if (!this.dsp || this.fault) return;
    try {
      if (control.stages) this.dsp.configure(control.stages);
      if (control.gain !== undefined) this.dsp.gain(0, control.gain);
      if (control.drive !== undefined) this.dsp.gain(2, control.drive);
      if (control.bypass) {
        for (let index = 0; index < 4; index++) {
          this.dsp.bypass(index, control.bypass[index]);
        }
      }
      if (control.edits) {
        const entries = Object.entries(control.edits);
        if (entries.length > 16) throw new Error("Too many effect updates.");
        for (const [key, edit] of entries) {
          const index = Number(key);
          if (!Number.isInteger(index) || index < 0 || index >= 16) throw new Error("Invalid effect index.");
          if (edit.parameters) this.dsp.parameters(index, edit.parameters.kind, edit.parameters.values);
          if (edit.value !== undefined) this.dsp.gain(index, edit.value);
          if (edit.bypass !== undefined) this.dsp.bypass(index, edit.bypass);
        }
      }
      this.send({ type: "ack" });
    } catch (error) {
      this.fail(String(error));
    }
  }

  private send(report: Report) {
    this.port.postMessage(report);
  }

  private fail(message: string) {
    if (this.fault) return;
    this.fault = true;
    this.send({ type: "error", message });
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    const input = inputs[0]?.[0];
    const output = outputs[0]?.[0];
    if (!output) return true;
    const dsp = this.dsp;
    if (!dsp || this.fault || !input) {
      output.fill(0);
      return true;
    }

    const length = output.length;
    if (input.length !== length || length > CAPACITY || !dsp.stable()) {
      output.fill(0);
      this.fail("Audio block or DSP memory changed unexpectedly.");
      return true;
    }

    for (let index = 0; index < length; index++) {
      const sample = input[index];
      if (Number.isFinite(sample)) {
        dsp.samples[index] = sample;
        this.inputPeak = Math.max(this.inputPeak, Math.abs(sample));
      } else {
        dsp.samples[index] = 0;
      }
    }

    let status: number;
    try {
      status = dsp.exports.rk_process(length);
    } catch {
      status = 1;
    }
    if (status !== 0 || !dsp.stable()) {
      output.fill(0);
      this.fail("DSP processing stopped. Monitoring was muted.");
      return true;
    }

    for (let index = 0; index < length; index++) {
      const sample = dsp.samples[index];
      const bounded = Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
      output[index] = bounded;
      this.outputPeak = Math.max(this.outputPeak, Math.abs(bounded));
    }

    this.count += length;
    this.processed += length;
    if (this.count >= sampleRate / 12) {
      this.send({
        type: "levels", input: this.inputPeak, output: this.outputPeak,
        frames: this.processed, quantum: length,
      });
      this.count = this.inputPeak = this.outputPeak = 0;
    }
    return true;
  }
}

registerProcessor("riff-processor", RiffProcessor);

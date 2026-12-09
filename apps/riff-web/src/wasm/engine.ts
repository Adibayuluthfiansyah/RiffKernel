export const CAPACITY = 4096;

export type Stage = { kind: number; value: number; extra?: number[]; bypass: boolean };

type Exports = {
  memory: WebAssembly.Memory;
  rk_init(rate: number, capacity: number): number;
  rk_buffer(): number;
  rk_prepare_clear(): void;
  rk_prepare_add(kind: number, value: number, bypass: number): number;
  rk_prepare_tone(kind: number, bypass: number, count: number, ...values: number[]): number;
  rk_set_tone(index: number, kind: number, count: number, ...values: number[]): number;
  rk_prepare_commit(): number;
  rk_set_gain(index: number, value: number): number;
  rk_set_bypass(index: number, bypass: number): number;
  rk_reset(): number;
  rk_process(frames: number): number;
};

function check(status: number, operation: string) {
  if (status !== 0) throw new Error(`DSP ${operation} failed (code ${status}).`);
}

export class Dsp {
  readonly exports: Exports;
  samples: Float32Array<ArrayBufferLike>;
  private readonly address: number;
  readonly capacity: number;

  constructor(module: WebAssembly.Module, rate: number, capacity: number) {
    this.capacity = capacity;
    this.exports = new WebAssembly.Instance(module).exports as unknown as Exports;
    check(this.exports.rk_init(rate, capacity), "initialization");
    this.address = this.exports.rk_buffer();
    this.samples = this.view();
  }

  configure(stages: readonly Stage[]) {
    this.exports.rk_prepare_clear();
    for (const { kind, value, extra, bypass } of stages) {
      const values = [value, ...extra ?? []];
      check(this.exports.rk_prepare_tone(kind, Number(bypass), values.length, ...padded(values)), "stage validation");
    }
    check(this.exports.rk_prepare_commit(), "configuration");
    if (!this.stable()) this.samples = this.view();
  }

  gain(index: number, value: number) {
    check(this.exports.rk_set_gain(index, value), "gain update");
  }

  parameters(index: number, kind: number, values: number[]) {
    check(this.exports.rk_set_tone(index, kind, values.length, ...padded(values)), "parameter update");
  }

  bypass(index: number, value: boolean) {
    check(this.exports.rk_set_bypass(index, Number(value)), "bypass update");
  }

  stable() {
    return this.samples.buffer === this.exports.memory.buffer;
  }

  private view() {
    return new Float32Array(this.exports.memory.buffer, this.address, this.capacity);
  }
}

function padded(values: number[]) {
  if (values.length > 6) throw new Error("Too many DSP parameters.");
  return [...values, ...Array<number>(6 - values.length).fill(0)];
}

export function demo(context: AudioContext) {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, rate * 4, rate);
  const samples = buffer.getChannelData(0);
  const notes = [82, 98, 110, 123];
  const part = rate / 2;
  for (let index = 0; index < samples.length; index++) {
    const phase = (index % part) / rate;
    const pitch = notes[Math.floor(index / part) % notes.length];
    const radians = 2 * Math.PI * pitch * phase;
    const envelope = Math.min(1, phase / 0.007) * Math.exp(-5 * phase) * Math.min(1, (0.5 - phase) / 0.02);
    samples[index] = envelope * (0.28 * Math.sin(radians) + 0.12 * Math.sin(3 * radians) +
      0.055 * Math.sin(7 * radians) + 0.025 * Math.sin(19 * radians));
  }
  return buffer;
}

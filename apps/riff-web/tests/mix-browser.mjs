// Numerical reference for the isolated production mixer in a real Web Audio renderer.
export async function measureMix(MixGraph) {
  const rate = 48000;
  const frames = 512;
  const run = async (guitarGain, backingGain, masterGain, overload = false) => {
    const context = new OfflineAudioContext(2, frames, rate);
    const graph = new MixGraph(context);
    graph.guitar.gain.value = guitarGain;
    graph.backing.gain.value = backingGain;
    graph.master.gain.value = masterGain;
    const mono = context.createBuffer(1, frames, rate);
    const stereo = context.createBuffer(2, frames, rate);
    for (let i = 0; i < frames; i++) {
      mono.getChannelData(0)[i] = overload ? 0.8 : Math.sin(i * Math.PI / 32) * 0.12;
      stereo.getChannelData(0)[i] = overload ? 0.8 : Math.sin(i * Math.PI / 11) * 0.25;
      stereo.getChannelData(1)[i] = overload ? -0.8 : Math.cos(i * Math.PI / 7) * 0.2;
    }
    const play = (buffer, destination) => {
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.connect(destination);
      node.start();
    };
    const guitar = mono.getChannelData(0).slice();
    const expectedBacking = [stereo.getChannelData(0).slice(), stereo.getChannelData(1).slice()];
    play(mono, graph.guitar);
    play(stereo, graph.backing);
    const output = await context.startRendering();
    let error = 0;
    let peak = 0;
    for (let ch = 0; ch < 2; ch++) {
      const processed = output.getChannelData(ch);
      const backing = expectedBacking[ch];
      for (let i = 0; i < frames; i++) {
        const expected = Math.max(-.95, Math.min(.95, (guitar[i] * guitarGain + backing[i] * backingGain) * masterGain));
        error = Math.max(error, Math.abs(processed[i] - expected));
        peak = Math.max(peak, Math.abs(processed[i]));
      }
    }
    return { error, peak };
  };
  return Object.fromEntries(await Promise.all(Object.entries({
    independent: [0.5, 0.6, 0.8],
    backingOnly: [0, 0.6, 1],
    guitarOnly: [0.5, 0, 1],
    masterMute: [1, 1, 0],
    overloaded: [1, 1, 1, true],
  }).map(async ([name, args]) => [name, await run(...args)])));
}

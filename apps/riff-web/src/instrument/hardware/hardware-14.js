import { HARDWARE_SPECS } from "../materials/hardware-v2.js";
export const HARDWARE_PROFILES = {
  "riffkernel.gain": {
    title: "INLINE GAIN", form: "utility", knobStyle: "cnc",
    led: "slit",
  },
  "riffkernel.high_pass": {
    title: "HIGH-PASS", form: "utility", knobStyle: "cnc",
    led: "slit",
  },
  "riffkernel.low_pass": {
    title: "LOW-PASS", form: "utility", knobStyle: "cnc",
    led: "slit",
  },
  "riffkernel.soft_clip": {
    title: "SOFT CLIP", form: "utility", knobStyle: "forged",
    led: "slit",
  },
  "riffkernel.noise_gate": {
    title: "NOISE GATE", form: "utility", knobStyle: "cnc",
    led: "slit",
  },
  "riffkernel.compressor": {
    title: "STUDIO COMP", form: "rack", knobStyle: "cnc",
    led: "slit",
  },
  "riffkernel.three_band_eq": {
    title: "3-BAND EQ", form: "rack", knobStyle: "cnc",
    led: "slit",
  },
  "riffkernel.cabinet": {
    title: "2×12 CABINET", form: "rack", knobStyle: "forged",
    led: "jewel",
    hasGrille: true,
  },
  "riffkernel.overdrive": {
    title: "OVERDRIVE", form: "stomp", knobStyle: "forged",
    led: "jewel",
  },
  "riffkernel.distortion": {
    title: "DISTORTION", form: "stomp", knobStyle: "forged",
    led: "jewel",
  },
  "riffkernel.chorus": {
    title: "CHORUS", form: "stomp", knobStyle: "cnc",
    led: "jewel",
  },
  "riffkernel.delay": {
    title: "PRECISION DELAY", form: "stomp", knobStyle: "cnc",
    led: "slit",
  },
  "riffkernel.reverb": {
    title: "ROOM REVERB", form: "stomp", knobStyle: "brass",
    led: "jewel",
  },
  "riffkernel.amp": {
    title: "MULTI-VOICE HEAD", form: "amp", knobStyle: "forged",
    led: "jewel",
  },
};

const contours = {
  gain:"M1 15L63 1",
  high_pass:"M1 15H15Q21 15 25 8T35 2H63",
  low_pass:"M1 2H29Q35 2 39 9T49 15H63",
  soft_clip:"M1 13H17Q27 13 32 8T47 3H63",
  noise_gate:"M1 15H26V2H63",
  compressor:"M1 15L27 5L63 1",
  three_band_eq:"M1 9H9Q14 9 17 3T25 8T33 12T45 8T55 9H63",
  overdrive:"M1 14Q12 14 16 8T32 2Q44 2 48 8T63 14",
  distortion:"M1 14H14L16 2H31L33 14H48L50 2H63",
  chorus:"M1 8Q8 -5 16 8T32 8T48 8T63 8M1 12Q8 0 16 12T32 12T48 12T63 12",
  delay:"M2 15V1M14 15V4M26 15V7M38 15V9M50 15V11M62 15V13",
  reverb:"M1 15L4 1L7 15L10 2L13 15L16 5L20 15L23 7L27 15L31 8L36 15L41 10L46 15L51 12L56 15L63 14"
};
for (const [id,profile] of Object.entries(HARDWARE_PROFILES)) {
  const spec = HARDWARE_SPECS[id];
  profile.curve = contours[id.split(".")[1]];
  profile.code = spec.code;
  profile.accent = spec.accent;
  profile.finish = "linear-gradient(158deg," + spec.bodyColor + ",#101012 110%)";
}

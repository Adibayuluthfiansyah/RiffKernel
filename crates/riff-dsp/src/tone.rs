use crate::{EffectId, ToneSettings, processor::Ramp};
use std::f32::consts::{PI, TAU};

const CAB_TAPS: usize = 64;
const SHAPER_TAPS: usize = 49;

pub(crate) struct Tone {
    id: EffectId,
    rate: f32,
    controls: [Ramp; 6],
    poles: [Pole; 3],
    clip: Option<Oversampled>,
    cabinet: Option<[f32; CAB_TAPS]>,
    line: Line,
    envelope: f32,
    gain: f32,
    phase: f32,
}

impl Tone {
    pub(crate) fn new(settings: ToneSettings, rate: u32) -> Self {
        use EffectId::*;
        let id = settings.id;
        let rate = rate as f32;
        let length = match id {
            Cabinet => CAB_TAPS,
            Delay => (rate * 0.9).ceil() as usize + 2,
            Reverb => (rate * 0.061).ceil() as usize + 2,
            Chorus => (rate * 0.025).ceil() as usize + 2,
            _ => 0,
        };
        Self {
            id,
            rate,
            controls: Self::coefficients(settings, rate).map(Ramp::new),
            poles: [
                Pole::new(250.0, rate),
                Pole::new(2200.0, rate),
                Pole::new(3600.0, rate),
            ],
            clip: matches!(id, Amp | Overdrive | Distortion).then(Oversampled::new),
            cabinet: (id == Cabinet).then(|| cabinet_response(rate)),
            line: Line {
                samples: vec![0.0; length],
                pos: 0,
            },
            envelope: 0.0,
            gain: if id == Compressor { 1.0 } else { 0.0 },
            phase: 0.0,
        }
    }

    pub(crate) fn set(&mut self, settings: ToneSettings) -> bool {
        if self.id != settings.id {
            return false;
        }
        for (control, target) in self
            .controls
            .iter_mut()
            .zip(Self::coefficients(settings, self.rate))
        {
            control.set(target, (self.rate * 0.04) as u32);
        }
        true
    }

    fn coefficients(settings: ToneSettings, rate: f32) -> [f32; 6] {
        use EffectId::*;
        let [a, b, c, d, e, f] = settings.values;
        match settings.id {
            NoiseGate => [db(a), smoothing(b / 1000.0, rate), 0.0, 0.0, 0.0, 0.0],
            Compressor => [db(a), 1.0 - b.recip(), db(c), 0.0, 0.0, 0.0],
            Overdrive | Distortion => [db(a), alpha(b, rate), db(c), 0.0, 0.0, 0.0],
            ThreeBandEq => [db(a), db(b), db(c), 0.0, 0.0, 0.0],
            Amp => [a, db(b), db(c), db(d), db(e), db(f)],
            Cabinet => [a * 0.01, 0.0, 0.0, 0.0, 0.0, 0.0],
            Delay => [a * rate / 1000.0, b * 0.01, c * 0.01, 0.0, 0.0, 0.0],
            Reverb => [a * 0.01, b * 0.01, 0.0, 0.0, 0.0, 0.0],
            Chorus => [a / rate, b * rate / 1000.0, c * 0.01, 0.0, 0.0, 0.0],
            _ => [0.0; 6],
        }
    }

    pub(crate) fn reset(&mut self) {
        self.line.samples.fill(0.0);
        self.line.pos = 0;
        self.poles.iter_mut().for_each(|pole| pole.state = 0.0);
        self.controls.iter_mut().for_each(Ramp::reset);
        if let Some(clip) = &mut self.clip {
            clip.reset();
        }
        self.envelope = 0.0;
        self.gain = if self.id == EffectId::Compressor {
            1.0
        } else {
            0.0
        };
        self.phase = 0.0;
    }

    pub(crate) fn process(&mut self, input: f32) -> f32 {
        use EffectId::*;
        let [a, b, c, d, e, f] = self.controls.each_mut().map(Ramp::next);
        // Internal bounds protect feedback, filters and envelope memory from hot input.
        let x = input.clamp(-16.0, 16.0);
        match self.id {
            NoiseGate => {
                self.envelope = x.abs().max(self.envelope * (1.0 - 40.0 / self.rate));
                let threshold = if self.gain > 0.5 { a * 0.7 } else { a };
                let open = self.envelope >= threshold;
                let coefficient = if open { 440.0 / self.rate } else { b };
                self.gain += coefficient * (f32::from(open) - self.gain);
                x * self.gain
            }
            Compressor => {
                let peak = x.abs();
                let coefficient = if peak > self.envelope { 280.0 } else { 14.0 };
                self.envelope += (coefficient / self.rate) * (peak - self.envelope);
                let desired = (a / self.envelope.max(a)).powf(b);
                self.gain += (280.0 / self.rate) * (desired - self.gain);
                x * self.gain * c
            }
            Overdrive | Distortion => {
                let low = self.poles[0].step(x);
                let driven = (x - low * 0.88) * a;
                let hard = self.id == Distortion;
                let wet = self.clip.as_mut().unwrap().step(driven, |v| {
                    if hard {
                        (v * 1.35).clamp(-1.0, 1.0)
                    } else {
                        v.tanh()
                    }
                });
                self.poles[2].step_with(wet, b) * c
            }
            ThreeBandEq => self.eq(x, a, b, c),
            Amp => {
                let thump = self.poles[2].step(x);
                // Continuously blend adjacent voicings so switching mode is bounded.
                let driven = (x - thump * (0.10 + 0.36 * a)) * b;
                let shaped = self.clip.as_mut().unwrap().step(driven, |v| {
                    if a == 0.0 {
                        (v * 0.48).tanh()
                    } else if a == 1.0 {
                        v.tanh()
                    } else if a == 2.0 {
                        (v * 2.8).clamp(-1.15, 1.15).tanh()
                    } else if a < 1.0 {
                        blend((v * 0.48).tanh(), v.tanh(), a)
                    } else {
                        blend(v.tanh(), (v * 2.8).clamp(-1.15, 1.15).tanh(), a - 1.0)
                    }
                });
                self.eq(shaped, c, d, e) * f
            }
            Cabinet => {
                self.line.push(x);
                let wet = self.line.convolve(self.cabinet.as_ref().unwrap());
                blend(x, wet, a)
            }
            Delay => {
                let tail = self.line.read(a);
                self.line.push(x + tail * b);
                blend(x, tail, c)
            }
            Reverb => {
                let taps = (self.line.read(self.rate * 0.029)
                    + self.line.read(self.rate * 0.041)
                    + self.line.read(self.rate * 0.059))
                    / 3.0;
                let tail = self.poles[2].step(taps);
                self.line.push(x + tail * a);
                blend(x, tail, b)
            }
            Chorus => {
                self.phase += a;
                if self.phase >= 1.0 {
                    self.phase -= 1.0;
                }
                let tail = self
                    .line
                    .read(self.rate * 0.014 + b * (self.phase * TAU).sin());
                self.line.push(x);
                blend(x, tail, c)
            }
            _ => x,
        }
    }

    fn eq(&mut self, x: f32, bass: f32, mid: f32, treble: f32) -> f32 {
        let low = self.poles[0].step(x);
        let upper = self.poles[1].step(x);
        x + low * (bass - 1.0) + (upper - low) * (mid - 1.0) + (x - upper) * (treble - 1.0)
    }
}

fn blend(dry: f32, wet: f32, mix: f32) -> f32 {
    dry * (1.0 - mix) + wet * mix
}

fn db(value: f32) -> f32 {
    10.0_f32.powf(value / 20.0)
}
fn alpha(hz: f32, rate: f32) -> f32 {
    1.0 - (-TAU * hz / rate).exp()
}
fn smoothing(seconds: f32, rate: f32) -> f32 {
    1.0 - (-1.0 / (seconds * rate)).exp()
}

struct Pole {
    coefficient: f32,
    state: f32,
}
impl Pole {
    fn new(hz: f32, rate: f32) -> Self {
        Self {
            coefficient: alpha(hz, rate),
            state: 0.0,
        }
    }
    fn step(&mut self, input: f32) -> f32 {
        self.step_with(input, self.coefficient)
    }
    fn step_with(&mut self, input: f32, coefficient: f32) -> f32 {
        self.state += coefficient * (input - self.state);
        self.state
    }
}

struct Line {
    samples: Vec<f32>,
    pos: usize,
}
impl Line {
    fn push(&mut self, input: f32) {
        self.samples[self.pos] = input;
        self.pos += 1;
        if self.pos == self.samples.len() {
            self.pos = 0;
        }
    }
    fn read(&self, distance: f32) -> f32 {
        let whole = distance as usize;
        let len = self.samples.len();
        let first = (self.pos + len - whole) % len;
        let second = if first == 0 { len - 1 } else { first - 1 };
        blend(self.samples[first], self.samples[second], distance.fract())
    }
    fn convolve(&self, impulse: &[f32; CAB_TAPS]) -> f32 {
        let (before, after) = self.samples.split_at(self.pos);
        before
            .iter()
            .rev()
            .chain(after.iter().rev())
            .zip(impulse)
            .map(|(x, h)| x * h)
            .sum()
    }
}

fn cabinet_response(rate: f32) -> [f32; CAB_TAPS] {
    let mut bass = Pole::new(115.0, rate);
    let mut cone = Pole::new(4600.0, rate);
    let mut air = Pole::new(4200.0, rate);
    let mut total = 0.0;
    let mut weights = 0.0;
    let mut tap = [0.0; CAB_TAPS];
    let reflection = (rate * 0.00021).round() as usize;
    for (i, sample) in tap.iter_mut().enumerate() {
        let time = i as f32 / rate;
        let x = if i == 0 {
            1.0
        } else if i == reflection {
            -0.22
        } else {
            0.0
        };
        let hp = x - bass.step(x);
        let rolloff = air.step(cone.step(hp));
        let resonance = (TAU * 930.0 * time).sin() * (-time * 3000.0).exp() * 0.034;
        let weight = 0.5 + 0.5 * (PI * i as f32 / (CAB_TAPS - 1) as f32).cos();
        *sample = (rolloff + resonance) * weight;
        total += *sample;
        weights += weight;
    }
    for (i, sample) in tap.iter_mut().enumerate() {
        let weight = 0.5 + 0.5 * (PI * i as f32 / (CAB_TAPS - 1) as f32).cos();
        *sample -= total / weights * weight;
    }
    tap
}

struct Oversampled {
    taps: [f32; SHAPER_TAPS],
    input: [f32; SHAPER_TAPS.div_ceil(4)],
    output: [f32; SHAPER_TAPS],
    newest: usize,
}

impl Oversampled {
    fn new() -> Self {
        // Windowed sinc at 4× with a transition below base-rate Nyquist.
        let mut taps = std::array::from_fn(|i| {
            let n = i as f32 - (SHAPER_TAPS - 1) as f32 / 2.0;
            let sinc = if n == 0.0 {
                0.21
            } else {
                (PI * 0.21 * n).sin() / (PI * n)
            };
            sinc * (0.5 + 0.5 * (TAU * n / (SHAPER_TAPS - 1) as f32).cos())
        });
        let scale: f32 = taps.iter().sum();
        taps.iter_mut().for_each(|tap| *tap /= scale);
        Self {
            taps,
            input: [0.0; SHAPER_TAPS.div_ceil(4)],
            output: [0.0; SHAPER_TAPS],
            newest: 0,
        }
    }

    fn reset(&mut self) {
        self.input.fill(0.0);
        self.output.fill(0.0);
        self.newest = 0;
    }

    fn step(&mut self, input: f32, shape: impl Fn(f32) -> f32) -> f32 {
        self.input.rotate_right(1);
        self.input[0] = input;
        for phase in 0..4 {
            let value: f32 = self.taps[phase..]
                .iter()
                .step_by(4)
                .zip(self.input)
                .map(|(h, x)| h * x)
                .sum();
            self.newest = if self.newest == 0 {
                SHAPER_TAPS - 1
            } else {
                self.newest - 1
            };
            self.output[self.newest] = shape(value * 4.0);
        }
        let (tail, head) = self.output.split_at(self.newest);
        head.iter()
            .chain(tail)
            .zip(&self.taps)
            .map(|(x, h)| x * h)
            .sum()
    }
}

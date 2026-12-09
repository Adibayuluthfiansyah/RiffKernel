use crate::{Effect, Error, GainDb, MAX_STAGES, ProcessConfig, Stage, tone::Tone};
use std::f64::consts::{FRAC_1_SQRT_2, TAU};

/// Prepared, single-owner serial processor.
///
/// Preparation allocates the stage list. Processing and reset do no allocation or I/O.
/// Gain/drive and dry/wet changes ramp over approximately two milliseconds.
pub struct Chain {
    config: ProcessConfig,
    stages: Vec<PreparedStage>,
}

impl Chain {
    /// Prepare a chain at a fixed rate. Topology changes require preparing a new chain.
    pub fn prepare(config: ProcessConfig, stages: &[Stage]) -> Result<Self, Error> {
        if stages.len() > MAX_STAGES {
            return Err(Error::StageCount(stages.len()));
        }
        let stages = stages
            .iter()
            .map(|stage| PreparedStage {
                processor: Processor::new(stage.effect, config.sample_rate()),
                mix: Ramp::new(if stage.bypass { 0.0 } else { 1.0 }),
            })
            .collect();
        Ok(Self { config, stages })
    }

    /// Return the configuration used for preparation.
    pub const fn config(&self) -> ProcessConfig {
        self.config
    }

    /// Change the gain of a gain stage or the input drive of a soft clip stage.
    ///
    /// Call on the processor owner between blocks. Conversion from dB occurs here.
    pub fn set_gain(&mut self, index: usize, gain: GainDb) -> Result<(), Error> {
        let frames = self.ramp_frames();
        match &mut self.stage(index)?.processor {
            Processor::Gain(ramp) | Processor::SoftClip(ramp) => {
                ramp.set(gain.factor(), frames);
                Ok(())
            }
            _ => Err(Error::NotGainStage(index)),
        }
    }

    /// Update validated parameters on a stage without reallocating its history.
    pub fn set_effect(&mut self, index: usize, effect: Effect) -> Result<(), Error> {
        let rate = self.config.sample_rate();
        let frames = self.ramp_frames();
        let stage = self.stage(index)?;
        match (&mut stage.processor, effect) {
            (Processor::Gain(ramp), Effect::Gain(db))
            | (Processor::SoftClip(ramp), Effect::SoftClip(db)) => ramp.set(db.factor(), frames),
            (Processor::Biquad(filter), Effect::HighPass(hz)) if filter.high_pass => {
                filter.set(rate, hz.0)
            }
            (Processor::Biquad(filter), Effect::LowPass(hz)) if !filter.high_pass => {
                filter.set(rate, hz.0)
            }
            (Processor::Tone(tone), Effect::Tone(settings)) => {
                if !tone.set(settings) {
                    return Err(Error::Parameters);
                }
            }
            _ => return Err(Error::Parameters),
        }
        Ok(())
    }

    /// Ramp an existing stage towards wet or dry on its processor owner.
    ///
    /// A bypassed filter continues updating its state while the dry signal passes through.
    pub fn set_bypass(&mut self, index: usize, bypass: bool) -> Result<(), Error> {
        let frames = self.ramp_frames();
        self.stage(index)?
            .mix
            .set(if bypass { 0.0 } else { 1.0 }, frames);
        Ok(())
    }

    /// Clear filter history and apply the last gain and bypass targets immediately.
    pub fn reset(&mut self) {
        for stage in &mut self.stages {
            stage.mix.reset();
            match &mut stage.processor {
                Processor::Gain(gain) | Processor::SoftClip(gain) => gain.reset(),
                Processor::Biquad(filter) => filter.reset(),
                Processor::Tone(tone) => tone.reset(),
            }
        }
    }

    /// Process mono samples in place, preserving state across valid block sizes.
    ///
    /// Nonfinite input and arithmetic results become silence at the sample boundary.
    /// Finite headroom remains available for later stages. The host owns final output clipping.
    /// An oversized block returns an error without advancing history or modifying samples.
    pub fn process(&mut self, samples: &mut [f32]) -> Result<(), Error> {
        if samples.len() > self.config.max_frames() {
            return Err(Error::BlockTooLong {
                actual: samples.len(),
                maximum: self.config.max_frames(),
            });
        }

        for value in samples.iter_mut() {
            *value = finite(*value);
        }

        for stage in &mut self.stages {
            for value in samples.iter_mut() {
                let dry = *value;
                let wet = finite(stage.processor.process(dry));
                let mix = stage.mix.next();
                *value = if mix == 1.0 {
                    wet
                } else if mix == 0.0 {
                    dry
                } else {
                    finite(dry * (1.0 - mix) + wet * mix)
                };
            }
        }
        Ok(())
    }

    fn stage(&mut self, index: usize) -> Result<&mut PreparedStage, Error> {
        self.stages.get_mut(index).ok_or(Error::StageIndex(index))
    }

    fn ramp_frames(&self) -> u32 {
        self.config.sample_rate().div_ceil(500)
    }
}

fn finite(value: f32) -> f32 {
    if value.is_finite() { value } else { 0.0 }
}

struct PreparedStage {
    processor: Processor,
    mix: Ramp,
}

enum Processor {
    Gain(Ramp),
    Biquad(Biquad),
    SoftClip(Ramp),
    Tone(Box<Tone>),
}

impl Processor {
    fn new(effect: Effect, rate: u32) -> Self {
        match effect {
            Effect::Gain(db) => Self::Gain(Ramp::new(db.factor())),
            Effect::SoftClip(db) => Self::SoftClip(Ramp::new(db.factor())),
            Effect::LowPass(hz) => Self::Biquad(Biquad::new(rate, hz.0, false)),
            Effect::HighPass(hz) => Self::Biquad(Biquad::new(rate, hz.0, true)),
            Effect::Tone(settings) => Self::Tone(Box::new(Tone::new(settings, rate))),
        }
    }

    fn process(&mut self, input: f32) -> f32 {
        match self {
            Self::Gain(gain) => input * gain.next(),
            Self::SoftClip(drive) => (input * drive.next()).tanh(),
            Self::Biquad(filter) => filter.process(input),
            Self::Tone(tone) => tone.process(input),
        }
    }
}

struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    input_history: [f64; 2],
    output_history: [f64; 2],
    high_pass: bool,
    target: [f64; 5],
    remaining: u32,
}

impl Biquad {
    fn new(rate: u32, cutoff: f32, high_pass: bool) -> Self {
        let (sin, cos) = (TAU * f64::from(cutoff) / f64::from(rate)).sin_cos();
        let alpha = sin / (2.0 * FRAC_1_SQRT_2);
        let divisor = 1.0 + alpha;
        let (edge, middle) = if high_pass {
            ((1.0 + cos) / 2.0, -(1.0 + cos))
        } else {
            ((1.0 - cos) / 2.0, 1.0 - cos)
        };
        let b = [edge / divisor, middle / divisor, edge / divisor];
        let a = [-2.0 * cos / divisor, (1.0 - alpha) / divisor];
        Self {
            b,
            a,
            input_history: [0.0; 2],
            output_history: [0.0; 2],
            high_pass,
            target: [b[0], b[1], b[2], a[0], a[1]],
            remaining: 0,
        }
    }

    fn set(&mut self, rate: u32, cutoff: f32) {
        let target = Self::new(rate, cutoff, self.high_pass).target;
        if self.target != target {
            self.target = target;
            self.remaining = rate / 100;
        }
    }

    fn reset(&mut self) {
        self.input_history = [0.0; 2];
        self.output_history = [0.0; 2];
        self.remaining = 0;
        self.b.copy_from_slice(&self.target[..3]);
        self.a.copy_from_slice(&self.target[3..]);
    }

    fn process(&mut self, input: f32) -> f32 {
        // Stable real second-order denominator coefficients form a convex
        // region. Interpolating moves within that region and retains history.
        if self.remaining != 0 {
            let fraction = f64::from(self.remaining).recip();
            self.remaining -= 1;
            for (value, target) in self.b.iter_mut().chain(&mut self.a).zip(self.target) {
                *value += (target - *value) * fraction;
            }
        }
        let input = f64::from(input);
        let [x1, x2] = self.input_history;
        let [y1, y2] = self.output_history;
        let output =
            self.b[0] * input + self.b[1] * x1 + self.b[2] * x2 - self.a[0] * y1 - self.a[1] * y2;
        self.input_history = [input, x1];
        self.output_history = [output, y1];
        output as f32
    }
}

pub(crate) struct Ramp {
    current: f32,
    target: f32,
    step: f32,
    remaining: u32,
}

impl Ramp {
    pub(crate) fn new(value: f32) -> Self {
        Self {
            current: value,
            target: value,
            step: 0.0,
            remaining: 0,
        }
    }

    pub(crate) fn set(&mut self, value: f32, frames: u32) {
        if self.target == value {
            return;
        }
        self.target = value;
        self.step = (value - self.current) / frames as f32;
        self.remaining = frames;
    }

    pub(crate) fn next(&mut self) -> f32 {
        if self.remaining > 0 {
            self.remaining -= 1;
            if self.remaining == 0 {
                self.current = self.target;
            } else {
                self.current += self.step;
            }
        }
        self.current
    }

    pub(crate) fn reset(&mut self) {
        self.current = self.target;
        self.remaining = 0;
    }
}

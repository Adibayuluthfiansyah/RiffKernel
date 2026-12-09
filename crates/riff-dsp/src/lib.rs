//! Device-independent processing for bounded mono RiffKernel rigs.

mod processor;
mod tone;

pub use processor::Chain;
use std::{fmt, num::NonZeroUsize, str::FromStr};

/// Maximum number of effects in a prepared serial rig.
pub const MAX_STAGES: usize = 16;
/// Largest block a caller can request at preparation.
pub const MAX_BLOCK_FRAMES: usize = 4096;

/// An invalid preparation, processor update, or block request.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Error {
    /// Sample rate must be supported by this release.
    SampleRate(u32),
    /// The requested preparation block length is outside the supported range.
    BlockCapacity(usize),
    /// The submitted block exceeds the prepared capacity.
    BlockTooLong {
        /// Number of submitted frames.
        actual: usize,
        /// Number of prepared frames.
        maximum: usize,
    },
    /// There are too many stages in the request.
    StageCount(usize),
    /// Gain or drive is out of range.
    GainDb(f32),
    /// Cutoff is out of range.
    CutoffHz(f32),
    /// A stage update addressed a nonexistent index.
    StageIndex(usize),
    /// The selected stage does not have an adjustable gain or drive.
    NotGainStage(usize),
    /// Unsupported effect or parameter configuration.
    Parameters,
}

/// An identifier is not part of the supported effect registry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UnknownEffectId;

impl fmt::Display for UnknownEffectId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("unknown effect identifier")
    }
}
impl std::error::Error for UnknownEffectId {}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match *self {
            Self::SampleRate(rate) => write!(
                f,
                "unsupported sample rate {rate} Hz (expected 44100 or 48000)"
            ),
            Self::BlockCapacity(size) => {
                write!(f, "block capacity {size} is outside 1..={MAX_BLOCK_FRAMES}")
            }
            Self::BlockTooLong { actual, maximum } => write!(
                f,
                "block has {actual} frames, prepared for at most {maximum}"
            ),
            Self::StageCount(size) => write!(f, "chain has {size} stages, maximum is {MAX_STAGES}"),
            Self::GainDb(db) => write!(f, "gain {db} dB must be finite and within -36..=36"),
            Self::CutoffHz(hz) => write!(f, "cutoff {hz} Hz must be finite and within 10..=20000"),
            Self::StageIndex(index) => write!(f, "no stage at index {index}"),
            Self::Parameters => f.write_str("invalid effect parameters"),
            Self::NotGainStage(index) => write!(f, "stage {index} has no gain or drive control"),
        }
    }
}

impl std::error::Error for Error {}

/// Preparation settings for a fixed-rate mono stream.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProcessConfig {
    rate_hz: u32,
    max_frames: NonZeroUsize,
}

impl ProcessConfig {
    /// Validate a rate and a block capacity. Rates are 44.1 or 48 kHz.
    pub fn new(rate_hz: u32, max_frames: usize) -> Result<Self, Error> {
        if !matches!(rate_hz, 44_100 | 48_000) {
            return Err(Error::SampleRate(rate_hz));
        }
        let max_frames = NonZeroUsize::new(max_frames)
            .filter(|n| n.get() <= MAX_BLOCK_FRAMES)
            .ok_or(Error::BlockCapacity(max_frames))?;
        Ok(Self {
            rate_hz,
            max_frames,
        })
    }

    /// Return the preparation rate in Hz.
    pub const fn sample_rate(self) -> u32 {
        self.rate_hz
    }

    /// Return the prepared block capacity in mono frames.
    pub const fn max_frames(self) -> usize {
        self.max_frames.get()
    }
}

/// A finite gain in dB in the supported range.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GainDb(f32);

impl GainDb {
    /// Validate a gain within −36 to +36 dB.
    pub fn new(db: f32) -> Result<Self, Error> {
        if (-36.0..=36.0).contains(&db) {
            Ok(Self(db))
        } else {
            Err(Error::GainDb(db))
        }
    }

    fn factor(self) -> f32 {
        10.0_f32.powf(self.0 / 20.0)
    }
}

/// A finite filter cutoff in Hz, below Nyquist at both supported rates.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CutoffHz(f32);

impl CutoffHz {
    /// Validate a cutoff within 10 to 20,000 Hz.
    pub fn new(hz: f32) -> Result<Self, Error> {
        if (10.0..=20_000.0).contains(&hz) {
            Ok(Self(hz))
        } else {
            Err(Error::CutoffHz(hz))
        }
    }
}

/// Registry keys have stable serialized names independent of enum layout.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum EffectId {
    /// Linear gain.
    Gain,
    /// Second-order high-pass.
    HighPass,
    /// Base-rate soft clipping.
    SoftClip,
    /// Second-order low-pass.
    LowPass,
    /// Envelope-controlled noise gate.
    NoiseGate,
    /// Peak compressor.
    Compressor,
    /// Oversampled soft overdrive.
    Overdrive,
    /// Oversampled hard distortion.
    Distortion,
    /// Three-band tone control.
    ThreeBandEq,
    /// Original guitar amp with three voicings.
    Amp,
    /// Synthesized speaker response.
    Cabinet,
    /// Feedback delay.
    Delay,
    /// Damped feedback reverb.
    Reverb,
    /// Modulated delay.
    Chorus,
}

const EFFECTS: [EffectId; 14] = [
    EffectId::Gain,
    EffectId::HighPass,
    EffectId::SoftClip,
    EffectId::LowPass,
    EffectId::NoiseGate,
    EffectId::Compressor,
    EffectId::Overdrive,
    EffectId::Distortion,
    EffectId::ThreeBandEq,
    EffectId::Amp,
    EffectId::Cabinet,
    EffectId::Delay,
    EffectId::Reverb,
    EffectId::Chorus,
];

/// One numeric parameter in the portable effect contract.
pub struct Parameter {
    /// Portable key.
    pub key: &'static str,
    /// Inclusive lower limit.
    pub min: f32,
    /// Inclusive upper limit.
    pub max: f32,
    /// Default value.
    pub initial: f32,
}
include!(concat!(env!("OUT_DIR"), "/catalog.rs"));
const _: () = assert!(EFFECTS.len() == CATALOG.len());

impl EffectId {
    /// Return the stable preset name.
    pub const fn as_str(self) -> &'static str {
        CATALOG[self as usize].0
    }

    /// Return the numeric parameter schema in ABI order.
    pub const fn parameters(self) -> &'static [Parameter] {
        CATALOG[self as usize].1
    }

    /// Return the effect matching a numeric ABI index.
    pub fn from_index(index: usize) -> Option<Self> {
        EFFECTS.get(index).copied()
    }

    /// Validate parameter count, ranges, and discrete selections.
    pub fn configure(self, values: &[f32]) -> Result<Effect, Error> {
        if values.len() != self.parameters().len()
            || !values
                .iter()
                .zip(self.parameters())
                .all(|(value, p)| (p.min..=p.max).contains(value))
            || (self == Self::Amp && values[0].fract() != 0.0)
        {
            return Err(Error::Parameters);
        }
        Ok(match self {
            Self::Gain => Effect::Gain(GainDb::new(values[0])?),
            Self::HighPass => Effect::HighPass(CutoffHz::new(values[0])?),
            Self::SoftClip => Effect::SoftClip(GainDb::new(values[0])?),
            Self::LowPass => Effect::LowPass(CutoffHz::new(values[0])?),
            _ => {
                let mut config = ToneSettings {
                    id: self,
                    values: [0.0; 6],
                };
                config.values[..values.len()].copy_from_slice(values);
                Effect::Tone(config)
            }
        })
    }

    /// Return this effect's parameter contract version.
    pub const fn version(self) -> u16 {
        1
    }
}

impl FromStr for EffectId {
    type Err = UnknownEffectId;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        EFFECTS
            .into_iter()
            .find(|id| id.as_str() == s)
            .ok_or(UnknownEffectId)
    }
}

/// Validated fixed-size settings for a tone module.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ToneSettings {
    id: EffectId,
    values: [f32; 6],
}

/// Validated parameters for a built-in effect.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Effect {
    /// Apply linear gain.
    Gain(GainDb),
    /// Apply a fixed Butterworth low-pass.
    LowPass(CutoffHz),
    /// Apply a fixed Butterworth high-pass.
    HighPass(CutoffHz),
    /// Apply drive followed by tanh waveshaping at the input sample rate.
    SoftClip(GainDb),
    /// A guitar tone module with validated settings.
    Tone(ToneSettings),
}

impl Effect {
    /// Return the effect's stable identifier.
    pub const fn id(self) -> EffectId {
        match self {
            Self::Gain(_) => EffectId::Gain,
            Self::LowPass(_) => EffectId::LowPass,
            Self::HighPass(_) => EffectId::HighPass,
            Self::SoftClip(_) => EffectId::SoftClip,
            Self::Tone(tone) => tone.id,
        }
    }
}

/// A serial stage definition. A prepared stage owns its own history.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stage {
    /// Validated effect parameters.
    pub effect: Effect,
    /// Start this stage in its dry state.
    pub bypass: bool,
}

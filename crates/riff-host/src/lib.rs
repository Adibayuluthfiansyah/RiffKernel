//! Offline rendering, bounded WAV I/O, and data-only presets for RiffKernel.

mod preset;
mod wav;

pub use preset::Preset;
pub use wav::{Audio, SampleFormat, read_wav, write_wav};

use riff_dsp::{Chain, ProcessConfig};
use std::{f64::consts::TAU, fmt, io, str::FromStr};

/// An offline host failure.
#[derive(Debug)]
pub enum Error {
    /// A file or stream I/O failure.
    Io(io::Error),
    /// Invalid or unsupported WAV data.
    Wav(&'static str),
    /// A malformed or unsupported preset contract.
    Preset(&'static str),
    /// Unknown effect identifier.
    EffectId(String),
    /// Effect version is not supported.
    EffectVersion {
        /// Stable identifier.
        effect: String,
        /// Version supplied in the preset.
        version: u16,
    },
    /// Unexpected parameter keys for a known effect.
    EffectParameters(&'static str),
    /// Invalid JSON or incorrect JSON field type.
    Json(serde_json::Error),
    /// DSP preparation or processing validation.
    Dsp(riff_dsp::Error),
    /// Unsupported synthetic signal name.
    Signal,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(error) => error.fmt(f),
            Self::Wav(reason) => write!(f, "WAV: {reason}"),
            Self::Preset(reason) => write!(f, "preset: {reason}"),
            Self::EffectId(id) => write!(f, "unknown effect identifier {id:?}"),
            Self::EffectVersion { effect, version } => {
                write!(f, "unsupported effect version {version} for {effect}")
            }
            Self::EffectParameters(effect) => write!(f, "invalid parameter keys for {effect}"),
            Self::Json(error) => write!(f, "preset JSON: {error}"),
            Self::Dsp(error) => error.fmt(f),
            Self::Signal => f.write_str("expected silence, sine, impulse, sweep, or multitone"),
        }
    }
}
impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(error) => Some(error),
            Self::Json(error) => Some(error),
            Self::Dsp(error) => Some(error),
            _ => None,
        }
    }
}
impl From<io::Error> for Error {
    fn from(value: io::Error) -> Self {
        Self::Io(value)
    }
}
impl From<serde_json::Error> for Error {
    fn from(value: serde_json::Error) -> Self {
        Self::Json(value)
    }
}
impl From<riff_dsp::Error> for Error {
    fn from(value: riff_dsp::Error) -> Self {
        Self::Dsp(value)
    }
}

/// Deterministic one-second mono fixtures.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Signal {
    /// All-zero samples.
    Silence,
    /// 1 kHz sine at 0.5 peak.
    Sine,
    /// A single unit sample at frame 128.
    Impulse,
    /// An exponential sweep from 20 Hz to 18 kHz.
    Sweep,
    /// Sum of 233 Hz and 547 Hz sines.
    Multitone,
}

impl FromStr for Signal {
    type Err = Error;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "silence" => Ok(Self::Silence),
            "sine" => Ok(Self::Sine),
            "impulse" => Ok(Self::Impulse),
            "sweep" => Ok(Self::Sweep),
            "multitone" => Ok(Self::Multitone),
            _ => Err(Error::Signal),
        }
    }
}

/// Generate a one-second fixture at 44.1 or 48 kHz.
pub fn generate(signal: Signal, sample_rate: u32) -> Result<Audio, Error> {
    ProcessConfig::new(sample_rate, 1)?;
    let log_span = (18_000.0_f64 / 20.0).ln();
    let samples = (0..sample_rate)
        .map(|frame| {
            let t = f64::from(frame) / f64::from(sample_rate);
            (match signal {
                Signal::Silence => 0.0,
                Signal::Sine => 0.5 * (TAU * 1000.0 * t).sin(),
                Signal::Impulse => {
                    if frame == 128 {
                        1.0
                    } else {
                        0.0
                    }
                }
                Signal::Sweep => 0.5 * (TAU * 20.0 * (log_span * t).exp_m1() / log_span).sin(),
                Signal::Multitone => {
                    0.25 * (TAU * 233.0 * t).sin() + 0.15 * (TAU * 547.0 * t).sin()
                }
            }) as f32
        })
        .collect();
    Audio::from_samples(sample_rate, samples)
}

/// Linear sample-peak and RMS diagnostics relative to digital full scale.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Levels {
    /// Maximum absolute sample amplitude.
    pub peak: f64,
    /// Root-mean-square sample amplitude.
    pub rms: f64,
    /// Number of samples whose absolute amplitude exceeds full scale.
    pub above_full_scale: usize,
}

/// Measure the supplied audio. Empty input has zero peak and RMS.
pub fn levels(audio: &Audio) -> Levels {
    let samples = audio.samples();
    let mut peak = 0.0_f64;
    let mut squared = 0.0_f64;
    let mut above_full_scale = 0;
    for &sample in samples {
        let magnitude = f64::from(sample).abs();
        peak = peak.max(magnitude);
        squared += magnitude * magnitude;
        above_full_scale += usize::from(magnitude > 1.0);
    }
    Levels {
        peak,
        rms: (squared / samples.len().max(1) as f64).sqrt(),
        above_full_scale,
    }
}

/// Offline render result. Output is mono float32 at the original rate.
pub struct Render {
    /// Processed audio, limited to digital full scale.
    pub audio: Audio,
    /// Number of samples clamped by the final output boundary.
    pub clamped_samples: usize,
}

/// Render the entire input at its own rate in blocks of up to `block_frames`.
///
/// Effect state starts fresh. No audio device or file I/O is involved in this function.
pub fn render(input: &Audio, preset: &Preset, block_frames: usize) -> Result<Render, Error> {
    let config = ProcessConfig::new(input.sample_rate(), block_frames)?;
    let mut chain = Chain::prepare(config, preset.stages())?;
    let mut samples = input.samples().to_vec();
    let mut clamped_samples = 0;
    for block in samples.chunks_mut(config.max_frames()) {
        chain.process(block)?;
        for sample in block {
            if sample.abs() > 1.0 {
                clamped_samples += 1;
                *sample = sample.clamp(-1.0, 1.0);
            }
        }
    }
    Ok(Render {
        audio: Audio::from_samples(config.sample_rate(), samples)?,
        clamped_samples,
    })
}

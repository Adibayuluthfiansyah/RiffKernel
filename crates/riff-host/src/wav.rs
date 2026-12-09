use crate::Error;
use riff_dsp::ProcessConfig;
use std::{
    fs::{self, File},
    io::{BufWriter, Read, Write},
    path::Path,
};

const MAX_BYTES: usize = 64 * 1024 * 1024;
const MAX_FRAMES: usize = (MAX_BYTES - 58) / 4;

/// Encodings accepted by the mono WAV reader.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SampleFormat {
    /// Little-endian signed 16-bit PCM.
    Pcm16,
    /// Little-endian signed 24-bit PCM.
    Pcm24,
    /// Little-endian IEEE float32.
    Float32,
}

impl SampleFormat {
    /// Return a stable human-readable format name.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pcm16 => "pcm_s16le",
            Self::Pcm24 => "pcm_s24le",
            Self::Float32 => "pcm_f32le",
        }
    }

    const fn width(self) -> usize {
        match self {
            Self::Pcm16 => 2,
            Self::Pcm24 => 3,
            Self::Float32 => 4,
        }
    }
}

/// Validated finite mono audio at a supported rate.
#[derive(Debug)]
pub struct Audio {
    rate: u32,
    format: SampleFormat,
    samples: Vec<f32>,
}

impl Audio {
    /// Construct finite mono audio, tagged as float32.
    pub fn from_samples(rate: u32, samples: Vec<f32>) -> Result<Self, Error> {
        ProcessConfig::new(rate, 1)?;
        Self::validate_size(samples.len())?;
        if !samples.iter().all(|sample| sample.is_finite()) {
            return Err(Error::Wav("nonfinite sample"));
        }
        Ok(Self {
            rate,
            format: SampleFormat::Float32,
            samples,
        })
    }

    /// Sample rate in Hz.
    pub const fn sample_rate(&self) -> u32 {
        self.rate
    }
    /// Encoding of read audio, or float32 for generated and processed buffers.
    pub const fn sample_format(&self) -> SampleFormat {
        self.format
    }
    /// Number of channels, always one in the current host.
    pub const fn channels(&self) -> u16 {
        1
    }
    /// Finite samples, with one sample per frame.
    pub fn samples(&self) -> &[f32] {
        &self.samples
    }

    fn validate_size(frames: usize) -> Result<(), Error> {
        if frames > MAX_FRAMES {
            Err(Error::Wav(
                "frame count exceeds the 64 MiB float32 output limit",
            ))
        } else {
            Ok(())
        }
    }
}

/// Decode bounded mono PCM16, PCM24 or float32 RIFF/WAVE at 44.1 or 48 kHz.
pub fn read_wav(path: &Path) -> Result<Audio, Error> {
    let mut bytes = Vec::new();
    File::open(path)?
        .take((MAX_BYTES + 1) as u64)
        .read_to_end(&mut bytes)?;
    decode(&bytes)
}

fn field<const N: usize>(bytes: &[u8], offset: usize) -> Result<[u8; N], Error> {
    bytes
        .get(offset..)
        .and_then(|tail| tail.first_chunk::<N>())
        .copied()
        .ok_or(Error::Wav("truncated field"))
}

fn decode(bytes: &[u8]) -> Result<Audio, Error> {
    if bytes.len() > MAX_BYTES {
        return Err(Error::Wav("file exceeds 64 MiB"));
    }
    if field::<4>(bytes, 0)? != *b"RIFF" || field::<4>(bytes, 8)? != *b"WAVE" {
        return Err(Error::Wav("expected little-endian RIFF/WAVE"));
    }
    let declared = u64::from(u32::from_le_bytes(field(bytes, 4)?)) + 8;
    if declared != bytes.len() as u64 {
        return Err(Error::Wav("RIFF size does not match file length"));
    }
    let mut remaining = &bytes[12..];
    let mut format = None;
    let mut data = None;
    while !remaining.is_empty() {
        let id = field::<4>(remaining, 0)?;
        let count = u32::from_le_bytes(field(remaining, 4)?) as usize;
        let (payload, tail) = remaining[8..]
            .split_at_checked(count)
            .ok_or(Error::Wav("truncated chunk"))?;
        remaining = tail
            .get(count % 2..)
            .ok_or(Error::Wav("missing chunk pad byte"))?;
        match &id {
            b"fmt " if format.is_none() => format = Some(payload),
            b"data" if data.is_none() => data = Some(payload),
            b"fmt " | b"data" => return Err(Error::Wav("duplicate fmt or data chunk")),
            _ => {}
        }
    }

    let (rate, format) = parse_format(format.ok_or(Error::Wav("missing fmt chunk"))?)?;
    let data = data.ok_or(Error::Wav("missing data chunk"))?;
    if !data.len().is_multiple_of(format.width()) {
        return Err(Error::Wav("incomplete mono sample in data chunk"));
    }
    Audio::validate_size(data.len() / format.width())?;

    let samples = match format {
        SampleFormat::Pcm16 => data
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&sample| f32::from(i16::from_le_bytes(sample)) / 32768.0)
            .collect(),
        SampleFormat::Pcm24 => data
            .as_chunks::<3>()
            .0
            .iter()
            .map(|&[a, b, c]| ((i32::from_le_bytes([0, a, b, c]) >> 8) as f32) / 8_388_608.0)
            .collect(),
        SampleFormat::Float32 => data
            .as_chunks::<4>()
            .0
            .iter()
            .copied()
            .map(f32::from_le_bytes)
            .collect(),
    };
    let mut audio = Audio::from_samples(rate, samples)?;
    audio.format = format;
    Ok(audio)
}

fn parse_format(fmt: &[u8]) -> Result<(u32, SampleFormat), Error> {
    let tag = u16::from_le_bytes(field(fmt, 0)?);
    let channels = u16::from_le_bytes(field(fmt, 2)?);
    let rate = u32::from_le_bytes(field(fmt, 4)?);
    let byte_rate = u32::from_le_bytes(field(fmt, 8)?);
    let align = u16::from_le_bytes(field(fmt, 12)?);
    let bits = u16::from_le_bytes(field(fmt, 14)?);
    if channels != 1 {
        return Err(Error::Wav("expected mono input"));
    }
    ProcessConfig::new(rate, 1)?;

    let tag = if tag == 0xfffe {
        let extension = usize::from(u16::from_le_bytes(field(fmt, 16)?));
        let valid_bits = u16::from_le_bytes(field(fmt, 18)?);
        let mask = u32::from_le_bytes(field(fmt, 20)?);
        let guid = field::<16>(fmt, 24)?;
        // Match the PCM/float GUID suffix. This host needs full valid bits and a mono mask.
        if extension < 22
            || fmt.len() < 18 + extension
            || valid_bits != bits
            || mask.count_ones() > 1
            || guid[2..] != [0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113]
        {
            return Err(Error::Wav("unsupported extensible format"));
        }
        u16::from_le_bytes([guid[0], guid[1]])
    } else {
        tag
    };

    let format = match (tag, bits) {
        (1, 16) => SampleFormat::Pcm16,
        (1, 24) => SampleFormat::Pcm24,
        (3, 32) => SampleFormat::Float32,
        _ => return Err(Error::Wav("expected PCM16, PCM24, or IEEE float32")),
    };
    if usize::from(align) != format.width() || byte_rate != rate * u32::from(align) {
        return Err(Error::Wav("inconsistent sample alignment or byte rate"));
    }
    Ok((rate, format))
}

/// Write mono float32 WAV to a new file. An existing path is never overwritten.
///
/// A failed write attempts to remove only the newly created incomplete output.
pub fn write_wav(path: &Path, audio: &Audio) -> Result<(), Error> {
    let file = File::options().write(true).create_new(true).open(path)?;
    let result = encode(BufWriter::new(file), audio);
    if result.is_err() {
        let _ = fs::remove_file(path);
    }
    result.map_err(Error::from)
}

fn encode(mut out: impl Write, audio: &Audio) -> std::io::Result<()> {
    let frames = audio.samples.len() as u32;
    let bytes = frames * 4;
    out.write_all(b"RIFF")?;
    out.write_all(&(bytes + 50).to_le_bytes())?;
    out.write_all(b"WAVEfmt ")?;
    out.write_all(&18_u32.to_le_bytes())?;
    out.write_all(&3_u16.to_le_bytes())?;
    out.write_all(&1_u16.to_le_bytes())?;
    out.write_all(&audio.rate.to_le_bytes())?;
    out.write_all(&(audio.rate * 4).to_le_bytes())?;
    out.write_all(&4_u16.to_le_bytes())?;
    out.write_all(&32_u16.to_le_bytes())?;
    out.write_all(&0_u16.to_le_bytes())?;
    // Non-PCM WAVE includes a fact chunk with the frame count.
    out.write_all(b"fact")?;
    out.write_all(&4_u32.to_le_bytes())?;
    out.write_all(&frames.to_le_bytes())?;
    out.write_all(b"data")?;
    out.write_all(&bytes.to_le_bytes())?;
    for &sample in &audio.samples {
        out.write_all(&sample.to_le_bytes())?;
    }
    out.flush()
}

#[cfg(test)]
mod tests;

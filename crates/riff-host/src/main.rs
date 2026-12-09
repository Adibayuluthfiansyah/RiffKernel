//! Command-line entry point for the offline RiffKernel foundation.

use riff_host::{Audio, Preset, Signal, generate, levels, read_wav, render, write_wav};
use std::{env, ffi::OsStr, path::Path, process::ExitCode};

const HELP: &str = "RiffKernel offline audio diagnostics

Usage:
  riffkernel --help
  riffkernel generate OUTPUT.wav [silence|sine|impulse|sweep|multitone] [44100|48000]
  riffkernel inspect INPUT.wav
  riffkernel render INPUT.wav OUTPUT.wav PRESET.json [BLOCK_FRAMES]

Generate defaults to a one-second 48 kHz sine. Render defaults to 128 frames.
Input is mono PCM16, PCM24, or float32 WAV. Output is mono float32 WAV.
Output files are created only at unused paths. All commands are offline.
";

fn main() -> ExitCode {
    let args: Vec<_> = env::args_os().skip(1).collect();
    if let Err(error) = run(&args) {
        eprintln!("riffkernel: {error}");
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    }
}

fn run(args: &[std::ffi::OsString]) -> Result<(), String> {
    match args {
        [] => print!("{HELP}"),
        [cmd] if cmd == "--help" || cmd == "-h" || cmd == "help" => print!("{HELP}"),
        [cmd, path, args @ ..] if cmd == "generate" && args.len() <= 2 => {
            let signal = match args.first() {
                Some(text) => text
                    .to_str()
                    .ok_or("signal name is not UTF-8")?
                    .parse::<Signal>()
                    .map_err(|error| error.to_string())?,
                None => Signal::Sine,
            };
            let rate = match args.get(1) {
                Some(text) => integer::<u32>(text, "sample rate")?,
                None => 48_000,
            };
            let audio = generate(signal, rate).map_err(|error| error.to_string())?;
            let path = Path::new(path);
            write_wav(path, &audio)
                .map_err(|error| format!("writing {}: {error}", path.display()))?;
            println!("Generated {}", path.display());
            print_audio(&audio);
        }
        [cmd, path] if cmd == "inspect" => {
            let path = Path::new(path);
            let audio = load_audio(path)?;
            println!("Inspecting {}", path.display());
            print_audio(&audio);
        }
        [cmd, input, output, preset, extra @ ..] if cmd == "render" && extra.len() <= 1 => {
            let block = match extra.first() {
                Some(text) => integer::<usize>(text, "block frames")?,
                None => 128,
            };
            let preset_path = Path::new(preset);
            let preset = Preset::read(preset_path)
                .map_err(|error| format!("reading {}: {error}", preset_path.display()))?;
            let input = load_audio(Path::new(input))?;
            let result = render(&input, &preset, block).map_err(|error| error.to_string())?;
            let output = Path::new(output);
            write_wav(output, &result.audio)
                .map_err(|error| format!("writing {}: {error}", output.display()))?;
            println!(
                "Rendered {} using {} ({} r{})",
                output.display(),
                preset.name(),
                preset.id(),
                preset.revision()
            );
            println!("Output clamped samples: {}", result.clamped_samples);
            print_audio(&result.audio);
        }
        _ => return Err("invalid command or arguments. Run riffkernel --help.".into()),
    }
    Ok(())
}

fn load_audio(path: &Path) -> Result<Audio, String> {
    read_wav(path).map_err(|error| format!("reading {}: {error}", path.display()))
}

fn integer<T: std::str::FromStr>(text: &OsStr, label: &str) -> Result<T, String> {
    text.to_str()
        .and_then(|value| value.parse().ok())
        .ok_or_else(|| format!("{label} must be an integer"))
}

fn print_audio(audio: &Audio) {
    let stats = levels(audio);
    let db = |amplitude: f64| 20.0 * amplitude.log10();
    println!(
        "Format: {}, {} Hz, {} channel, {} frames",
        audio.sample_format().as_str(),
        audio.sample_rate(),
        audio.channels(),
        audio.samples().len()
    );
    println!("Peak: {:.6} ({:.2} dBFS)", stats.peak, db(stats.peak));
    println!("RMS:  {:.6} ({:.2} dBFS)", stats.rms, db(stats.rms));
    println!("Samples above full scale: {}", stats.above_full_scale);
}

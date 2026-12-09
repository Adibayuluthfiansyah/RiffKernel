//! Measure offline DSP throughput for representative signal chains.

use riff_dsp::{Chain, CutoffHz, Effect, GainDb, ProcessConfig, Stage};
use std::{error::Error, hint::black_box, time::Instant};

const WARMUP: usize = 1_000;
const COUNT: usize = 20_000;

fn fixture(rate: u32, frames: usize) -> Result<(Chain, Vec<f32>), riff_dsp::Error> {
    let stages = [
        Effect::Gain(GainDb::new(-3.0)?),
        Effect::HighPass(CutoffHz::new(120.0)?),
        Effect::SoftClip(GainDb::new(9.0)?),
        Effect::LowPass(CutoffHz::new(3200.0)?),
    ]
    .map(|effect| Stage {
        effect,
        bypass: false,
    });
    let signal = (0..frames)
        .map(|i| {
            let theta = std::f32::consts::TAU * i as f32 / frames as f32;
            0.25 * theta.sin() + 0.15 * (3.0 * theta).sin() + 0.1 * (7.0 * theta).sin()
        })
        .collect();
    Ok((
        Chain::prepare(ProcessConfig::new(rate, frames)?, &stages)?,
        signal,
    ))
}

fn process_unmeasured(
    chain: &mut Chain,
    block: &mut [f32],
    signal: &[f32],
    count: usize,
) -> Result<(), riff_dsp::Error> {
    for _ in 0..count {
        block.copy_from_slice(signal);
        chain.process(black_box(block))?;
        black_box(&*block);
    }
    Ok(())
}

fn time_blocks(rate: u32, frames: usize) -> Result<(), riff_dsp::Error> {
    let (mut chain, signal) = fixture(rate, frames)?;
    let mut block = vec![0.0; frames];
    let mut times = Vec::with_capacity(COUNT);
    process_unmeasured(&mut chain, &mut block, &signal, WARMUP)?;
    for _ in 0..COUNT {
        block.copy_from_slice(&signal);
        let start = Instant::now();
        chain.process(black_box(&mut block))?;
        times.push(start.elapsed().as_nanos());
        black_box(&block);
    }
    let total_ns: u128 = times.iter().sum();
    times.sort_unstable();
    let at = |percent: usize| times[(COUNT * percent).div_ceil(100) - 1];
    let frames_per_second = (COUNT * frames) as f64 * 1e9 / total_ns as f64;
    println!(
        "{rate},{frames},{WARMUP},{COUNT},{},{},{},{},{}",
        at(50),
        at(95),
        at(99),
        times[COUNT - 1],
        frames_per_second.round() as u64
    );
    Ok(())
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    match args.as_slice() {
        [] => {
            println!(
                "sample_rate,block_frames,warmup,measurements,p50_ns,p95_ns,p99_ns,max_ns,frames_per_second"
            );
            for rate in [44_100, 48_000] {
                for block in [64, 128, 256] {
                    time_blocks(rate, block)?;
                }
            }
        }
        [mode, count] if mode == "allocation" => {
            let count = count.parse()?;
            let (mut chain, signal) = fixture(48_000, 128)?;
            let mut block = vec![0.0; signal.len()];
            process_unmeasured(&mut chain, &mut block, &signal, WARMUP)?;
            process_unmeasured(&mut chain, &mut block, &signal, count)?;
        }
        _ => return Err("usage: offline_baseline [allocation COUNT]".into()),
    }
    Ok(())
}

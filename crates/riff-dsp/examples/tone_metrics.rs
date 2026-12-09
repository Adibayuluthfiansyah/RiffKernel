//! Reproduce targeted guitar DSP spectra and native block timings.
use riff_dsp::{Chain, EffectId, ProcessConfig, Stage};
use std::{f64::consts::TAU, hint::black_box, time::Instant};

fn stage(id: EffectId, values: &[f32]) -> Stage {
    Stage {
        effect: id.configure(values).unwrap(),
        bypass: false,
    }
}

fn chain(rate: u32, stages: &[Stage]) -> Chain {
    Chain::prepare(ProcessConfig::new(rate, 128).unwrap(), stages).unwrap()
}

fn amplitude(data: &[f32], rate: u32, hz: u32) -> f64 {
    let delta = TAU * f64::from(hz) / f64::from(rate);
    let (re, im) = data
        .iter()
        .enumerate()
        .fold((0.0, 0.0), |(re, im), (i, &x)| {
            let (sin, cos) = (delta * i as f64).sin_cos();
            (re + f64::from(x) * cos, im + f64::from(x) * sin)
        });
    re.hypot(im)
}

fn clipping_fixture(id: EffectId, hz: u32, fold: u32) {
    let rate = 48_000;
    let input: Vec<_> = (0..9600)
        .map(|i| (0.25 * (TAU * i as f64 * f64::from(hz) / f64::from(rate)).sin()) as f32)
        .collect();
    let mut production = input.clone();
    let effect = if id == EffectId::Amp {
        stage(id, &[2.0, 24.0, 0.0, 0.0, 0.0, 0.0])
    } else {
        stage(id, &[24.0, 8500.0, 0.0])
    };
    let mut processor = chain(rate, &[effect]);
    for block in production.chunks_mut(128) {
        processor.process(block).unwrap();
    }
    // Matched pre/post one-poles with the same clip at base rate.
    let mut bass = 0.0_f32;
    let mut tone = 0.0_f32;
    let alpha = |hz: f64| (1.0 - (-TAU * hz / f64::from(rate)).exp()) as f32;
    let reference: Vec<_> = input
        .iter()
        .map(|&x| {
            let gain = 10.0_f32.powf(24.0 / 20.0);
            if id == EffectId::Amp {
                bass += alpha(3600.0) * (x - bass);
                return ((x - bass * 0.82) * gain * 2.8).clamp(-1.15, 1.15).tanh();
            }
            bass += alpha(250.0) * (x - bass);
            let driven = (x - bass * 0.88) * gain;
            let shaped = if id == EffectId::Distortion {
                (driven * 1.35).clamp(-1.0, 1.0)
            } else {
                driven.tanh()
            };
            tone += alpha(8500.0) * (shaped - tone);
            tone
        })
        .collect();
    let db = |signal: &[f32]| {
        let tail = &signal[4800..];
        20.0 * (amplitude(tail, rate, fold) / amplitude(tail, rate, hz)).log10()
    };
    println!(
        "{}: {hz} Hz input, {fold} Hz fold: base {:.2} dBc, production {:.2} dBc, reduction {:.2} dB",
        id.as_str(),
        db(&reference),
        db(&production),
        db(&reference) - db(&production)
    );
}

fn representative(rate: u32) -> (Chain, [f32; 128]) {
    let processor = chain(
        rate,
        &[
            stage(EffectId::NoiseGate, &[-52.0, 120.0]),
            stage(EffectId::Compressor, &[-22.0, 3.0, 3.0]),
            stage(EffectId::Overdrive, &[12.0, 4200.0, -3.0]),
            stage(EffectId::Amp, &[2.0, 14.0, 0.0, 0.0, 0.0, -10.0]),
            stage(EffectId::Cabinet, &[100.0]),
            stage(EffectId::Delay, &[330.0, 30.0, 25.0]),
            stage(EffectId::Reverb, &[62.0, 20.0]),
            stage(EffectId::Chorus, &[0.8, 3.0, 25.0]),
        ],
    );
    let input: [f32; 128] = std::array::from_fn(|i| (i as f32 * 0.3).sin() * 0.2);
    (processor, input)
}

fn main() {
    if let Some(blocks) = std::env::args().nth(1) {
        let blocks: usize = blocks.parse().expect("allocation probe block count");
        let (mut processor, input) = representative(48_000);
        for _ in 0..1000 + blocks {
            processor.process(&mut black_box(input)).unwrap();
        }
        return;
    }
    for (hz, fold) in [(6700, 14500), (7000, 13000), (7300, 11500)] {
        for id in [EffectId::Overdrive, EffectId::Distortion, EffectId::Amp] {
            clipping_fixture(id, hz, fold);
        }
    }
    for rate in [44_100, 48_000] {
        let cabinet = stage(EffectId::Cabinet, &[100.0]);
        let mut impulse = [0.0_f32; 128];
        impulse[0] = 1.0;
        chain(rate, &[cabinet]).process(&mut impulse).unwrap();
        let at_1k = amplitude(&impulse, rate, 1000);
        let relative = |hz| 20.0 * (amplitude(&impulse, rate, hz) / at_1k).log10();
        println!(
            "{rate} Hz cabinet: 100 Hz {:+.2}, 8 kHz {:+.2}, 12 kHz {:+.2} dB relative to 1 kHz",
            relative(100),
            relative(8000),
            relative(12_000)
        );
        let (mut processor, input) = representative(rate);
        for _ in 0..1000 {
            processor.process(&mut black_box(input)).unwrap();
        }
        let mut times: Vec<_> = (0..10_000)
            .map(|_| {
                let mut frames = black_box(input);
                let start = Instant::now();
                processor.process(&mut frames).unwrap();
                let elapsed = start.elapsed().as_secs_f64() * 1e6;
                black_box(frames);
                elapsed
            })
            .collect();
        times.sort_by(f64::total_cmp);
        println!(
            "{rate} Hz native 8 stages × 128 frames, 1000 warmup, 10000 blocks: p50 {:.2}, p95 {:.2}, p99 {:.2} µs",
            times[4999], times[9499], times[9899]
        );
    }
}

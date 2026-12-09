//! Signal and state tests for the public processor interface.

use riff_dsp::{Chain, CutoffHz, Effect, EffectId, Error, GainDb, ProcessConfig, Stage};
use std::f64::consts::{PI, TAU};

fn stage(effect: Effect) -> Stage {
    Stage {
        effect,
        bypass: false,
    }
}

fn gain(db: f32) -> Stage {
    stage(Effect::Gain(GainDb::new(db).unwrap()))
}

fn tone(rate: u32, n: usize, hz: f64, amplitude: f64) -> Vec<f32> {
    (0..n)
        .map(|i| (amplitude * (TAU * hz * i as f64 / f64::from(rate)).sin()) as f32)
        .collect()
}

fn rms(samples: &[f32]) -> f64 {
    (samples.iter().map(|&s| f64::from(s).powi(2)).sum::<f64>() / samples.len() as f64).sqrt()
}

fn process(rate: u32, stages: &[Stage], samples: &mut [f32], max_frames: usize) {
    let mut chain = Chain::prepare(ProcessConfig::new(rate, max_frames).unwrap(), stages).unwrap();
    for block in samples.chunks_mut(max_frames) {
        chain.process(block).unwrap();
    }
}

#[test]
fn gain_scaling_and_unity() {
    let tone = tone(48_000, 4_800, 1_000.0, 0.2);
    for db in [0.0, 6.0, -12.0] {
        let mut actual = tone.clone();
        process(48_000, &[gain(db)], &mut actual, 127);
        let measured_db = 20.0 * (rms(&actual) / rms(&tone)).log10();
        assert!((measured_db - f64::from(db)).abs() < 0.001);
        if db == 0.0 {
            assert_eq!(actual, tone);
        }
    }
}

#[test]
fn bypass_is_transparent_with_filter_history() {
    let mut dry = tone(44_100, 1100, 1_000.0, 0.8);
    let expected = dry.clone();
    let bypassed = Stage {
        effect: Effect::LowPass(CutoffHz::new(1_000.0).unwrap()),
        bypass: true,
    };
    process(44_100, &[bypassed], &mut dry, 131);
    assert_eq!(dry, expected);
}

#[test]
fn silence_and_nonfinite_samples() {
    let stages = [
        stage(Effect::HighPass(CutoffHz::new(100.0).unwrap())),
        gain(36.0),
    ];
    let mut zeros = [0.0; 17];
    process(48_000, &stages, &mut zeros, 16);
    assert_eq!(zeros, [0.0; 17]);
    let mut corrupted = [f32::NAN, f32::INFINITY, f32::NEG_INFINITY, f32::MAX, 0.0];
    process(48_000, &stages, &mut corrupted, 64);
    assert_eq!(corrupted[..3], [0.0; 3]);
    assert!(corrupted.iter().all(|v| v.is_finite()));
}

#[test]
fn low_high_pass_match_butterworth_at_both_rates() {
    let cutoff = CutoffHz::new(2_000.0).unwrap();
    for rate in [44_100, 48_000] {
        for hz in [250.0, 2_000.0, 8_000.0] {
            let frames = rate as usize / 5;
            let input = tone(rate, frames, hz, 0.25);
            let warp = |f: f64| (PI * f / f64::from(rate)).tan();
            let ratio = warp(hz) / warp(2_000.0);
            let lp = 1.0 / (1.0 + ratio.powi(4)).sqrt();
            for (effect, expected) in [
                (Effect::LowPass(cutoff), lp),
                (Effect::HighPass(cutoff), ratio * ratio * lp),
            ] {
                let mut output = input.clone();
                process(rate, &[stage(effect)], &mut output, 97);
                let actual = rms(&output[frames / 2..]) / rms(&input[frames / 2..]);
                assert!(
                    (20.0 * (actual / expected).log10()).abs() < 0.01,
                    "{rate}, {hz}, {effect:?}, {actual}"
                );
            }
        }
    }
}

#[test]
fn extreme_cutoffs_remain_stable_and_reset_clears_history() {
    for rate in [44_100, 48_000] {
        for cutoff in [10.0, 20_000.0].map(|hz| CutoffHz::new(hz).unwrap()) {
            for effect in [Effect::LowPass(cutoff), Effect::HighPass(cutoff)] {
                let mut chain =
                    Chain::prepare(ProcessConfig::new(rate, 128).unwrap(), &[stage(effect)])
                        .unwrap();
                let mut input = [0.0; 128];
                input[0] = 1.0;
                chain.process(&mut input).unwrap();
                let first = input;
                let mut tail = [0.0; 128];
                for _ in 0..512 {
                    tail.fill(0.0);
                    chain.process(&mut tail).unwrap();
                    assert!(tail.iter().all(|x| x.is_finite() && x.abs() <= 1.0));
                }
                assert!(tail.iter().all(|x| x.abs() < 1e-6));
                chain.reset();
                input.fill(0.0);
                input[0] = 1.0;
                chain.process(&mut input).unwrap();
                assert_eq!(first, input);
            }
        }
    }
}

#[test]
fn nonlinear_stage_compresses_peaks_and_creates_a_third_harmonic() {
    let mut signal = tone(48_000, 4800, 1000.0, 0.8);
    process(
        48_000,
        &[stage(Effect::SoftClip(GainDb::new(12.0).unwrap()))],
        &mut signal,
        53,
    );
    let third = signal
        .iter()
        .enumerate()
        .map(|(i, &x)| f64::from(x) * (TAU * 3_000.0 * i as f64 / 48_000.0).sin())
        .sum::<f64>()
        * 2.0
        / signal.len() as f64;
    assert!(third > 0.05);
    assert!(signal.iter().all(|x| x.is_finite() && x.abs() < 1.0));
}

#[test]
fn order_matters_and_block_partition_is_exact() {
    let low = stage(Effect::LowPass(CutoffHz::new(1_600.0).unwrap()));
    let drive = stage(Effect::SoftClip(GainDb::new(12.0).unwrap()));
    let input = tone(48_000, 4103, 3_000.0, 0.8);
    let mut whole = input.clone();
    process(48_000, &[drive, low], &mut whole, 4096);
    for frames in [1, 64, 128, 257] {
        let mut divided = input.clone();
        process(48_000, &[drive, low], &mut divided, frames);
        assert_eq!(whole, divided);
    }
    let mut reversed = input;
    process(48_000, &[low, drive], &mut reversed, 128);
    assert!((rms(&whole) - rms(&reversed)).abs() > 0.03);
}

#[test]
fn control_ramps_are_bounded_and_partition_independent() {
    let render = |frames| {
        let mut chain =
            Chain::prepare(ProcessConfig::new(48_000, 128).unwrap(), &[gain(-12.0)]).unwrap();
        let mut output = [0.5; 192];
        chain.set_gain(0, GainDb::new(0.0).unwrap()).unwrap();
        for block in output[..96].chunks_mut(frames) {
            chain.process(block).unwrap();
        }
        chain.set_gain(0, GainDb::new(-12.0).unwrap()).unwrap();
        chain.set_bypass(0, true).unwrap();
        for block in output[96..].chunks_mut(frames) {
            chain.process(block).unwrap();
        }
        output
    };
    let rendered = render(64);
    assert_eq!(rendered, render(31));
    assert_eq!(rendered[95], 0.5);
    assert_eq!(rendered[191], 0.5);
    assert!(rendered.windows(2).all(|w| (w[1] - w[0]).abs() < 0.02));
}

#[test]
fn reset_applies_pending_targets_and_oversize_does_not_advance_state() {
    let mut chain =
        Chain::prepare(ProcessConfig::new(48_000, 64).unwrap(), &[gain(-12.0)]).unwrap();
    chain.set_gain(0, GainDb::new(0.0).unwrap()).unwrap();
    let mut too_long = [0.5; 65];
    assert_eq!(
        chain.process(&mut too_long),
        Err(Error::BlockTooLong {
            actual: 65,
            maximum: 64
        })
    );
    assert_eq!(too_long, [0.5; 65]);
    chain.process(&mut []).unwrap();
    let mut first = [0.5];
    chain.process(&mut first).unwrap();
    assert!(first[0] > 0.12 && first[0] < 0.14);
    chain.reset();
    chain.process(&mut first).unwrap();
    assert!(first[0] > 0.12 && first[0] < 0.14);
    let mut fresh = [0.5];
    chain.process(&mut fresh).unwrap();
    assert_eq!(fresh, [0.5]);
}

#[test]
fn unsupported_parameters_and_stage_requests_fail() {
    assert!(ProcessConfig::new(96_000, 128).is_err());
    assert!(ProcessConfig::new(48_000, 0).is_err());
    assert!(ProcessConfig::new(48_000, 4097).is_err());
    for db in [f32::NAN, f32::INFINITY, -36.1, 36.1] {
        assert!(GainDb::new(db).is_err());
    }
    for cutoff in [f32::NAN, f32::INFINITY, 9.0, 20_001.0] {
        assert!(CutoffHz::new(cutoff).is_err());
    }
    let cfg = ProcessConfig::new(48_000, 128).unwrap();
    assert!(matches!(
        Chain::prepare(cfg, &[gain(0.0); 17]),
        Err(Error::StageCount(17))
    ));
    let mut chain = Chain::prepare(
        cfg,
        &[stage(Effect::HighPass(CutoffHz::new(10.0).unwrap()))],
    )
    .unwrap();
    assert_eq!(
        chain.set_gain(0, GainDb::new(0.0).unwrap()),
        Err(Error::NotGainStage(0))
    );
    assert_eq!(chain.set_bypass(1, true), Err(Error::StageIndex(1)));
    assert_eq!("riffkernel.high_pass".parse(), Ok(EffectId::HighPass));
    assert!("riffkernel.unknown".parse::<EffectId>().is_err());
}

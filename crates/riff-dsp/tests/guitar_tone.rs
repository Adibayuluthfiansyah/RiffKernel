//! Production guitar-tone response, parameter updates and history tests.
use riff_dsp::{Chain, EffectId, ProcessConfig, Stage};

fn stage(id: EffectId, values: &[f32], bypass: bool) -> Stage {
    Stage {
        effect: id.configure(values).unwrap(),
        bypass,
    }
}

fn render(rate: u32, stages: &[Stage], input: &[f32], block: usize) -> Vec<f32> {
    let mut chain = Chain::prepare(ProcessConfig::new(rate, block).unwrap(), stages).unwrap();
    let mut output = input.to_vec();
    for frames in output.chunks_mut(block) {
        chain.process(frames).unwrap();
    }
    output
}

#[test]
fn every_new_effect_is_bounded_and_partition_invariant_at_both_rates() {
    for rate in [44_100, 48_000] {
        let input: Vec<_> = (0..32_768)
            .map(|i| {
                if i == 0 {
                    f32::INFINITY
                } else {
                    0.2 * (i as f32 * 0.17).sin()
                }
            })
            .collect();
        for index in 4..14 {
            let id = EffectId::from_index(index).unwrap();
            let values: Vec<_> = id
                .parameters()
                .iter()
                .map(|parameter| parameter.initial)
                .collect();
            let output = render(rate, &[stage(id, &values, false)], &input, 257);
            assert_eq!(
                output,
                render(rate, &[stage(id, &values, false)], &input, 31),
                "{}",
                id.as_str()
            );
            assert!(
                output
                    .iter()
                    .all(|sample| sample.is_finite() && sample.abs() < 2.0)
            );
            assert!(
                output.iter().any(|sample| sample.abs() > 0.001),
                "{}",
                id.as_str()
            );
        }
    }
}

#[test]
fn echo_timing_decay_bypass_and_reset_are_independent_of_block_size() {
    for rate in [44_100, 48_000] {
        let effect = stage(EffectId::Delay, &[100.0, 50.0, 100.0], false);
        let mut chain = Chain::prepare(ProcessConfig::new(rate, 128).unwrap(), &[effect]).unwrap();
        let echo = (rate / 10) as usize;
        let mut signal = vec![0.0; echo * 3 + 1];
        signal[0] = 0.5;
        for frames in signal.chunks_mut(128) {
            chain.process(frames).unwrap();
        }
        assert!(signal[..echo].iter().all(|&sample| sample == 0.0));
        for (index, expected) in [(1, 0.5), (2, 0.25), (3, 0.125)] {
            assert!((signal[index * echo] - expected).abs() < 1e-6);
        }
        chain.set_bypass(0, true).unwrap();
        let mut bypass = [0.1; 128];
        chain.process(&mut bypass).unwrap();
        assert_eq!(bypass[127], 0.1);
        chain.set_bypass(0, false).unwrap();
        chain.reset();
        for frames in signal.chunks_mut(128) {
            frames.fill(0.0);
            chain.process(frames).unwrap();
            assert!(frames.iter().all(|&sample| sample == 0.0));
        }
    }
}

#[test]
fn reverb_and_chorus_generate_a_wet_tail_and_clear_on_reset() {
    for (id, parameters) in [
        (EffectId::Reverb, &[88.0, 100.0][..]),
        (EffectId::Chorus, &[2.0, 5.0, 100.0][..]),
    ] {
        let mut chain = Chain::prepare(
            ProcessConfig::new(48_000, 128).unwrap(),
            &[stage(id, parameters, false)],
        )
        .unwrap();
        let mut input = [0.0; 128];
        input[0] = 0.4;
        chain.process(&mut input).unwrap();
        assert!(input.iter().all(|&sample| sample == 0.0));
        let mut peak = 0.0_f32;
        for _ in 0..100 {
            input.fill(0.0);
            chain.process(&mut input).unwrap();
            peak = input
                .iter()
                .fold(peak, |value, sample| value.max(sample.abs()));
        }
        assert!(peak > 0.01 && peak <= 0.4);
        chain.reset();
        for _ in 0..30 {
            input.fill(0.0);
            chain.process(&mut input).unwrap();
            assert!(input.iter().all(|&sample| sample == 0.0));
        }
    }
}

#[test]
fn live_updates_preserve_history_and_reject_wrong_effect_or_parameters() {
    assert!(
        EffectId::Amp
            .configure(&[1.5, 8.0, 0.0, 0.0, 0.0, -10.0])
            .is_err()
    );
    assert!(
        EffectId::Compressor
            .configure(&[-20.0, f32::NAN, 1.0])
            .is_err()
    );
    assert!(EffectId::Delay.configure(&[50.0, 81.0, 10.0]).is_err());
    let low = stage(EffectId::LowPass, &[10.0], false);
    let mut chain = Chain::prepare(ProcessConfig::new(44_100, 128).unwrap(), &[low]).unwrap();
    for _ in 0..350 {
        chain.process(&mut [0.1; 128]).unwrap();
    }
    chain
        .set_effect(0, stage(EffectId::LowPass, &[20_000.0], false).effect)
        .unwrap();
    assert!(
        chain
            .set_effect(0, stage(EffectId::HighPass, &[200.0], false).effect)
            .is_err()
    );
    let mut frames = [0.1; 128];
    chain.process(&mut frames).unwrap();
    // A new 20 kHz filter would begin with zero state.
    assert!((frames[0] - 0.1).abs() < 1e-4);
    for i in 0..200 {
        let hz = if i % 2 == 0 { 10.0 } else { 20_000.0 };
        chain
            .set_effect(0, stage(EffectId::LowPass, &[hz], false).effect)
            .unwrap();
        frames.fill(0.1);
        chain.process(&mut frames).unwrap();
        assert!(
            frames
                .iter()
                .all(|sample| sample.is_finite() && sample.abs() < 0.5)
        );
    }
}

#[test]
fn gate_and_compressor_change_levels_and_amp_voicings_are_distinct() {
    let quiet = vec![0.001; 8192];
    let loud = vec![0.5; quiet.len()];
    let gate = stage(EffectId::NoiseGate, &[-40.0, 120.0], false);
    assert!(
        render(48_000, &[gate], &quiet, 128)
            .iter()
            .all(|&sample| sample == 0.0)
    );
    assert!((render(48_000, &[gate], &loud, 128)[quiet.len() - 1] - 0.5).abs() < 1e-4);
    let compressor = stage(EffectId::Compressor, &[-20.0, 4.0, 0.0], false);
    assert!((render(48_000, &[compressor], &quiet, 128)[quiet.len() - 1] - 0.001).abs() < 1e-6);
    let compressed = render(48_000, &[compressor], &loud, 128);
    assert!((compressed[quiet.len() - 1] - 0.15).abs() < 0.01);

    let input: Vec<_> = (0..8192).map(|i| 0.23 * (i as f32 * 0.17).sin()).collect();
    let eq = stage(EffectId::ThreeBandEq, &[0.0, 0.0, 0.0], false);
    assert_eq!(render(48_000, &[eq], &input, 128), input);
    let voiced = [0.0, 1.0, 2.0].map(|voice| {
        let amp = stage(EffectId::Amp, &[voice, 12.0, 0.0, 0.0, 0.0, -10.0], false);
        render(48_000, &[amp], &input, 128)
    });
    for (a, b) in [(0, 1), (1, 2), (0, 2)] {
        assert!(
            voiced[a]
                .iter()
                .zip(&voiced[b])
                .any(|(x, y)| (x - y).abs() > 0.025)
        );
    }
}

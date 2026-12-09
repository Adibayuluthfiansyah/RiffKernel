//! Native reference frames for the browser adapter parity tests.
use riff_dsp::{Chain, CutoffHz, Effect, EffectId, GainDb, ProcessConfig, Stage};

fn fixture(rate: u32, name: &str, effects: &[(Effect, bool)]) {
    let stages: Vec<_> = effects
        .iter()
        .map(|&(effect, bypass)| Stage { effect, bypass })
        .collect();
    let mut chain = Chain::prepare(ProcessConfig::new(rate, 257).unwrap(), &stages).unwrap();
    let frame_count = if matches!(name, "tone-11" | "tone-12" | "tone-13") {
        21_000
    } else {
        513
    };
    let input: Vec<f32> = (0..frame_count)
        .map(|frame| match (name, frame) {
            ("silence", _) => 0.0,
            ("nonfinite", 0) => f32::NAN,
            ("nonfinite", 1) => f32::INFINITY,
            ("nonfinite", 2) => f32::NEG_INFINITY,
            (_, 0) => 0.4,
            _ => (frame as f32 * 0.047).sin() * 0.22 + (frame as f32 * 0.77).sin() * 0.1,
        })
        .collect();
    let mut output = input.clone();
    if name == "smoothing" {
        chain.process(&mut output[..33]).unwrap();
        chain.set_gain(0, GainDb::new(9.0).unwrap()).unwrap();
        chain.set_bypass(0, true).unwrap();
        for block in output[33..].chunks_mut(127) {
            chain.process(block).unwrap();
        }
    } else {
        for block in output.chunks_mut(127) {
            chain.process(block).unwrap();
        }
    }
    // IEEE-754 bit patterns also encode nonfinite input without invalid JSON.
    let input: Vec<_> = input.iter().map(|x| x.to_bits()).collect();
    println!(r#"{{"rate":{rate},"case":"{name}","bits":{input:?},"output":{output:?}}}"#);
}

fn main() {
    let gain = |value| Effect::Gain(GainDb::new(value).unwrap());
    let high = Effect::HighPass(CutoffHz::new(120.0).unwrap());
    let low = Effect::LowPass(CutoffHz::new(3200.0).unwrap());
    let drive = Effect::SoftClip(GainDb::new(9.0).unwrap());
    let serial = [
        (gain(-3.0), false),
        (high, false),
        (drive, false),
        (low, false),
    ];
    for rate in [44_100, 48_000] {
        for index in 4..14 {
            let id = EffectId::from_index(index).unwrap();
            let values: Vec<_> = id
                .parameters()
                .iter()
                .map(|parameter| parameter.initial)
                .collect();
            fixture(
                rate,
                &format!("tone-{index}"),
                &[(id.configure(&values).unwrap(), false)],
            );
        }
        fixture(rate, "silence", &serial);
        fixture(rate, "unity", &[(gain(0.0), false)]);
        fixture(rate, "gain", &[(gain(6.0), false)]);
        fixture(rate, "bypass", &[(drive, true)]);
        fixture(rate, "highpass", &[(high, false)]);
        fixture(rate, "lowpass", &[(low, false)]);
        fixture(rate, "softclip", &[(drive, false)]);
        fixture(rate, "serial", &serial);
        fixture(rate, "smoothing", &[(gain(-3.0), false)]);
        fixture(rate, "nonfinite", &serial);
        fixture(rate, "empty-rig", &[]);
        fixture(
            rate,
            "duplicates",
            &[(gain(6.0), false), (drive, false), (gain(-4.0), false)],
        );
        fixture(
            rate,
            "reordered",
            &[(gain(-4.0), false), (gain(6.0), true), (drive, false)],
        );
    }
}

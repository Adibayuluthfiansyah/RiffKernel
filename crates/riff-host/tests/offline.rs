//! End-to-end offline tests and hostile or incompatible preset rejection.

use riff_host::{Audio, Preset, Signal, generate, levels, render};

const PRESET: &str = include_str!("../../../examples/presets/offline-demo.json");

#[test]
fn preset_render_accepts_variable_blocks_and_preserves_metadata() {
    let preset = Preset::from_json(PRESET.as_bytes()).unwrap();
    assert_eq!(preset.id(), "offline-demo");
    assert_eq!(preset.revision(), 1);
    for rate in [44_100, 48_000] {
        let input = generate(Signal::Multitone, rate).unwrap();
        let first = render(&input, &preset, 128).unwrap();
        let second = render(&input, &preset, 257).unwrap();
        assert_eq!(first.audio.samples(), second.audio.samples());
        assert_eq!(first.audio.samples().len(), input.samples().len());
        assert_eq!(first.audio.sample_rate(), rate);
        assert_ne!(first.audio.samples(), input.samples());
        assert!(levels(&first.audio).peak <= 1.0);
        assert_eq!(first.clamped_samples, 0);
    }
}

#[test]
fn identity_and_full_scale_diagnostics() {
    let doc =
        br#"{"schema_major":1,"preset_id":"empty","revision":1,"name":"Identity","chain":[]}"#;
    let preset = Preset::from_json(doc).unwrap();
    let input = Audio::from_samples(48_000, vec![-2.0, 0.0, 0.5, 2.0]).unwrap();
    assert_eq!(levels(&input).peak, 2.0);
    assert_eq!(levels(&input).above_full_scale, 2);
    let result = render(&input, &preset, 3).unwrap();
    assert_eq!(result.clamped_samples, 2);
    assert_eq!(result.audio.samples(), [-1.0, 0.0, 0.5, 1.0]);
    let input = generate(Signal::Silence, 44_100).unwrap();
    assert_eq!(levels(&input).rms, 0.0);
    assert_eq!(levels(&render(&input, &preset, 1).unwrap().audio).peak, 0.0);
    assert!(render(&input, &preset, 0).is_err());
    let empty = Audio::from_samples(48_000, vec![]).unwrap();
    assert_eq!(levels(&empty).rms, 0.0);
    assert!(
        render(&empty, &preset, 128)
            .unwrap()
            .audio
            .samples()
            .is_empty()
    );
}

#[test]
fn schema_versions_duplicate_parameters_and_external_fields_are_rejected() {
    let cases = [
        PRESET.replace("\"schema_major\": 1", "\"schema_major\": 2"),
        PRESET.replace("\"version\": 1", "\"version\": 999"),
        PRESET.replace("\"riffkernel.gain\"", "\"system.execute\""),
        PRESET.replace("\"gain_db\": -3", "\"gain_db\": -3, \"gain_db\": 0"),
        PRESET.replace("\"gain_db\": -3", "\"gain_db\": -3, \"drive_db\": null"),
        PRESET.replace("\"gain_db\": -3", "\"gain_db\": 1e38"),
        PRESET.replace("\"gain_db\": -3", "\"gain_db\": \"6\""),
        PRESET.replace(
            "\"gain_db\": -3",
            "\"gain_db\": -3, \"file\": \"/etc/passwd\"",
        ),
        PRESET.replace("\"instance\": \"tone\"", "\"instance\": \"trim\""),
        PRESET.replace("\"cutoff_hz\": 120", "\"cutoff_hz\": 25000"),
    ];
    for case in cases {
        assert!(
            Preset::from_json(case.as_bytes()).is_err(),
            "accepted {case}"
        );
    }
    let oversized = vec![b' '; 128 * 1024 + 1];
    assert!(Preset::from_json(&oversized).is_err());
    let oversized_chain = (0..17).map(|id| format!(r#"{{"instance":"s{id}","effect":"riffkernel.gain","version":1,"bypass":false,"parameters":{{"gain_db":0}}}}"#)).collect::<Vec<_>>().join(",");
    let doc = format!(
        r#"{{"schema_major":1,"preset_id":"many","revision":1,"name":"Too many","chain":[{oversized_chain}]}}"#
    );
    assert!(Preset::from_json(doc.as_bytes()).is_err());
}

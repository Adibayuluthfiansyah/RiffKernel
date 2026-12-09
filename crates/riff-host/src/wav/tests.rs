use super::*;

fn chunk(output: &mut Vec<u8>, name: &[u8; 4], payload: &[u8]) {
    output.extend(name);
    output.extend((payload.len() as u32).to_le_bytes());
    output.extend(payload);
    if !payload.len().is_multiple_of(2) {
        output.push(0);
    }
}

fn pcm(bits: u16, data: &[u8]) -> Vec<u8> {
    let mut wav = b"RIFF\0\0\0\0WAVE".to_vec();
    let mut format = Vec::new();
    format.extend(1_u16.to_le_bytes());
    format.extend(1_u16.to_le_bytes());
    format.extend(44_100_u32.to_le_bytes());
    format.extend((44_100_u32 * u32::from(bits / 8)).to_le_bytes());
    format.extend((bits / 8).to_le_bytes());
    format.extend(bits.to_le_bytes());
    chunk(&mut wav, b"fmt ", &format);
    chunk(&mut wav, b"JUNK", &[0x42]);
    chunk(&mut wav, b"data", data);
    update_size(&mut wav);
    wav
}

fn update_size(wav: &mut [u8]) {
    let bytes = (wav.len() - 8) as u32;
    wav[4..8].copy_from_slice(&bytes.to_le_bytes());
}

#[test]
fn pcm16_and_odd_padded_pcm24_decode_with_correct_sign() {
    let one = decode(&pcm(16, &[0, 0x80, 0, 0x40])).unwrap();
    let two = decode(&pcm(24, &[0, 0, 0x80, 0, 0, 0x40, 0xff, 0xff, 0x7f])).unwrap();
    assert_eq!(one.samples, [-1.0, 0.5]);
    assert_eq!(two.samples, [-1.0, 0.5, 1.0 - 1.0 / 8_388_608.0]);
    assert_eq!(one.format, SampleFormat::Pcm16);
    assert_eq!(two.format, SampleFormat::Pcm24);
    assert_eq!(two.rate, 44_100);
}

#[test]
fn float_round_trip_keeps_rate_samples_and_frame_count() {
    for rate in [44_100, 48_000] {
        let buffer = Audio::from_samples(rate, vec![-0.25, 0.5, 0.0, 1.75]).unwrap();
        let mut payload = Vec::new();
        encode(&mut payload, &buffer).unwrap();
        let decoded = decode(&payload).unwrap();
        assert_eq!(decoded.samples, buffer.samples);
        assert_eq!(decoded.rate, rate);
        assert_eq!(decoded.format, SampleFormat::Float32);
        assert_eq!(decoded.channels(), 1);
        payload[58..62].copy_from_slice(&f32::INFINITY.to_le_bytes());
        assert!(matches!(
            decode(&payload),
            Err(Error::Wav("nonfinite sample"))
        ));
    }
}

#[test]
fn malformed_sizes_duplicate_chunks_and_unsupported_channels_fail() {
    let original = pcm(24, &[0, 0, 0x80]);
    for end in 0..original.len() {
        assert!(decode(&original[..end]).is_err());
    }
    let mut bad = original.clone();
    bad.pop();
    update_size(&mut bad);
    assert!(matches!(
        decode(&bad),
        Err(Error::Wav("missing chunk pad byte"))
    ));
    let mut bad = original.clone();
    chunk(&mut bad, b"data", &[0, 0, 0]);
    update_size(&mut bad);
    assert!(matches!(
        decode(&bad),
        Err(Error::Wav("duplicate fmt or data chunk"))
    ));
    let mut bad = original;
    bad[22..24].copy_from_slice(&2_u16.to_le_bytes());
    assert!(matches!(
        decode(&bad),
        Err(Error::Wav("expected mono input"))
    ));
}

#[test]
fn extensible_validates_guid_and_extension_length() {
    let mut wav = b"RIFF\0\0\0\0WAVE".to_vec();
    let mut format = Vec::new();
    format.extend(0xfffe_u16.to_le_bytes());
    format.extend(1_u16.to_le_bytes());
    format.extend(48_000_u32.to_le_bytes());
    format.extend(144_000_u32.to_le_bytes());
    format.extend(3_u16.to_le_bytes());
    format.extend(24_u16.to_le_bytes());
    format.extend(22_u16.to_le_bytes());
    format.extend(24_u16.to_le_bytes());
    format.extend(0_u32.to_le_bytes());
    format.extend([1, 0, 0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113]);
    chunk(&mut wav, b"fmt ", &format);
    chunk(&mut wav, b"data", &[0, 0, 0x40]);
    update_size(&mut wav);
    assert_eq!(decode(&wav).unwrap().samples, [0.5]);
    wav[36..38].copy_from_slice(&23_u16.to_le_bytes());
    assert!(matches!(
        decode(&wav),
        Err(Error::Wav("unsupported extensible format"))
    ));
}

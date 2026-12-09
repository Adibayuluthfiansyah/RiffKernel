use crate::Error;
use riff_dsp::{EffectId, MAX_STAGES, Stage};
use serde::{Deserialize, Deserializer, de};
use std::{collections::BTreeMap, fmt, fs::File, io::Read, path::Path};

const MAX_BYTES: usize = 128 * 1024;

/// A validated bundled-effect preset. Device routing is outside the preset.
#[derive(Debug)]
pub struct Preset {
    id: String,
    revision: u32,
    name: String,
    stages: Vec<Stage>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Document {
    schema_major: u16,
    preset_id: String,
    revision: u32,
    name: String,
    chain: Vec<StageDocument>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StageDocument {
    instance: String,
    effect: String,
    version: u16,
    bypass: bool,
    parameters: Parameters,
}

struct Parameters(BTreeMap<String, f32>);

impl<'de> Deserialize<'de> for Parameters {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Unique;
        impl<'de> de::Visitor<'de> for Unique {
            type Value = Parameters;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("an object with unique numeric parameters")
            }
            fn visit_map<A: de::MapAccess<'de>>(self, mut map: A) -> Result<Parameters, A::Error> {
                let mut seen = BTreeMap::new();
                while let Some((key, value)) = map.next_entry::<String, f32>()? {
                    if seen.len() == 6 || seen.insert(key, value).is_some() {
                        return Err(de::Error::custom(
                            "duplicate or excessive effect parameters",
                        ));
                    }
                }
                Ok(Parameters(seen))
            }
        }
        deserializer.deserialize_map(Unique)
    }
}

impl Preset {
    /// Read and validate a JSON v1 preset without resolving external paths or assets.
    pub fn read(path: &Path) -> Result<Self, Error> {
        let mut input = Vec::new();
        File::open(path)?
            .take((MAX_BYTES + 1) as u64)
            .read_to_end(&mut input)?;
        Self::from_json(&input)
    }

    /// Parse the supported bounded JSON v1 subset.
    pub fn from_json(input: &[u8]) -> Result<Self, Error> {
        if input.len() > MAX_BYTES {
            return Err(Error::Preset("file exceeds 128 KiB"));
        }
        let doc: Document = serde_json::from_slice(input)?;
        if doc.schema_major != 1 {
            return Err(Error::Preset("unsupported schema major (expected 1)"));
        }
        if !valid_id(&doc.preset_id)
            || doc.revision == 0
            || doc.name.trim().is_empty()
            || doc.name.len() > 100
            || doc.name.chars().any(char::is_control)
        {
            return Err(Error::Preset("invalid preset ID, revision, or name"));
        }
        if doc.chain.len() > MAX_STAGES {
            return Err(Error::Preset("chain exceeds 16 stages"));
        }

        let mut seen = Vec::with_capacity(doc.chain.len());
        let mut stages = Vec::with_capacity(doc.chain.len());
        for stage in doc.chain {
            if !valid_id(&stage.instance) || seen.contains(&stage.instance) {
                return Err(Error::Preset("invalid or duplicate stage instance ID"));
            }
            seen.push(stage.instance);
            let id: EffectId = stage
                .effect
                .parse()
                .map_err(|_| Error::EffectId(stage.effect.clone()))?;
            if id.version() != stage.version {
                return Err(Error::EffectVersion {
                    effect: stage.effect,
                    version: stage.version,
                });
            }
            let schema = id.parameters();
            if stage.parameters.0.len() != schema.len() {
                return Err(Error::EffectParameters(id.as_str()));
            }
            let mut values = [0.0; 6];
            for (value, spec) in values.iter_mut().zip(schema) {
                *value = *stage
                    .parameters
                    .0
                    .get(spec.key)
                    .ok_or(Error::EffectParameters(id.as_str()))?;
            }
            let effect = id.configure(&values[..schema.len()])?;
            stages.push(Stage {
                effect,
                bypass: stage.bypass,
            });
        }

        Ok(Self {
            id: doc.preset_id,
            revision: doc.revision,
            name: doc.name,
            stages,
        })
    }

    /// Return the portable preset identifier.
    pub fn id(&self) -> &str {
        &self.id
    }
    /// Return the revision carried by the preset.
    pub const fn revision(&self) -> u32 {
        self.revision
    }
    /// Return the displayed preset name.
    pub fn name(&self) -> &str {
        &self.name
    }
    /// Return the validated stages in serial processing order.
    pub fn stages(&self) -> &[Stage] {
        &self.stages
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

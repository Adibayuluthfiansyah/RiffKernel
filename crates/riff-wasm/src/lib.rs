//! Thin shared-memory adapter for a single WASM processor instance.
#![deny(unsafe_code)]
#![warn(missing_docs)]

use riff_dsp::{Chain, Effect, Error, GainDb, ProcessConfig, Stage};

#[cfg(target_arch = "wasm32")]
mod exports;

/// Owns prepared DSP state and one stable scratch buffer.
pub struct Engine {
    chain: Chain,
    buffer: Box<[f32]>,
}

impl Engine {
    /// Prepare a new engine outside the render callback.
    pub fn new(config: ProcessConfig, stages: &[Stage]) -> Result<Self, Error> {
        Ok(Self {
            chain: Chain::prepare(config, stages)?,
            buffer: vec![0.0; config.max_frames()].into_boxed_slice(),
        })
    }

    /// Rebuild for a cutoff or topology change while muted, retaining the buffer.
    pub fn configure(&mut self, stages: &[Stage]) -> Result<(), Error> {
        self.chain = Chain::prepare(self.chain.config(), stages)?;
        Ok(())
    }

    /// In-place audio storage for the host.
    pub fn buffer(&mut self) -> &mut [f32] {
        &mut self.buffer
    }

    /// Update an existing stage's gain or drive.
    pub fn set_gain(&mut self, stage: usize, gain: GainDb) -> Result<(), Error> {
        self.chain.set_gain(stage, gain)
    }

    /// Update parameters for an existing stage of the same effect type.
    pub fn set_effect(&mut self, stage: usize, effect: Effect) -> Result<(), Error> {
        self.chain.set_effect(stage, effect)
    }

    /// Update a stage's bypass state.
    pub fn set_bypass(&mut self, stage: usize, bypass: bool) -> Result<(), Error> {
        self.chain.set_bypass(stage, bypass)
    }

    /// Clear DSP history.
    pub fn reset(&mut self) {
        self.chain.reset();
    }

    /// Process the leading frames, preserving the buffer address.
    pub fn process(&mut self, frames: usize) -> Result<(), Error> {
        let maximum = self.buffer.len();
        let input = self.buffer.get_mut(..frames).ok_or(Error::BlockTooLong {
            actual: frames,
            maximum,
        })?;
        self.chain.process(input)
    }
}

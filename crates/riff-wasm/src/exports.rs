// Export names are owned by this isolated cdylib. No unsafe memory access is needed.
#![allow(unsafe_code)]

use crate::Engine;
use riff_dsp::{Effect, EffectId, GainDb, MAX_STAGES, ProcessConfig, Stage};
use std::cell::RefCell;

struct Instance {
    engine: Option<Engine>,
    pending: Vec<Stage>,
}

thread_local! {
    static INSTANCE: RefCell<Instance> = const { RefCell::new(Instance {
        engine: None,
        pending: Vec::new(),
    }) };
}

const INVALID: i32 = 1;
const UNINITIALIZED: i32 = 2;

fn with_state<T>(operation: impl FnOnce(&mut Instance) -> T) -> Option<T> {
    INSTANCE
        .try_with(|state| {
            let mut state = state.try_borrow_mut().ok()?;
            Some(operation(&mut state))
        })
        .ok()
        .flatten()
}

#[unsafe(no_mangle)]
pub extern "C" fn rk_init(rate: u32, capacity: u32) -> i32 {
    let Ok(engine) =
        ProcessConfig::new(rate, capacity as usize).and_then(|config| Engine::new(config, &[]))
    else {
        return INVALID;
    };
    with_state(|state| {
        state.engine = Some(engine);
        state.pending = Vec::with_capacity(MAX_STAGES);
    })
    .map_or(INVALID, |()| 0)
}

#[unsafe(no_mangle)]
pub extern "C" fn rk_buffer() -> u32 {
    with_state(|state| {
        state
            .engine
            .as_mut()
            .map_or(0, |engine| engine.buffer().as_mut_ptr() as u32)
    })
    .unwrap_or(0)
}

#[unsafe(no_mangle)]
pub extern "C" fn rk_prepare_clear() {
    let _ = with_state(|state| state.pending.clear());
}

#[unsafe(no_mangle)]
pub extern "C" fn rk_prepare_add(kind: u32, value: f32, bypass: u32) -> i32 {
    let Ok(effect) = decode(kind, &[value]) else {
        return INVALID;
    };
    add(effect, bypass)
}

fn decode(kind: u32, values: &[f32]) -> Result<Effect, riff_dsp::Error> {
    EffectId::from_index(kind as usize)
        .ok_or(riff_dsp::Error::Parameters)?
        .configure(values)
}

#[unsafe(no_mangle)]
pub extern "C" fn rk_prepare_tone(
    kind: u32,
    bypass: u32,
    count: u32,
    p0: f32,
    p1: f32,
    p2: f32,
    p3: f32,
    p4: f32,
    p5: f32,
) -> i32 {
    let values = [p0, p1, p2, p3, p4, p5];
    let Some(values) = values.get(..count as usize) else {
        return INVALID;
    };
    let Ok(effect) = decode(kind, values) else {
        return INVALID;
    };
    add(effect, bypass)
}

#[unsafe(no_mangle)]
pub extern "C" fn rk_set_tone(
    index: u32,
    kind: u32,
    count: u32,
    p0: f32,
    p1: f32,
    p2: f32,
    p3: f32,
    p4: f32,
    p5: f32,
) -> i32 {
    let values = [p0, p1, p2, p3, p4, p5];
    let Some(values) = values.get(..count as usize) else {
        return INVALID;
    };
    with_engine(|engine| {
        decode(kind, values).and_then(|effect| engine.set_effect(index as usize, effect))
    })
}

fn add(effect: Effect, bypass: u32) -> i32 {
    with_state(|state| {
        if state.engine.is_none() {
            return UNINITIALIZED;
        }
        if state.pending.len() == MAX_STAGES || bypass > 1 {
            return INVALID;
        }
        state.pending.push(Stage {
            effect,
            bypass: bypass != 0,
        });
        0
    })
    .unwrap_or(INVALID)
}

#[unsafe(no_mangle)]
pub extern "C" fn rk_prepare_commit() -> i32 {
    with_state(|state| {
        let Some(engine) = &mut state.engine else {
            return UNINITIALIZED;
        };
        i32::from(engine.configure(&state.pending).is_err())
    })
    .unwrap_or(INVALID)
}

#[unsafe(no_mangle)]
pub extern "C" fn rk_set_gain(stage: u32, db: f32) -> i32 {
    with_engine(|engine| GainDb::new(db).and_then(|gain| engine.set_gain(stage as usize, gain)))
}

#[unsafe(no_mangle)]
pub extern "C" fn rk_set_bypass(stage: u32, bypass: u32) -> i32 {
    if bypass > 1 {
        return INVALID;
    }
    with_engine(|engine| engine.set_bypass(stage as usize, bypass != 0))
}

#[unsafe(no_mangle)]
pub extern "C" fn rk_reset() -> i32 {
    with_engine(|engine| {
        engine.reset();
        Ok(())
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn rk_process(frames: u32) -> i32 {
    with_engine(|engine| engine.process(frames as usize))
}

fn with_engine(operation: impl FnOnce(&mut Engine) -> Result<(), riff_dsp::Error>) -> i32 {
    with_state(|state| match &mut state.engine {
        Some(engine) => i32::from(operation(engine).is_err()),
        None => UNINITIALIZED,
    })
    .unwrap_or(INVALID)
}

use jj_protocol::{
    PROTOCOL_VERSION,
    cmd::{ControllerCmd, HostCmd},
    state::{Hud, HudUpdate, STATE_MINOR, StateBatch, StateFlags},
};
use jj_types::axis::dequantise_axis;
use serde::Serialize;
use wasm_bindgen::prelude::*;

use crate::Input;

#[wasm_bindgen]
pub fn controller_protocol() -> u16 {
    PROTOCOL_VERSION
}

#[wasm_bindgen]
pub fn decode_controller(bytes: &[u8]) -> String {
    ControllerCmd::decode(bytes)
        .ok()
        .and_then(|command| serde_json::to_string(&command).ok())
        .unwrap_or_default()
}

#[wasm_bindgen]
pub fn encode_host(command: &str) -> Vec<u8> {
    serde_json::from_str::<HostCmd>(command)
        .map(|command| command.encode())
        .unwrap_or_default()
}

#[wasm_bindgen]
pub fn encode_boost_hud(boost: f32) -> Vec<u8> {
    HudUpdate {
        minor: STATE_MINOR,
        hud: Hud {
            boost: (boost.clamp(0.0, 1.0) * 255.0).round() as u8,
            ..Hud::default()
        },
    }
    .encode()
}

#[wasm_bindgen]
pub fn decode_controls(bytes: &[u8]) -> String {
    #[derive(Serialize)]
    struct Sample {
        source: u16,
        seq: u16,
        input: Input,
    }
    let Ok(batch) = StateBatch::decode(bytes) else {
        return String::new();
    };
    let samples = batch
        .records
        .into_iter()
        .map(|record| {
            let available =
                record.flags.has(StateFlags::AVAILABLE) && !record.flags.has(StateFlags::MENU_OPEN);
            let classic = record.flags.has(StateFlags::CLASSIC);
            let input = if available {
                Input {
                    steer: -dequantise_axis(if classic {
                        record.drive[0]
                    } else {
                        record.action[0]
                    }),
                    throttle: dequantise_axis(record.drive[1]),
                    boost: false,
                    handbrake: false,
                }
            } else {
                Input::default()
            };
            Sample {
                source: record.source.0,
                seq: record.seq,
                input,
            }
        })
        .collect::<Vec<_>>();
    serde_json::to_string(&samples).unwrap_or_default()
}

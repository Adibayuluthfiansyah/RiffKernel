//! Generates the native parameter schema from the shared effect catalog.
use std::{env, fmt::Write, fs, path::PathBuf};

fn main() {
    println!("cargo:rerun-if-changed=effects.json");
    let effects: serde_json::Value = serde_json::from_str(include_str!("effects.json")).unwrap();
    let mut code = String::from("const CATALOG: &[(&str, &[Parameter])] = &[\n");
    for effect in effects.as_array().unwrap() {
        writeln!(code, "({:?}, &[", effect["id"].as_str().unwrap()).unwrap();
        for parameter in effect["parameters"].as_array().unwrap() {
            writeln!(
                code,
                "Parameter {{ key: {:?}, min: {:?}, max: {:?}, initial: {:?} }},",
                parameter["key"].as_str().unwrap(),
                parameter["min"].as_f64().unwrap(),
                parameter["max"].as_f64().unwrap(),
                parameter["initial"].as_f64().unwrap(),
            )
            .unwrap();
        }
        code.push_str("]),\n");
    }
    code.push_str("];\n");
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("catalog.rs"),
        code,
    )
    .unwrap();
}

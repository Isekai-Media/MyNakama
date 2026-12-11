//! Every window (main, nakama-chat, stage-preview, presenter, nakama-talk) loads the same dist under the one
//! app-wide policy in `tauri.conf.json`. These tests pin that policy directive by directive, so a loosening is
//! a visible change to this file, never a quiet edit to the config. The live check of the five windows is a manual one.

use std::collections::BTreeMap;

const CONF: &str = include_str!("../tauri.conf.json");
const VITE: &str = include_str!("../../packages/ui/vite.config.ts");

fn security() -> serde_json::Value {
    let conf: serde_json::Value = serde_json::from_str(CONF).expect("tauri.conf.json parses");
    conf["app"]["security"].clone()
}

fn directives() -> BTreeMap<String, Vec<String>> {
    let csp = security()["csp"].clone();
    let map = csp.as_object().expect("the CSP is a directive map, never null or one opaque string");
    map.iter()
        .map(|(name, value)| {
            let sources = value.as_str().expect("each directive is one string of sources");
            (name.clone(), sources.split_whitespace().map(String::from).collect())
        })
        .collect()
}

fn pinned() -> BTreeMap<String, Vec<String>> {
    [
        ("default-src", "'self'"),
        ("script-src", "'self'"),
        ("style-src", "'self' 'unsafe-inline'"),
        ("img-src", "'self' data: blob: http://127.0.0.1:*"),
        ("connect-src", "'self' ipc: http://ipc.localhost blob: http://127.0.0.1:* ws://127.0.0.1:*"),
        ("frame-src", "http://127.0.0.1:*"),
        ("object-src", "'none'"),
        ("base-uri", "'self'"),
        ("form-action", "'none'"),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v.split_whitespace().map(String::from).collect()))
    .collect()
}

#[test]
fn the_policy_is_exactly_the_pinned_directives() {
    assert_eq!(directives(), pinned());
}

#[test]
fn script_never_allows_eval_inline_or_data() {
    let all = directives();
    for (name, sources) in &all {
        assert!(!sources.iter().any(|s| s == "'unsafe-eval'" || s == "'wasm-unsafe-eval'"), "{name} allows eval");
    }
    let script = &all["script-src"];
    for banned in ["data:", "blob:", "'unsafe-inline'", "*", "http:", "https:"] {
        assert!(!script.iter().any(|s| s == banned), "script-src allows {banned}");
    }
}

#[test]
fn only_style_src_is_left_unhashed_by_tauri() {
    // A hash in style-src makes the browser ignore 'unsafe-inline', which xterm and the Whisper intro need.
    assert_eq!(security()["dangerousDisableAssetCspModification"], serde_json::json!(["style-src"]));
}

#[test]
fn every_remote_source_is_loopback() {
    for (name, sources) in directives() {
        for s in sources.iter().filter(|s| s.contains("://")) {
            assert!(
                s.starts_with("http://127.0.0.1:") || s.starts_with("ws://127.0.0.1:") || s == "http://ipc.localhost",
                "{name} reaches off the machine: {s}"
            );
        }
    }
}

#[test]
fn the_ui_build_emits_script_assets_as_files() {
    // The mic's capture worklet is a 305-byte `?url` import: under Vite's default inline limit it became a
    // `data:text/javascript` URL that `script-src 'self'` blocks. The build must keep script assets as files.
    let config = VITE.split("build:").nth(1).expect("vite.config.ts has a build block");
    assert!(config.contains("assetsInlineLimit: (file) => (SCRIPT_ASSET.test(file) ? false : undefined)"));
    assert!(VITE.contains("const SCRIPT_ASSET = /\\.m?js$/i;"));
}

//! Links open in the user's browser from the main window (the Tauri opener plugin, pinned), and only
//! from there: the transparent desktop companion window never gets the right to open anything.

const LIB: &str = include_str!("lib.rs");
const CARGO: &str = include_str!("../Cargo.toml");
const MAIN_CAPS: &str = include_str!("../capabilities/default.json");
const PRESENTER_CAPS: &str = include_str!("../capabilities/presenter.json");

fn permissions(caps: &str) -> Vec<String> {
    let v: serde_json::Value = serde_json::from_str(caps).expect("capability parses");
    v["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str().map(String::from)).collect()
}

#[test]
fn the_plugin_is_pinned_and_registered() {
    assert!(CARGO.contains("tauri-plugin-opener = \"=2.5.5\""), "pinned exactly");
    assert!(LIB.contains(".plugin(tauri_plugin_opener::init())"));
}

#[test]
fn only_the_main_window_may_open_links() {
    let main = permissions(MAIN_CAPS);
    // Opening http(s), mailto and tel links, and nothing more (no revealing files in Explorer).
    assert!(main.iter().any(|p| p == "opener:allow-open-url"));
    assert!(main.iter().any(|p| p == "opener:allow-default-urls"));
    assert!(!main.iter().any(|p| p == "opener:default" || p == "opener:allow-reveal-item-in-dir"));
    assert!(!permissions(PRESENTER_CAPS).iter().any(|p| p.starts_with("opener:")));
}

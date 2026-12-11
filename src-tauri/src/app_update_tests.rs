//! The in-app update contract, read from the files the build uses: the updater plugin is pinned and
//! registered, the config names the release endpoint and the release key, the bundle makes the signed updater
//! artifacts for the per-user NSIS setup, and only the main window may check or install.

const LIB: &str = include_str!("lib.rs");
const CARGO: &str = include_str!("../Cargo.toml");
const BUILD: &str = include_str!("../build.rs");
const CONF: &str = include_str!("../tauri.conf.json");
const OFFLINE_CONF: &str = include_str!("../tauri.offline.conf.json");
const MAIN_CAPS: &str = include_str!("../capabilities/default.json");
const OTHER_CAPS: [(&str, &str); 4] = [
    ("chat-widget", include_str!("../capabilities/chat-widget.json")),
    ("presenter", include_str!("../capabilities/presenter.json")),
    ("stage-preview", include_str!("../capabilities/stage-preview.json")),
    ("talk-box", include_str!("../capabilities/talk-box.json")),
];

/// The release signing key's public half (minisign key id BD8331022439574F).
const RELEASE_PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEJEODMzMTAyMjQzOTU3NEYKUldSUFZ6a2tBakdEdlRsQllwck1IbXFaTmJCTDRNMkFreVU3dHRRTXlUUkZmYkMwZkpGcS9qam0K";
const RELEASE_ENDPOINT: &str = "https://github.com/Isekai-Media/MyNakama/releases/latest/download/latest.json";
const UPDATE_PERMISSIONS: [&str; 2] = ["allow-update-check", "allow-update-install"];

fn json(text: &str) -> serde_json::Value {
    serde_json::from_str(text).expect("parses")
}

fn permissions(caps: &str) -> Vec<String> {
    json(caps)["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str().map(String::from)).collect()
}

#[test]
fn the_updater_plugin_is_pinned_and_registered_with_its_commands() {
    // Pinned exactly, on the TLS the OS already has (no bundled TLS stack to build or ship).
    assert!(CARGO.contains("tauri-plugin-updater = { version = \"=2.12.0\", default-features = false, features = [\"native-tls\", \"system-proxy\"] }"));
    assert!(LIB.contains(".plugin(tauri_plugin_updater::Builder::new().build())"));
    assert!(LIB.contains(".manage(app_update::PendingUpdate::default())"));
    for command in ["app_update::update_check", "app_update::update_install"] {
        assert!(LIB.contains(command), "{command} is in the invoke handler");
    }
    for command in ["\"update_check\"", "\"update_install\""] {
        assert!(BUILD.contains(command), "{command} is in the app's command list");
    }
}

#[test]
fn the_config_names_the_release_endpoint_and_the_release_key() {
    let updater = &json(CONF)["plugins"]["updater"];
    assert_eq!(updater["endpoints"], serde_json::json!([RELEASE_ENDPOINT]));
    assert_eq!(updater["pubkey"], RELEASE_PUBKEY);
    assert_eq!(updater["windows"]["installMode"], "passive", "a progress bar, no questions, then the relaunch");
    // Plain http and invalid certificates are only ever allowed in a local test overlay.
    for key in ["dangerousInsecureTransportProtocol", "dangerousAcceptInvalidCerts", "dangerousAcceptInvalidHostnames"] {
        assert!(updater.get(key).is_none(), "{key} is never in the shipped config");
    }
    assert!(json(OFFLINE_CONF).get("plugins").is_none(), "the offline build keeps the same updater");
}

#[test]
fn the_bundle_makes_signed_updater_artifacts_for_the_per_user_setup() {
    let bundle = &json(CONF)["bundle"];
    assert_eq!(bundle["createUpdaterArtifacts"], true);
    assert_eq!(bundle["windows"]["nsis"]["installMode"], "currentUser");
}

#[test]
fn only_the_main_window_may_check_or_install_an_update() {
    let main = permissions(MAIN_CAPS);
    for permission in UPDATE_PERMISSIONS {
        assert!(main.iter().any(|p| p == permission), "main has {permission}");
    }
    // The plugin's own JS commands are never granted: the app's two commands are the only door.
    assert!(!main.iter().any(|p| p.starts_with("updater:") || p.starts_with("process:")));
    for (name, caps) in OTHER_CAPS {
        let granted = permissions(caps);
        assert!(
            !granted.iter().any(|p| UPDATE_PERMISSIONS.contains(&p.as_str()) || p.starts_with("updater:") || p.starts_with("process:")),
            "{name} may not update: {granted:?}"
        );
    }
}

//! The installer's contract, read from the files the bundler uses (tauri.conf.json, nsis/hooks.nsh,
//! nsis/English.nsh): a per-user one-click NSIS installer whose uninstaller keeps the companion's
//! memories unless the user ticks the box, with nothing from this machine in it.

const CONF: &str = include_str!("../tauri.conf.json");
const HOOKS: &str = include_str!("../nsis/hooks.nsh");
const ENGLISH: &str = include_str!("../nsis/English.nsh");

/// Every string Tauri 2.11's NSIS template reads (`$(key)`): a custom language file replaces the
/// default one whole, so a missing key would show blank in the installer.
const TEMPLATE_KEYS: [&str; 27] = [
    "addOrReinstall", "alreadyInstalled", "alreadyInstalledLong", "appRunning", "appRunningOkKill",
    "chooseMaintenanceOption", "choowHowToInstall", "createDesktop", "dontUninstall", "dontUninstallDowngrade",
    "failedToKillApp", "installingWebview2", "newerVersionInstalled", "older", "olderOrUnknownVersionInstalled",
    "silentDowngrades", "unableToUninstall", "uninstallApp", "uninstallBeforeInstalling", "unknown",
    "webview2AbortError", "webview2DownloadError", "webview2DownloadSuccess", "webview2Downloading",
    "webview2InstallError", "webview2InstallSuccess", "deleteAppData",
];

fn conf() -> serde_json::Value {
    serde_json::from_str(CONF).expect("tauri.conf.json parses")
}

#[test]
fn a_per_user_nsis_installer_with_the_hooks_and_the_plain_english() {
    let c = conf();
    let targets: Vec<&str> = c["bundle"]["targets"].as_array().unwrap().iter().filter_map(|t| t.as_str()).collect();
    assert!(targets.contains(&"nsis"), "the one-click installer is NSIS: {targets:?}");
    let nsis = &c["bundle"]["windows"]["nsis"];
    assert_eq!(nsis["installMode"], "currentUser", "no admin prompt: a per-user install");
    assert_eq!(nsis["installerHooks"], "nsis/hooks.nsh");
    assert_eq!(nsis["customLanguageFiles"]["English"], "nsis/English.nsh");
    assert_eq!(nsis["languages"], serde_json::json!(["English"]));
}

#[test]
fn the_uninstaller_deletes_memories_only_when_ticked_and_never_on_an_update() {
    assert!(HOOKS.contains("!macro NSIS_HOOK_POSTUNINSTALL"));
    assert!(HOOKS.contains("${If} $DeleteAppDataCheckboxState = 1"));
    assert!(HOOKS.contains("${AndIf} $UpdateMode <> 1"));
    // The folder the app itself uses: NAKAMA_DATA_DIR when set, else the profile's .nakama.
    assert!(HOOKS.contains("ReadEnvStr $0 NAKAMA_DATA_DIR"));
    assert!(HOOKS.contains("$PROFILE\\.nakama"));
    assert_eq!(HOOKS.matches("RmDir /r").count(), 1, "one removal, inside the ticked branch");
}

#[test]
fn the_uninstaller_takes_nakama_off_windows_start_but_never_on_an_update() {
    // The value the Settings switch writes (start_with_windows.rs): removed on a real uninstall, ticked or not,
    // so no dead start entry is left behind; an update keeps it, since the user's choice still stands.
    let line = format!(
        "DeleteRegValue HKCU \"{}\" \"{}\"",
        crate::start_with_windows::RUN_KEY,
        crate::start_with_windows::VALUE_NAME
    );
    assert_eq!(HOOKS.matches(line.as_str()).count(), 1, "{line}");
    let hook = HOOKS.split("!macro NSIS_HOOK_POSTUNINSTALL").nth(1).unwrap().split("!macroend").next().unwrap();
    let at = hook.find(line.as_str()).expect("inside the uninstall hook");
    let guard = hook[..at].rfind("${If} $UpdateMode <> 1").expect("behind its own not-an-update guard");
    assert!(!hook[guard..at].contains("DeleteAppDataCheckboxState"), "not only when the memories box is ticked");
}

#[test]
fn every_template_string_is_there_and_the_box_says_what_it_does() {
    for key in TEMPLATE_KEYS {
        assert!(ENGLISH.contains(&format!("LangString {key} ${{LANG_ENGLISH}} \"")), "missing {key}");
    }
    assert!(ENGLISH.contains("LangString deleteAppData ${LANG_ENGLISH} \"Also delete my companion's memories\""));
}

#[test]
fn nothing_from_this_machine_ships() {
    // The user's own folder name is read at test time, so no name is written into the repo.
    let user = std::env::var("USERNAME").or_else(|_| std::env::var("USER")).unwrap_or_default();
    let mut markers: Vec<String> = ["C:\\Users", "C:/Users", "Documents\\GitHub", "Documents/GitHub"].map(String::from).to_vec();
    if !user.is_empty() { markers.extend([format!("\\{user}"), format!("/{user}")]); }
    for (name, text) in [("tauri.conf.json", CONF), ("hooks.nsh", HOOKS), ("English.nsh", ENGLISH)] {
        for marker in &markers {
            assert!(!text.contains(marker.as_str()), "{name} carries a machine path ({marker})");
        }
    }
}

#[test]
fn the_words_fit_both_kinds_of_user() {
    let c = conf();
    let short = c["bundle"]["shortDescription"].as_str().unwrap();
    assert!(!short.to_lowercase().contains("co-host"), "not stream-only: {short}");
}

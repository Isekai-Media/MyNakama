use std::sync::{Arc, Mutex};
use std::thread;

use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, Runtime};

use crate::{app_exit, daemon_endpoint, daemon_http, daemon_ownership::DaemonMode, window};

const TRAY_ID: &str = "nakama";
const TOOLTIP: &str = "Nakama";
const OPEN_ID: &str = "open";
const QUIT_ID: &str = "quit";
const QUIT_LABEL: &str = "Quit Nakama";
const QUIT_LABEL_ATTACHED: &str = "Quit Nakama (the background daemon keeps running)";
const TOOLTIP_ATTACHED: &str = "Nakama: attached to a background daemon it did not start";
const PROFILE_ID_PREFIX: &str = "profile:";
const PROFILE_PATH: &str = "/api/profile";
const HTTP_OK: u16 = 200;
/// The profile ids the daemon accepts (settings/profile.ts), with their menu labels.
const PROFILES: [(&str, &str); 2] = [("streamer", "Streamer"), ("desktop", "Desktop")];
/// The profile an older daemon (one with no `choices` in its snapshot) offers, and the one the tray
/// offers before the daemon has answered.
const STREAMER_PROFILE: &str = "streamer";
const COMING_SOON_SUFFIX: &str = " (coming soon)";
const BRAIN_ID: &str = "no-brain";
const BRAIN_LABEL: &str = "No brain yet";
const ONBOARDING_PATH: &str = "/api/onboarding";
/// The daemon's Brain word that shows the line (contracts/src/onboarding.ts `ARRIVAL_BRAIN`).
const BRAIN_NONE: &str = "none";
/// The line's place in the menu: right under "Open Nakama".
const BRAIN_POSITION: usize = 1;
/// The event that sends the main window's page to Settings › Brain; it routes itself, so no reload drops a live mic.
/// Pinned to contracts/src/onboarding.ts `OPEN_BRAIN_SETTINGS_EVENT` by a test below.
const OPEN_BRAIN_EVENT: &str = "open-brain-settings";
const MIC_ID: &str = "mic";
/// The daemon's mic bit (contracts/src/voice.ts `MIC_WANTED_ROUTE`, pinned by a test below): the page obeys it.
const MIC_PATH: &str = "/api/voice/mic";
const MIC_LABEL: &str = "Mic on";
const MIC_LABEL_ATTACHED: &str = "Mic (can't change it: attached to a background daemon)";

/// One profile item of the tray menu: its text, and whether it can be clicked. A profile the daemon
/// does not offer says so and is disabled; it is still listed, so an install already saved on it
/// shows its own item checked.
fn profile_item(label: &str, offered: bool) -> (String, bool) {
    if offered {
        (label.to_string(), true)
    } else {
        (format!("{label}{COMING_SOON_SUFFIX}"), false)
    }
}

/// What the tray shows, read from the daemon's `GET /api/profile`: the saved profile and the
/// profiles this build offers. The daemon answers "is desktop offered?"; the shell keeps no flag.
#[derive(Debug, PartialEq)]
struct TrayProfile {
    profile: Option<String>,
    offered: Vec<String>,
}

impl TrayProfile {
    /// Before the daemon has answered: nothing checked, only the streamer profile offered.
    fn unknown() -> Self {
        TrayProfile { profile: None, offered: vec![STREAMER_PROFILE.to_string()] }
    }

    fn offers(&self, id: &str) -> bool {
        self.offered.iter().any(|o| o == id)
    }
}

/// The profile check items. The daemon is the only source of truth: the checks, labels and
/// enabled states are re-read from `GET /api/profile` when the pointer enters the icon, so a
/// switch made in Settings shows here.
struct ProfileChecks<R: Runtime>(Vec<(&'static str, &'static str, CheckMenuItem<R>)>);

impl<R: Runtime> ProfileChecks<R> {
    fn show(&self, view: &TrayProfile) {
        for (id, label, item) in &self.0 {
            let (text, enabled) = profile_item(label, view.offers(id));
            let _ = item.set_text(text);
            let _ = item.set_enabled(enabled);
            let _ = item.set_checked(view.profile.as_deref() == Some(*id));
        }
    }

    /// A down daemon or a refused read: only the checks are cleared; the offer stays as last read.
    fn uncheck(&self) {
        for (_, _, item) in &self.0 {
            let _ = item.set_checked(false);
        }
    }
}

/// The "No brain yet" line: in the menu only while the daemon's Brain word (`brain` on `GET /api/onboarding`, the same
/// word the Arrive card reads) is `none`. A menu item cannot be hidden, so the line is inserted and removed.
struct BrainLine<R: Runtime> {
    menu: Menu<R>,
    item: MenuItem<R>,
    shown: Mutex<bool>,
}

impl<R: Runtime> BrainLine<R> {
    fn show(&self, none: bool) {
        let Ok(mut shown) = self.shown.lock() else { return };
        if none == *shown {
            return;
        }
        let done = if none { self.menu.insert(&self.item, BRAIN_POSITION) } else { self.menu.remove(&self.item) };
        match done {
            Ok(()) => *shown = none,
            Err(err) => eprintln!("[nakama] tray brain line could not change: {err}"),
        }
    }
}

/// The "Mic on" line: checked from the daemon's mic bit (`GET /api/voice/mic`), and a click asks the
/// daemon for the other state; the main window's page obeys the daemon, hidden or shown. The shell keeps no mic flag.
/// On an attached daemon (one this launch did not start, so it refuses this launch's panel proof) the line says it
/// cannot change the mic and cannot be clicked.
struct MicLine<R: Runtime> {
    item: CheckMenuItem<R>,
    mode: Mutex<DaemonMode>,
}

impl<R: Runtime> MicLine<R> {
    fn mode(&self) -> DaemonMode {
        self.mode.lock().map(|m| *m).unwrap_or(DaemonMode::None)
    }

    fn show(&self, on: Option<bool>) {
        let (text, enabled, checked) = mic_item(self.mode(), on);
        let _ = self.item.set_text(text);
        let _ = self.item.set_enabled(enabled);
        let _ = self.item.set_checked(checked);
    }
}

/// The mic line's text, whether it can be clicked, and whether it is checked. `on` None = the daemon did not answer.
fn mic_item(mode: DaemonMode, on: Option<bool>) -> (&'static str, bool, bool) {
    match mode {
        DaemonMode::Attached => (MIC_LABEL_ATTACHED, false, on == Some(true)),
        DaemonMode::Owned | DaemonMode::None => (MIC_LABEL, true, on == Some(true)),
    }
}

/// `{"on": true | false, "seq": n, ...}` → the bit; anything else (an older daemon's 404 body, not JSON) is None.
fn mic_on_in(snapshot: &str) -> Option<bool> {
    serde_json::from_str::<serde_json::Value>(snapshot).ok()?.get("on")?.as_bool()
}

/// The tray: "Open Nakama", "No brain yet" (only while there is none), "Mic on", the profile switch (the same choice as
/// Settings) and "Quit Nakama" (closing the window only hides it).
pub fn install<R: Runtime>(app: &tauri::App<R>) -> tauri::Result<()> {
    let handle = app.handle();
    let open = MenuItem::with_id(handle, OPEN_ID, "Open Nakama", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(handle)?;
    let quit_separator = PredefinedMenuItem::separator(handle)?;
    let quit = MenuItem::with_id(handle, QUIT_ID, QUIT_LABEL, true, None::<&str>)?;
    let brain_item = MenuItem::with_id(handle, BRAIN_ID, BRAIN_LABEL, true, None::<&str>)?;
    let mut checks = Vec::with_capacity(PROFILES.len());
    let before = TrayProfile::unknown();
    for (id, label) in PROFILES {
        let (text, enabled) = profile_item(label, before.offers(id));
        let item = CheckMenuItem::with_id(
            handle,
            format!("{PROFILE_ID_PREFIX}{id}"),
            text,
            enabled,
            false,
            None::<&str>,
        )?;
        checks.push((id, label, item));
    }
    let checks = Arc::new(ProfileChecks(checks));
    let mic_item = CheckMenuItem::with_id(handle, MIC_ID, MIC_LABEL, true, false, None::<&str>)?;
    let mic_separator = PredefinedMenuItem::separator(handle)?;
    let mut items: Vec<&dyn IsMenuItem<R>> = vec![&open, &separator, &mic_item, &mic_separator];
    items.extend(checks.0.iter().map(|(_, _, item)| item as &dyn IsMenuItem<R>));
    items.push(&quit_separator);
    items.push(&quit);
    let menu = Menu::with_items(handle, &items)?;
    let brain = Arc::new(BrainLine { menu: menu.clone(), item: brain_item, shown: Mutex::new(false) });
    let mic = Arc::new(MicLine { item: mic_item, mode: Mutex::new(DaemonMode::None) });

    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(TOOLTIP)
        .menu(&menu)
        .show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    let on_menu = Arc::clone(&checks);
    let on_icon = Arc::clone(&checks);
    let brain_on_icon = Arc::clone(&brain);
    let mic_on_menu = Arc::clone(&mic);
    let mic_on_icon = Arc::clone(&mic);
    tray.on_menu_event(move |app, event| {
        let id = event.id().as_ref();
        if id == OPEN_ID {
            window::focus_main(app);
        } else if id == MIC_ID {
            // A disabled line (an attached daemon) sends no event; the daemon also refuses this launch's proof there.
            toggle_mic(Arc::clone(&mic_on_menu));
        } else if id == BRAIN_ID {
            open_brain_settings(app);
        } else if id == QUIT_ID {
            app_exit::quit(app);
        } else if let Some(profile) = id.strip_prefix(PROFILE_ID_PREFIX) {
            // A disabled item sends no event; the daemon also refuses a profile it does not offer.
            switch_profile(Arc::clone(&on_menu), profile.to_string());
        }
    })
    .on_tray_icon_event(move |tray, event| match event {
        TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } => window::focus_main(tray.app_handle()),
        TrayIconEvent::Enter { .. } => {
            refresh(Arc::clone(&on_icon));
            refresh_brain(Arc::clone(&brain_on_icon));
            refresh_mic(Arc::clone(&mic_on_icon));
        }
        _ => {}
    })
    .build(handle)?;

    refresh(checks);
    refresh_brain(brain);
    refresh_mic(Arc::clone(&mic));
    app.manage(QuitItem(quit));
    app.manage(MicItem(mic));
    Ok(())
}

/// The tray's quit item, kept so its label can tell the truth once the daemon's owner is known.
struct QuitItem<R: Runtime>(MenuItem<R>);
/// The mic line, kept so it can say an attached daemon's mic cannot be changed from here.
struct MicItem<R: Runtime>(Arc<MicLine<R>>);

/// The quit label and tooltip for who runs the daemon: an attached one is said plainly.
fn wording(mode: DaemonMode) -> (&'static str, &'static str) {
    match mode {
        DaemonMode::Attached => (QUIT_LABEL_ATTACHED, TOOLTIP_ATTACHED),
        DaemonMode::Owned | DaemonMode::None => (QUIT_LABEL, TOOLTIP),
    }
}

/// Repaint the quit item and the tooltip for `mode` (no tray: nothing to do).
pub fn show_mode<R: Runtime>(app: &tauri::AppHandle<R>, mode: DaemonMode) {
    let (label, tooltip) = wording(mode);
    if let Some(item) = app.try_state::<QuitItem<R>>() {
        let _ = item.0.set_text(label);
    }
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(tooltip));
    }
    if let Some(mic) = app.try_state::<MicItem<R>>() {
        if let Ok(mut held) = mic.0.mode.lock() {
            *held = mode;
        }
        refresh_mic(Arc::clone(&mic.0));
    }
}

/// Network off the UI thread. A down daemon or an older one (no mic route) leaves the line unchecked.
fn refresh_mic<R: Runtime>(line: Arc<MicLine<R>>) {
    thread::spawn(move || line.show(current_mic()));
}

fn current_mic() -> Option<bool> {
    let url = daemon_endpoint::url().ok()?;
    match daemon_http::request(&url, "GET", MIC_PATH, None) {
        Ok((HTTP_OK, snapshot)) => mic_on_in(&snapshot),
        _ => None,
    }
}

/// Ask the daemon for the other state than it holds now, then repaint from its answer (a check item toggles itself on
/// click, so the daemon's word always repaints it). A refused or failed ask repaints from a fresh read.
fn toggle_mic<R: Runtime>(line: Arc<MicLine<R>>) {
    thread::spawn(move || {
        let Some(now) = current_mic() else {
            eprintln!("[nakama] tray mic: the daemon did not answer");
            line.show(None);
            return;
        };
        let body = serde_json::json!({ "on": !now }).to_string();
        let result = daemon_endpoint::url().and_then(|url| daemon_http::request(&url, "PUT", MIC_PATH, Some(&body)));
        let shown = match result {
            Ok((HTTP_OK, snapshot)) => mic_on_in(&snapshot),
            Ok((status, detail)) => {
                eprintln!("[nakama] tray mic change refused ({status}): {detail}");
                current_mic()
            }
            Err(err) => {
                eprintln!("[nakama] tray mic change failed: {err}");
                current_mic()
            }
        };
        line.show(shown);
    });
}

/// Network off the UI thread; a down daemon leaves both items unchecked.
fn refresh<R: Runtime>(checks: Arc<ProfileChecks<R>>) {
    thread::spawn(move || show(&checks, current_profile()));
}

fn show<R: Runtime>(checks: &ProfileChecks<R>, view: Option<TrayProfile>) {
    match view {
        Some(view) => checks.show(&view),
        None => checks.uncheck(),
    }
}

/// Show the main window, then tell its page to open Settings › Brain. Only the main window is sent the event.
fn open_brain_settings<R: Runtime>(app: &tauri::AppHandle<R>) {
    window::focus_main(app);
    if let Err(err) = app.emit_to(window::MAIN_LABEL, OPEN_BRAIN_EVENT, ()) {
        eprintln!("[nakama] tray could not ask for Settings › Brain: {err}");
    }
}

/// Network off the UI thread. A down daemon, a refused read or an older daemon shows no line.
fn refresh_brain<R: Runtime>(line: Arc<BrainLine<R>>) {
    thread::spawn(move || {
        let none = daemon_endpoint::url()
            .and_then(|url| daemon_http::request(&url, "GET", ONBOARDING_PATH, None))
            .map(|(status, body)| status == HTTP_OK && brain_is_none(&body))
            .unwrap_or(false);
        line.show(none);
    });
}

/// `{"brain": "ready" | "none" | "asking", ...}` → whether the line shows. Only `none` shows it; `ready`, `asking`, an
/// absent word (an older daemon) or a body that is not JSON shows nothing.
fn brain_is_none(snapshot: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(snapshot)
        .ok()
        .and_then(|v| v.get("brain").and_then(|b| b.as_str()).map(|b| b == BRAIN_NONE))
        .unwrap_or(false)
}

fn switch_profile<R: Runtime>(checks: Arc<ProfileChecks<R>>, profile: String) {
    thread::spawn(move || {
        let body = serde_json::json!({ "profile": profile }).to_string();
        let result = daemon_endpoint::url()
            .and_then(|url| daemon_http::request(&url, "PUT", PROFILE_PATH, Some(&body)));
        let shown = match result {
            Ok((HTTP_OK, snapshot)) => profile_in(&snapshot),
            Ok((status, detail)) => {
                eprintln!("[nakama] tray profile switch refused ({status}): {detail}");
                current_profile()
            }
            Err(err) => {
                eprintln!("[nakama] tray profile switch failed: {err}");
                current_profile()
            }
        };
        // A check item toggles itself on click; always repaint from the daemon's answer.
        show(&checks, shown);
    });
}

fn current_profile() -> Option<TrayProfile> {
    let url = daemon_endpoint::url().ok()?;
    match daemon_http::request(&url, "GET", PROFILE_PATH, None) {
        Ok((HTTP_OK, snapshot)) => profile_in(&snapshot),
        _ => None,
    }
}

/// `{"profile": "streamer" | "desktop" | null, "choices"?: [{"id", "available"}], ...}` → the
/// profile (if chosen and known) and the profiles offered. No `choices` is an older daemon, which
/// offers the streamer profile only (contracts/src/modules.ts `profileOffered`).
fn profile_in(snapshot: &str) -> Option<TrayProfile> {
    let value: serde_json::Value = serde_json::from_str(snapshot).ok()?;
    let known = |id: &str| PROFILES.iter().any(|(p, _)| *p == id);
    let profile = value
        .get("profile")
        .and_then(|p| p.as_str())
        .filter(|p| known(p))
        .map(str::to_string);
    let offered = match value.get("choices").and_then(|c| c.as_array()) {
        None => vec![STREAMER_PROFILE.to_string()],
        Some(choices) => choices
            .iter()
            .filter(|c| c.get("available").and_then(|a| a.as_bool()) == Some(true))
            .filter_map(|c| c.get("id").and_then(|id| id.as_str()))
            .filter(|id| known(id))
            .map(str::to_string)
            .collect(),
    };
    Some(TrayProfile { profile, offered })
}

#[cfg(test)]
mod tests {
    use super::{
        brain_is_none, mic_item, mic_on_in, profile_in, profile_item, wording, DaemonMode, TrayProfile, MIC_LABEL, MIC_PATH,
        OPEN_BRAIN_EVENT, PROFILES, QUIT_LABEL, TOOLTIP,
    };

    const BOTH: &str = r#"[{"id":"streamer","available":true},{"id":"desktop","available":true}]"#;

    fn view(profile: Option<&str>, offered: &[&str]) -> Option<TrayProfile> {
        Some(TrayProfile {
            profile: profile.map(str::to_string),
            offered: offered.iter().map(|o| o.to_string()).collect(),
        })
    }

    fn items(snapshot: &str) -> Vec<(String, bool)> {
        let view = profile_in(snapshot).unwrap();
        PROFILES.iter().map(|(id, label)| profile_item(label, view.offers(id))).collect()
    }

    #[test]
    fn an_attached_daemon_is_said_in_the_tray() {
        let (label, tooltip) = wording(DaemonMode::Attached);
        assert!(label.contains("keeps running"));
        assert!(tooltip.contains("did not start"));
        assert_eq!(wording(DaemonMode::Owned), (QUIT_LABEL, TOOLTIP));
        assert_eq!(wording(DaemonMode::None), (QUIT_LABEL, TOOLTIP));
    }

    #[test]
    fn reads_the_profile_and_the_offer_from_the_daemon_snapshot() {
        let snap = format!(r#"{{"profile":"desktop","profiles":["streamer","desktop"],"modules":[],"choices":{BOTH}}}"#);
        assert_eq!(profile_in(&snap), view(Some("desktop"), &["streamer", "desktop"]));
        assert_eq!(profile_in(&format!(r#"{{"profile":null,"choices":{BOTH}}}"#)), view(None, &["streamer", "desktop"]));
        assert_eq!(profile_in(r#"{"profile":"mascot","choices":[]}"#), view(None, &[]));
        assert_eq!(profile_in("not json"), None);
    }

    #[test]
    fn the_daemon_offers_desktop_and_the_tray_follows() {
        let snap = format!(r#"{{"profile":"streamer","choices":{BOTH}}}"#);
        assert_eq!(items(&snap), vec![("Streamer".to_string(), true), ("Desktop".to_string(), true)]);
    }

    #[test]
    fn a_profile_the_daemon_does_not_offer_is_coming_soon_and_cannot_be_picked() {
        let closed = r#"{"profile":"streamer","choices":[{"id":"streamer","available":true},{"id":"desktop","available":false}]}"#;
        assert_eq!(items(closed), vec![("Streamer".to_string(), true), ("Desktop (coming soon)".to_string(), false)]);
    }

    #[test]
    fn an_older_daemon_with_no_choices_offers_the_streamer_profile_only() {
        assert_eq!(profile_in(r#"{"profile":"streamer","modules":[]}"#), view(Some("streamer"), &["streamer"]));
        assert_eq!(Some(TrayProfile::unknown()), view(None, &["streamer"]));
    }

    #[test]
    fn a_saved_desktop_profile_is_shown_checked_even_when_not_offered() {
        let saved = profile_in(r#"{"profile":"desktop","choices":[{"id":"desktop","available":false}]}"#).unwrap();
        assert_eq!(saved.profile.as_deref(), Some("desktop"));
        assert!(!saved.offers("desktop"));
    }

    #[test]
    fn only_the_brain_word_none_shows_the_line() {
        assert!(brain_is_none(r#"{"needed":false,"completedAt":"2026-12-01T00:00:00Z","arrival":null,"brain":"none"}"#));
        assert!(!brain_is_none(r#"{"needed":false,"brain":"ready"}"#));
        assert!(!brain_is_none(r#"{"needed":false,"brain":"asking"}"#));
        assert!(!brain_is_none(r#"{"needed":false,"completedAt":null}"#), "an older daemon has no word: no line");
        assert!(!brain_is_none(r#"{"brain":null}"#));
        assert!(!brain_is_none("not json"));
    }

    #[test]
    fn the_brain_event_is_the_contracts_name() {
        let contracts = include_str!("../../packages/contracts/src/onboarding.ts");
        let line = format!("export const OPEN_BRAIN_SETTINGS_EVENT = '{OPEN_BRAIN_EVENT}';");
        assert!(contracts.contains(&line), "contracts/src/onboarding.ts must declare: {line}");
    }
    #[test]
    fn the_mic_line_reads_the_daemons_bit() {
        assert_eq!(mic_on_in(r#"{"on":true,"seq":3}"#), Some(true));
        assert_eq!(mic_on_in(r#"{"on":false,"seq":0}"#), Some(false));
        assert_eq!(mic_on_in(r#"{"on":false,"seq":4,"origin":"page-1"}"#), Some(false));
        assert_eq!(mic_on_in(r#"{"message":"Route PUT:/api/voice/mic not found"}"#), None, "an older daemon: no bit");
        assert_eq!(mic_on_in(r#"{"on":"yes"}"#), None);
        assert_eq!(mic_on_in("not json"), None);
    }

    #[test]
    fn the_mic_line_is_checked_by_the_daemon_and_says_an_attached_daemons_mic_cannot_change() {
        assert_eq!(mic_item(DaemonMode::Owned, Some(true)), (MIC_LABEL, true, true));
        assert_eq!(mic_item(DaemonMode::Owned, Some(false)), (MIC_LABEL, true, false));
        assert_eq!(mic_item(DaemonMode::None, None), (MIC_LABEL, true, false));
        let (label, enabled, checked) = mic_item(DaemonMode::Attached, Some(true));
        assert!(label.contains("can't change") && label.contains("attached"), "{label}");
        assert!(!enabled);
        assert!(checked, "it still shows the attached daemon's mic as it is");
    }

    #[test]
    fn the_mic_path_is_the_contracts_route() {
        let contracts = include_str!("../../packages/contracts/src/voice.ts");
        let line = format!("export const MIC_WANTED_ROUTE = '{MIC_PATH}';");
        assert!(contracts.contains(&line), "contracts/src/voice.ts must declare: {line}");
    }
}

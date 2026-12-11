//! What the desktop presenter window should be, read from the daemon (the only source of truth):
//! open only while the module registry's `desktop-presenter` is running (the desktop profile),
//! on the saved monitor or the main one when that display is gone, resting under fullscreen
//! when Settings → Sleep when fullscreen is on. While the module is held for the first run the plan is
//! read every HELD_TICK, so the window opens the moment the hold lifts (design § 11 step 2).

use std::time::Duration;

/// The module id in the daemon's registry (packages/daemon/src/settings/profileModules.ts).
pub const PRESENTER_MODULE: &str = "desktop-presenter";
const RUNNING: &str = "running";
/// How often the plan is read while the module is held for the first run and the window is closed.
pub const HELD_TICK: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Desired {
    pub open: bool,
    /// The daemon holds the module for now (`held` on its status, e.g. the first run is not done):
    /// it will run soon, so the plan is read quickly until it does.
    pub held: bool,
    /// The saved display id (Settings → Monitor); None = the main display.
    pub monitor: Option<String>,
    pub sleep_when_fullscreen: bool,
}

/// `GET /api/profile` + `GET /api/settings` bodies → the plan. Anything unreadable means closed.
pub fn desired(profile: &str, settings: &str) -> Desired {
    let profile: serde_json::Value = serde_json::from_str(profile).unwrap_or_default();
    let module = profile
        .get("modules")
        .and_then(|m| m.as_array())
        .and_then(|m| m.iter().find(|x| x.get("id").and_then(|v| v.as_str()) == Some(PRESENTER_MODULE)));
    let open = module.and_then(|m| m.get("state")).and_then(|s| s.as_str()) == Some(RUNNING);
    let held = !open && module.and_then(|m| m.get("held")).and_then(|h| h.as_str()).is_some_and(|h| !h.is_empty());
    let settings: serde_json::Value = serde_json::from_str(settings).unwrap_or_default();
    let companion = settings.get("settings").and_then(|s| s.get("companion"));
    let monitor = companion
        .and_then(|c| c.get("monitor"))
        .and_then(|m| m.as_str())
        .filter(|m| !m.is_empty())
        .map(str::to_string);
    let sleep_when_fullscreen = companion
        .and_then(|c| c.get("sleepWhenFullscreen"))
        .and_then(|s| s.as_bool())
        .unwrap_or(true);
    Desired { open, held, monitor, sleep_when_fullscreen }
}

/// One feed tick's worth of quick reads while the module is held: the plan every HELD_TICK, back as
/// soon as it is no longer held (opened, or turned off). The caller then skips its own sleep, so the
/// loop keeps its one-second beat.
pub fn while_held(mut fetch: impl FnMut() -> Desired, mut sleep: impl FnMut(Duration), feed_tick: Duration) -> Desired {
    let reads = (feed_tick.as_millis() / HELD_TICK.as_millis()).max(1);
    let mut plan = Desired { open: false, held: true, monitor: None, sleep_when_fullscreen: true };
    for _ in 0..reads {
        sleep(HELD_TICK);
        plan = fetch();
        if !plan.held {
            break;
        }
    }
    plan
}

/// Settings → Monitor: the saved display while it is connected, else the main one, else the first.
pub fn pick_monitor(saved: Option<&str>, displays: &[(String, bool)]) -> Option<usize> {
    saved
        .and_then(|id| displays.iter().position(|(d, _)| d == id))
        .or_else(|| displays.iter().position(|(_, primary)| *primary))
        .or_else(|| (!displays.is_empty()).then_some(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(state: &str) -> String {
        format!(r#"{{"profile":"desktop","profiles":["streamer","desktop"],"modules":[{{"id":"streamer-bot","state":"stopped"}},{{"id":"desktop-presenter","state":"{state}"}}]}}"#)
    }
    const SETTINGS: &str = r#"{"settings":{"companion":{"size":1,"monitor":"\\\\.\\DISPLAY2","quietHours":{"enabled":false,"start":"22:00","end":"08:00"},"sleepWhenFullscreen":true}}}"#;

    #[test]
    fn opens_only_while_the_module_runs() {
        assert!(desired(&profile("running"), SETTINGS).open);
        assert!(!desired(&profile("stopped"), SETTINGS).open);
        assert!(!desired(&profile("failed"), SETTINGS).open);
    }

    #[test]
    fn reads_the_monitor_and_the_sleep_switch() {
        let d = desired(&profile("running"), SETTINGS);
        assert_eq!(d.monitor.as_deref(), Some(r"\\.\DISPLAY2"));
        assert!(d.sleep_when_fullscreen);
    }

    #[test]
    fn an_unreachable_or_odd_daemon_means_closed_with_safe_defaults() {
        let d = desired("not json", "");
        assert_eq!(d, Desired { open: false, held: false, monitor: None, sleep_when_fullscreen: true });
        let no_prefs = desired(&profile("running"), r#"{"settings":{}}"#);
        assert!(no_prefs.open);
        assert_eq!(no_prefs.monitor, None);
        assert!(no_prefs.sleep_when_fullscreen);
    }

    #[test]
    fn a_module_held_for_the_first_run_is_closed_and_held() {
        let held = r#"{"modules":[{"id":"desktop-presenter","state":"stopped","held":"first-run"}]}"#;
        let d = desired(held, SETTINGS);
        assert!(!d.open);
        assert!(d.held);
        assert!(!desired(&profile("stopped"), SETTINGS).held, "stopped with no hold is not held");
        assert!(!desired(&profile("running"), SETTINGS).held, "running is never held");
        assert!(!desired("not json", "").held);
    }

    #[test]
    fn while_held_reads_quickly_and_returns_the_moment_the_hold_lifts() {
        let held = Desired { open: false, held: true, monitor: None, sleep_when_fullscreen: true };
        let open = Desired { open: true, held: false, ..held.clone() };
        let answers = [held.clone(), held.clone(), open.clone(), held.clone()];
        let (mut reads, mut slept) = (0, Duration::ZERO);
        let plan = while_held(|| { reads += 1; answers[reads - 1].clone() }, |d| slept += d, Duration::from_millis(1000));
        assert_eq!(plan, open);
        assert_eq!(reads, 3, "stops reading once it is no longer held");
        assert_eq!(slept, HELD_TICK * 3, "the window opens within one HELD_TICK of the release");
        assert!(HELD_TICK < Duration::from_secs(1));
    }

    #[test]
    fn while_held_spends_one_feed_tick_when_the_hold_stays() {
        let held = Desired { open: false, held: true, monitor: None, sleep_when_fullscreen: true };
        let (mut reads, mut slept) = (0, Duration::ZERO);
        let plan = while_held(|| { reads += 1; held.clone() }, |d| slept += d, Duration::from_millis(1000));
        assert!(plan.held);
        assert_eq!(reads, 4);
        assert_eq!(slept, Duration::from_millis(1000), "the loop keeps its one-second beat");
    }

    #[test]
    fn keeps_the_saved_monitor_falls_back_to_the_main_one() {
        let displays = vec![("A".to_string(), false), ("B".to_string(), true), ("C".to_string(), false)];
        assert_eq!(pick_monitor(Some("C"), &displays), Some(2));
        assert_eq!(pick_monitor(Some("gone"), &displays), Some(1));
        assert_eq!(pick_monitor(None, &displays), Some(1));
        assert_eq!(pick_monitor(None, &[("A".to_string(), false)]), Some(0));
        assert_eq!(pick_monitor(None, &[]), None);
    }
}

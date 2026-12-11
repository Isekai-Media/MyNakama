//! The window's first picture (the logo within a second): the daemon starts OFF the main
//! thread, so the window paints its page (the logo, drawn by `packages/ui/index.html` before any script) at once, and
//! the shell TELLS every page how the start stands: on each page's load and again when the start settles, it sets
//! `window.__nakamaShellStart` and fires `nakama-shell-start` (both orders deliver; no app command, so no new
//! permission). The page mounts the app on "ready" and says so in plain words on "failed" (packages/ui/src/boot).
//! Before this, the setup waited for the daemon on the main thread, and the window was a dark, unresponsive frame
//! for the whole start.
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{AppHandle, Manager, Runtime};

/// The page's global and event (packages/ui/src/boot/shellAsk.ts reads the same two names).
const GLOBAL: &str = "__nakamaShellStart";
const EVENT: &str = "nakama-shell-start";

#[derive(Debug, Clone, PartialEq)]
enum Phase {
    Starting,
    Ready,
    Failed(String),
}

/// Shared by the setup (which spawns the start), the page-load hook and `tell` (Tauri state).
#[derive(Clone)]
pub struct StartGate(Arc<(Mutex<Phase>, Instant)>);

impl Default for StartGate {
    fn default() -> Self {
        Self(Arc::new((Mutex::new(Phase::Starting), Instant::now())))
    }
}

/// What the page reads: `state` is "starting", "ready" or "failed"; `reason` only when failed.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct StartReply {
    pub state: &'static str,
    pub reason: Option<String>,
    #[serde(rename = "elapsedMs")]
    pub elapsed_ms: u64,
}

impl StartGate {
    pub fn ready(&self) {
        self.settle(Phase::Ready);
    }

    pub fn fail(&self, reason: impl Into<String>) {
        self.settle(Phase::Failed(reason.into()));
    }

    /// The first word stands: a start is settled once (a later word is a bug, never a change of story).
    fn settle(&self, to: Phase) {
        if let Ok(mut phase) = self.0 .0.lock() {
            if *phase == Phase::Starting {
                *phase = to;
            }
        }
    }

    pub fn reply(&self) -> StartReply {
        let phase = self.0 .0.lock().map(|p| p.clone()).unwrap_or(Phase::Starting);
        let elapsed_ms = self.0 .1.elapsed().as_millis() as u64;
        match phase {
            Phase::Starting => StartReply { state: "starting", reason: None, elapsed_ms },
            Phase::Ready => StartReply { state: "ready", reason: None, elapsed_ms },
            Phase::Failed(reason) => StartReply { state: "failed", reason: Some(reason), elapsed_ms },
        }
    }
}

impl StartGate {
    /// The script that tells a page the start as it stands: the reply as a JSON literal (serde-escaped), then the event.
    pub fn script(&self) -> String {
        let reply = serde_json::to_string(&self.reply()).unwrap_or_else(|_| "null".into());
        format!("window.{GLOBAL}={reply};window.dispatchEvent(new Event('{EVENT}'));")
    }
}

/// Tells every open window how the start stands (called once the start settles; each page's load tells it too).
pub fn tell<R: Runtime>(app: &AppHandle<R>) {
    let script = app.state::<StartGate>().script();
    for window in app.webview_windows().values() {
        let _ = window.eval(&script);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_start_begins_starting() {
        let r = StartGate::default().reply();
        assert_eq!(r.state, "starting");
        assert_eq!(r.reason, None);
    }

    #[test]
    fn ready_is_said_once_and_stands() {
        let g = StartGate::default();
        g.ready();
        g.fail("late");
        assert_eq!(g.reply().state, "ready");
        assert_eq!(g.reply().reason, None);
    }

    #[test]
    fn a_failure_carries_its_reason_and_stands() {
        let g = StartGate::default();
        g.fail("Bundled daemon did not become healthy within the startup deadline (60.0 s)");
        g.ready();
        let r = g.reply();
        assert_eq!(r.state, "failed");
        assert!(r.reason.unwrap().contains("startup deadline"));
    }

    #[test]
    fn the_reply_is_the_pages_json_shape() {
        let v = serde_json::to_value(StartGate::default().reply()).unwrap();
        assert_eq!(v["state"], "starting");
        assert!(v["elapsedMs"].is_u64());
        assert!(v["reason"].is_null());
    }

    #[test]
    fn the_script_sets_the_global_then_fires_the_event() {
        let g = StartGate::default();
        g.fail("it said \"no\" </script>");
        let s = g.script();
        assert!(s.starts_with("window.__nakamaShellStart={"));
        assert!(s.contains(r#""state":"failed""#));
        assert!(s.contains(r#"it said \"no\""#), "the reason is a JSON string, escaped: {s}");
        assert!(s.ends_with("window.dispatchEvent(new Event('nakama-shell-start'));"));
    }

    #[test]
    fn clones_share_one_start() {
        let g = StartGate::default();
        let h = g.clone();
        h.ready();
        assert_eq!(g.reply().state, "ready");
    }
}

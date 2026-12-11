//! The shell's start steps (contract LT1, 2026-11-03): the process start, the setup, the daemon attached
//! or spawned and healthy, the webview's first page. Each is timed against one origin taken at `run()`
//! and posted to the daemon's `POST /api/diagnostics/load-steps` as `source: "shell"`, one run per
//! process start. Names and milliseconds only; a post that fails is logged and dropped, never retried
//! into the start path.
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

const LOAD_STEPS_PATH: &str = "/api/diagnostics/load-steps";

#[derive(Debug, Clone, PartialEq)]
struct Step {
    step: &'static str,
    start_epoch_ms: f64,
    duration_ms: f64,
}

struct Inner {
    run: String,
    origin: Instant,
    origin_epoch_ms: f64,
    pending: Mutex<Vec<Step>>,
    setup_done: Mutex<Option<Instant>>,
    page_seen: AtomicBool,
    daemon_up: AtomicBool,
}

/// Shared by the setup, the sidecar and the page-load hook (Tauri state).
#[derive(Clone)]
pub struct ShellSteps(Arc<Inner>);

impl ShellSteps {
    /// The origin: call first thing in `run()`.
    pub fn start() -> Self {
        let origin_epoch_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs_f64() * 1000.0)
            .unwrap_or(0.0);
        Self(Arc::new(Inner {
            run: run_id(origin_epoch_ms),
            origin: Instant::now(),
            origin_epoch_ms,
            pending: Mutex::new(Vec::new()),
            setup_done: Mutex::new(None),
            page_seen: AtomicBool::new(false),
            daemon_up: AtomicBool::new(false),
        }))
    }

    pub fn origin(&self) -> Instant {
        self.0.origin
    }

    /// Records `step` from `since` to now (never negative).
    pub fn record(&self, step: &'static str, since: Instant) {
        let now = Instant::now();
        let start_epoch_ms = self.0.origin_epoch_ms
            + since.saturating_duration_since(self.0.origin).as_secs_f64() * 1000.0;
        let duration_ms = now.saturating_duration_since(since).as_secs_f64() * 1000.0;
        if let Ok(mut pending) = self.0.pending.lock() {
            pending.push(Step { step, start_epoch_ms, duration_ms });
        }
    }

    /// The setup is over: what follows (the first page) is timed from here.
    pub fn mark_setup_done(&self) {
        if let Ok(mut done) = self.0.setup_done.lock() {
            *done = Some(Instant::now());
        }
    }

    pub fn setup_done(&self) -> Option<Instant> {
        self.0.setup_done.lock().ok().and_then(|d| *d)
    }

    /// True once: the main window's first finished page (a reload is not a start).
    pub fn first_page(&self) -> bool {
        !self.0.page_seen.swap(true, Ordering::SeqCst)
    }

    /// The daemon answers (spawned and healthy, or attached): from here the steps can be posted. The window's page may
    /// finish before the daemon does (the start runs off the main thread), so a post before this would only be lost.
    pub fn mark_daemon_up(&self) {
        self.0.daemon_up.store(true, Ordering::SeqCst);
    }

    pub fn can_post(&self) -> bool {
        self.0.daemon_up.load(Ordering::SeqCst)
    }

    /// The recorded steps as the post body, emptying the list; None when nothing is pending.
    pub fn take_body(&self) -> Option<String> {
        let steps: Vec<Step> = self.0.pending.lock().ok().map(|mut p| p.drain(..).collect())?;
        if steps.is_empty() {
            return None;
        }
        let steps: Vec<serde_json::Value> = steps
            .iter()
            .map(|s| {
                serde_json::json!({
                    "v": 1, "evt": "loadStep", "source": "shell", "run": self.0.run,
                    "step": s.step, "startEpochMs": s.start_epoch_ms, "durationMs": s.duration_ms,
                })
            })
            .collect();
        Some(serde_json::json!({ "steps": steps }).to_string())
    }

    /// Posts what is pending on its own thread, so the start never waits on it. Before the daemon is up the steps
    /// stay pending (they go with the next post after `mark_daemon_up`).
    pub fn post_pending(&self) {
        if !self.can_post() {
            return;
        }
        let Some(body) = self.take_body() else { return };
        std::thread::spawn(move || {
            let sent = crate::daemon_endpoint::url().and_then(|url| {
                crate::daemon_http::request(&url, "POST", LOAD_STEPS_PATH, Some(&body))
            });
            match sent {
                Ok((status, _)) if status < 300 => {}
                Ok((status, reply)) => eprintln!("[nakama] load steps refused ({status}): {reply}"),
                Err(err) => eprintln!("[nakama] load steps not sent: {err}"),
            }
        });
    }
}

/// One id per process start: `shell-` and the start time in base 36 (no path, no user).
fn run_id(origin_epoch_ms: f64) -> String {
    let mut n = origin_epoch_ms.max(0.0) as u64;
    let mut digits = Vec::new();
    loop {
        digits.push(std::char::from_digit((n % 36) as u32, 36).unwrap_or('0'));
        n /= 36;
        if n == 0 {
            break;
        }
    }
    format!("shell-{}", digits.iter().rev().collect::<String>())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn a_run_is_named_by_its_start_in_base_36() {
        assert_eq!(run_id(1_762_000_000_000.0), "shell-mhg9b18g");
        assert_eq!(run_id(0.0), "shell-0");
    }

    #[test]
    fn the_body_carries_lt1_steps_for_the_shell_then_empties() {
        let steps = ShellSteps::start();
        let since = Instant::now();
        std::thread::sleep(Duration::from_millis(5));
        steps.record("daemon.healthy", since);
        let body: serde_json::Value = serde_json::from_str(&steps.take_body().unwrap()).unwrap();
        let step = &body["steps"][0];
        assert_eq!(step["v"], 1);
        assert_eq!(step["evt"], "loadStep");
        assert_eq!(step["source"], "shell");
        assert_eq!(step["step"], "daemon.healthy");
        assert!(step["run"].as_str().unwrap().starts_with("shell-"));
        assert!(step["durationMs"].as_f64().unwrap() >= 5.0);
        assert!(step["startEpochMs"].as_f64().unwrap() > 0.0);
        assert!(steps.take_body().is_none());
    }

    #[test]
    fn a_step_never_has_a_negative_duration_or_starts_before_the_origin() {
        let steps = ShellSteps::start();
        steps.record("webview.load", Instant::now() + Duration::from_secs(1));
        let body: serde_json::Value = serde_json::from_str(&steps.take_body().unwrap()).unwrap();
        assert_eq!(body["steps"][0]["durationMs"].as_f64().unwrap(), 0.0);
    }

    #[test]
    fn only_the_first_page_counts() {
        let steps = ShellSteps::start();
        assert!(steps.first_page());
        assert!(!steps.first_page());
    }

    #[test]
    fn steps_wait_for_the_daemon_and_are_kept_until_then() {
        let steps = ShellSteps::start();
        steps.record("webview.load", steps.origin());
        assert!(!steps.can_post());
        steps.post_pending(); // a no-op: nothing is drained before the daemon is up
        steps.mark_daemon_up();
        assert!(steps.can_post());
        let body: serde_json::Value = serde_json::from_str(&steps.take_body().unwrap()).unwrap();
        assert_eq!(body["steps"][0]["step"], "webview.load");
    }

    #[test]
    fn the_setup_mark_is_kept() {
        let steps = ShellSteps::start();
        assert!(steps.setup_done().is_none());
        steps.mark_setup_done();
        assert!(steps.setup_done().is_some());
    }
}

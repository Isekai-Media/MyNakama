use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Manager, Runtime};

use crate::{
    daemon_endpoint,
    daemon_ownership::{DaemonMode, DaemonOwnership},
};

/// Whether the tray came up. Closing the window hides it only when the tray is there to bring it
/// back (and to quit); without a tray, closing quits as before.
#[derive(Default)]
pub struct TrayPresent(AtomicBool);

impl TrayPresent {
    pub fn set(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    pub fn get(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

/// The plain line for a quit that leaves an attached daemon running (None when nothing is left).
pub fn left_running_notice(mode: DaemonMode, daemon_url: &str) -> Option<String> {
    (mode == DaemonMode::Attached).then(|| {
        format!(
            "[nakama] quitting: the daemon at {daemon_url} was already running when Nakama opened, \
             so it keeps running (and keeps serving the OBS overlay). Stop it from Settings → More → About \
             → \"Stop the background daemon\", or from the tool that started it."
        )
    })
}

/// Stop what this app owns: the daemon it spawned and its whole process tree. An attached daemon
/// is left alone and named. Idempotent: the tray quit and the run loop's exit both call it.
pub fn stop_owned<R: Runtime>(app: &AppHandle<R>) {
    let ownership = app.state::<DaemonOwnership>();
    let url = daemon_endpoint::url().unwrap_or_default();
    if let Some(notice) = left_running_notice(ownership.mode(), &url) {
        eprintln!("{notice}");
    }
    if let Err(err) = ownership.close(&url) {
        eprintln!("[nakama] owned daemon shutdown failed: {err}");
    }
}

/// Quit Nakama: stop what it owns, then exit.
pub fn quit<R: Runtime>(app: &AppHandle<R>) {
    stop_owned(app);
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_attached_daemon_is_named_at_quit() {
        let line = left_running_notice(DaemonMode::Attached, "http://127.0.0.1:3737").unwrap();
        assert!(line.contains("http://127.0.0.1:3737"));
        assert!(line.contains("keeps running"));
        assert!(line.contains("Stop the background daemon"));
        assert_eq!(left_running_notice(DaemonMode::Owned, "http://127.0.0.1:3737"), None);
        assert_eq!(left_running_notice(DaemonMode::None, "http://127.0.0.1:3737"), None);
    }
}

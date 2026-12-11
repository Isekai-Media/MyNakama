use std::{
    io::Write,
    process::Child,
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

use crate::process_job::ProcessJob;

const SHUTDOWN_GRACE: Duration = Duration::from_secs(3);
const CHILD_POLL_INTERVAL: Duration = Duration::from_millis(50);

/// Who runs the daemon this window talks to. Only an `Owned` daemon is stopped on quit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DaemonMode {
    /// This app spawned it: quit (and a crash, through the job) stops it and its whole tree.
    Owned,
    /// It was already answering when the app looked: quit leaves it running, and says so.
    Attached,
    /// Neither (no bundled daemon, or the bundled one failed to start).
    None,
}

impl DaemonMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Owned => "owned",
            Self::Attached => "attached",
            Self::None => "none",
        }
    }
}

#[derive(Default)]
struct State {
    child: Option<Child>,
    job: Option<ProcessJob>,
    attached: bool,
    closing: bool,
}

impl State {
    /// The owned child is gone: sweep what it left in its job, and drop both.
    fn release(&mut self) {
        self.child = None;
        if let Some(job) = self.job.take() {
            job.terminate();
        }
    }
}

#[derive(Clone, Default)]
pub struct DaemonOwnership(Arc<Mutex<State>>);

impl DaemonOwnership {
    pub fn take(&self, mut child: Child) -> Result<(), String> {
        let mut state = self.0.lock().map_err(|e| e.to_string())?;
        if state.closing || state.child.is_some() {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Daemon ownership is already occupied or closing".into());
        }
        // Without the job, quit still stops the daemon (stdin, then kill); only a crash exit and
        // the daemon's own children lose their guarantee, so say so and carry on.
        state.job = match ProcessJob::adopt(&child) {
            Ok(job) => Some(job),
            Err(err) => {
                eprintln!("[nakama] daemon tree not bound to the app: {err}");
                None
            }
        };
        state.child = Some(child);
        state.attached = false;
        Ok(())
    }
    /// The daemon at the endpoint was already running: this app attached to it and never stops it.
    pub fn mark_attached(&self) {
        if let Ok(mut state) = self.0.lock() {
            if state.child.is_none() {
                state.attached = true;
            }
        }
    }
    pub fn mode(&self) -> DaemonMode {
        let state = self.0.lock().unwrap();
        if state.child.is_some() {
            DaemonMode::Owned
        } else if state.attached {
            DaemonMode::Attached
        } else {
            DaemonMode::None
        }
    }
    pub fn running(&self) -> bool {
        let mut state = self.0.lock().unwrap();
        match state.child.as_mut().map(|child| child.try_wait()) {
            Some(Ok(None)) => true,
            Some(Ok(Some(_))) => {
                state.release();
                false
            }
            _ => false,
        }
    }
    pub fn closing(&self) -> bool {
        self.0.lock().unwrap().closing
    }
    #[cfg(test)]
    pub fn is_owned(&self) -> bool {
        self.0.lock().unwrap().child.is_some()
    }
    #[cfg(test)]
    pub fn signal_for_test(&self) {
        let mut state = self.0.lock().unwrap();
        let child = state.child.as_mut().unwrap();
        child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(b"shutdown\n")
            .unwrap();
        child.wait().unwrap();
    }
    /// What the OS does when the app dies without quitting: the job handle closes, nothing else.
    #[cfg(test)]
    pub fn crash_for_test(&self) {
        let mut state = self.0.lock().unwrap();
        drop(state.job.take());
        if let Some(mut child) = state.child.take() {
            let _ = child.wait();
        }
    }
    pub fn close(&self, _daemon_url: &str) -> Result<(), String> {
        let mut state = self.0.lock().map_err(|e| e.to_string())?;
        state.closing = true;
        let result = match state.child.as_mut() {
            Some(child) => stop(child),
            None => Ok(()),
        };
        // Whatever the daemon's own shutdown left (a worker, a PTY shell) goes with the job.
        state.release();
        result
    }
}

/// Ask the owned daemon to shut down through its private stdin pipe, then kill it after the grace.
fn stop(child: &mut Child) -> Result<(), String> {
    // An exited child conveys no authority over a replacement listener.
    if child.try_wait().map_err(|e| e.to_string())?.is_some() {
        return Ok(());
    }
    if let Some(mut parent_pipe) = child.stdin.take() {
        let _ = parent_pipe.write_all(b"shutdown\n");
    }
    let deadline = Instant::now() + SHUTDOWN_GRACE;
    while Instant::now() < deadline {
        if child.try_wait().map_err(|e| e.to_string())?.is_some() {
            return Ok(());
        }
        thread::sleep(CHILD_POLL_INTERVAL);
    }
    child.kill().map_err(|e| e.to_string())?;
    child.wait().map_err(|e| e.to_string())?;
    Ok(())
}

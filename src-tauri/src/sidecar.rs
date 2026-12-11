use crate::daemon_ownership::DaemonOwnership;
use crate::moderation_signer::ModerationSigner;
use std::sync::Arc;
use std::{
    io::{Read, Write},
    net::TcpStream,
    path::Path,
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};
use crate::load_steps::ShellSteps;
use std::cell::Cell;
use tauri::{AppHandle, Manager, Runtime};

const PROBE_TIMEOUT: Duration = Duration::from_millis(500);
/// How long a spawned daemon has to answer health before it is stopped. A cold first launch (fresh payload, cold
/// disk, the virus scanner reading new files) measured 22.8 s to ready on 2026-11-22, and the old 20 s deadline
/// killed one mid-load; the deadline keeps a wide margin over the slowest start seen.
const STARTUP_TIMEOUT: Duration = Duration::from_secs(60);
const PROBE_INTERVAL: Duration = Duration::from_millis(100);
const RESTART_BACKOFF: Duration = Duration::from_secs(2);
const MAX_RESTARTS: usize = 3;
const MAX_HEALTH_BYTES: u64 = 64 * 1024;
/// The daemon writes its own log lines to `<dataDir>/logs/daemon-<day>.log` (packages/daemon/src/core/logFile.ts), so its
/// stdout stays null and no line is written twice. Its stderr is the crash text an uncaught throw prints outside the
/// logger: it lands beside those files, appended across restarts (a crash loop keeps its first trace) and started
/// over once past the cap.
const STDERR_LOG_DIR: &str = "logs";
const STDERR_LOG_FILE: &str = "daemon-stderr.log";
const STDERR_LOG_CAP: u64 = 1024 * 1024;

fn endpoint(url: &str) -> Result<std::net::SocketAddr, String> {
    let parsed = tauri::Url::parse(url).map_err(|e| e.to_string())?;
    if parsed.scheme() != "http"
        || !matches!(parsed.host_str(), Some("127.0.0.1") | Some("localhost"))
        || parsed.path() != "/"
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err("Daemon URL must be a loopback HTTP origin".into());
    }
    Ok(([127, 0, 0, 1], parsed.port_or_known_default().unwrap()).into())
}

fn healthy(url: &str) -> bool {
    let probe = || -> Result<bool, Box<dyn std::error::Error>> {
        let addr = endpoint(url)?;
        let mut stream = TcpStream::connect_timeout(&addr, PROBE_TIMEOUT)?;
        stream.set_read_timeout(Some(PROBE_TIMEOUT))?;
        stream.set_write_timeout(Some(PROBE_TIMEOUT))?;
        write!(
            stream,
            "GET /api/health HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n"
        )?;
        let mut response = String::new();
        stream
            .take(MAX_HEALTH_BYTES)
            .read_to_string(&mut response)?;
        let (headers, body) = response
            .split_once("\r\n\r\n")
            .ok_or("Incomplete health response")?;
        if !headers.starts_with("HTTP/1.1 200 ") {
            return Ok(false);
        }
        let health: serde_json::Value = serde_json::from_str(body)?;
        Ok(health["ok"] == true && health["version"].is_string() && health["personas"].is_object())
    };
    probe().unwrap_or(false)
}

fn attach_or_spawn(
    ownership: &DaemonOwnership,
    url: &str,
    spawn: impl FnOnce() -> Result<Child, String>,
) -> Result<bool, String> {
    attach_or_spawn_within(ownership, url, STARTUP_TIMEOUT, spawn)
}

fn attach_or_spawn_within(
    ownership: &DaemonOwnership,
    url: &str,
    within: Duration,
    spawn: impl FnOnce() -> Result<Child, String>,
) -> Result<bool, String> {
    endpoint(url)?;
    if healthy(url) {
        // Someone else's daemon (the dev tree, a second copy): use it, never stop it, say so.
        ownership.mark_attached();
        return Ok(false);
    }
    spawn_until_healthy(ownership, url, within, spawn, |_| {})
}

/// The release shell's rule (design § 3 point 1): never attach. A daemon this shell did not
/// spawn holds another launch's secret, so the window's token would fail on every call, and anything that answers
/// health on the port would become Nakama's daemon. What answers is either this app's orphan, named by the ownership
/// record (pid, creation time and image, all three read back from the live process), which is stopped and replaced; or
/// a stranger, which is named in the log and left running, and this launch starts no daemon.
fn claim_or_spawn(
    ownership: &DaemonOwnership,
    url: &str,
    record: &Path,
    spawn: impl FnOnce() -> Result<Child, String>,
) -> Result<bool, String> {
    claim_or_spawn_within(ownership, url, record, STARTUP_TIMEOUT, spawn)
}

fn claim_or_spawn_within(
    ownership: &DaemonOwnership,
    url: &str,
    record: &Path,
    within: Duration,
    spawn: impl FnOnce() -> Result<Child, String>,
) -> Result<bool, String> {
    endpoint(url)?;
    if healthy(url) {
        let stopped = owner_record::stop_recorded(record);
        if stopped {
            eprintln!("[nakama] stopped this app's orphan daemon from an earlier launch (ownership record); starting a fresh one");
        }
        let deadline = Instant::now() + ORPHAN_RELEASE;
        while healthy(url) && Instant::now() < deadline {
            thread::sleep(PROBE_INTERVAL);
        }
        if healthy(url) {
            let stranger = format!(
                "A program this app did not start answers as a Nakama daemon on {url}; a release build never attaches to one. It was left running. Stop it, or change the daemon port in Settings."
            );
            eprintln!("[nakama] {stranger}");
            return Err(stranger);
        }
    }
    spawn_until_healthy(ownership, url, within, spawn, |child| {
        if let Err(error) = owner_record::write(record, child) {
            eprintln!("[nakama] daemon ownership record not written: {error}");
        }
    })
}

/// How long a stopped orphan has to free the port.
const ORPHAN_RELEASE: Duration = Duration::from_secs(5);
/// The ownership record, beside the daemon's logs in its data dir.
const OWNER_RECORD_FILE: &str = "daemon-owner.json";

fn spawn_until_healthy(
    ownership: &DaemonOwnership,
    url: &str,
    within: Duration,
    spawn: impl FnOnce() -> Result<Child, String>,
    spawned: impl FnOnce(&Child),
) -> Result<bool, String> {
    let child = spawn()?;
    spawned(&child);
    ownership.take(child)?;
    let deadline = Instant::now() + within;
    while Instant::now() < deadline {
        if !ownership.running() {
            return Err("Bundled daemon exited before becoming healthy".into());
        }
        if healthy(url) {
            thread::sleep(PROBE_INTERVAL);
            if ownership.running() {
                return Ok(true);
            }
        }
        thread::sleep(PROBE_INTERVAL);
    }
    ownership.close(url)?;
    Err(format!(
        "Bundled daemon did not become healthy within the startup deadline ({:.1} s)",
        within.as_secs_f64()
    ))
}

/// The payload path as Node can use it. Tauri's `resource_dir()` is a verbatim `\\?\C:\...` path on
/// Windows, and Node cannot resolve an entry script under one (`EISDIR: lstat 'C:'`): the bundled
/// daemon died on start, so the window had no daemon of its own to stop. A verbatim DISK path loses
/// its prefix; a verbatim UNC path (`\\?\UNC\...`) and every plain path are kept as they are.
fn node_path(path: &Path) -> std::path::PathBuf {
    const VERBATIM: &str = r"\\?\";
    let text = path.to_string_lossy();
    match text.strip_prefix(VERBATIM) {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => std::path::PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

fn open_stderr_log(data_dir: &Path) -> std::io::Result<std::fs::File> {
    let dir = data_dir.join(STDERR_LOG_DIR);
    std::fs::create_dir_all(&dir)?;
    let path = dir.join(STDERR_LOG_FILE);
    let over_cap = std::fs::metadata(&path).map(|m| m.len() > STDERR_LOG_CAP).unwrap_or(false);
    std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(!over_cap)
        .truncate(over_cap)
        .open(path)
}

/// A start that failed (exited early, or missed the deadline and was stopped) leaves one line in the daemon's stderr
/// log, so a window with no daemon is never silent about why. A log that cannot open is skipped.
fn note_startup_failure(data_dir: &Path, error: &str) {
    if let Ok(mut file) = open_stderr_log(data_dir) {
        let _ = writeln!(file, "[nakama] startup: {error}");
    }
}

/// The daemon's stderr file, or null when it cannot be opened: the log never stops the daemon starting.
fn stderr_log(data_dir: &Path) -> Stdio {
    open_stderr_log(data_dir).map(Stdio::from).unwrap_or_else(|_| Stdio::null())
}

fn command(payload: &Path, url: &str, signer: &ModerationSigner) -> Result<Command, String> {
    let payload = &node_path(payload);
    if endpoint(url)?.port() != crate::daemon_endpoint::configured_port()? {
        return Err("Daemon URL port differs from settings.json; update the daemon port in Settings before spawning".into());
    }
    let mut command = Command::new(payload.join("node.exe"));
    signer.handoff(&mut command);
    let data_dir =
        std::path::absolute(crate::daemon_endpoint::data_dir()?).map_err(|e| e.to_string())?;
    command
        .arg(payload.join("desktop-daemon.mjs"))
        .current_dir(payload)
        .env("NODE_ENV", "production")
        .env("NAKAMA_DATA_DIR", &data_dir)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(stderr_log(&data_dir));
    if std::env::var_os("NAKAMA_LIBRARY").is_none() {
        command.env("NAKAMA_LIBRARY", payload.join("library"));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    Ok(command)
}

pub fn spawn_if_bundled<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let signer = Arc::new(ModerationSigner::new()?);
    app.manage(Arc::clone(&signer));
    let url = crate::daemon_endpoint::url()?;
    let ownership = app.state::<DaemonOwnership>().inner().clone();
    let payload = app
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("daemon");
    // The load timeline (LT1): attached, or spawned and then healthy.
    let steps = app.state::<ShellSteps>().inner().clone();
    let probe_start = Instant::now();
    let spawned_at = Cell::new(None);
    let spawn = || {
        let start = Instant::now();
        let child = command(&payload, &url, &signer)?
            .spawn()
            .map_err(|e| format!("Cannot start bundled daemon: {e}"))?;
        steps.record("daemon.spawn", start);
        spawned_at.set(Some(Instant::now()));
        Ok(child)
    };
    let spawned = match launch(&ownership, &url, spawn) {
        Ok(spawned) => spawned,
        Err(error) => {
            if let Ok(data_dir) = crate::daemon_endpoint::data_dir() {
                note_startup_failure(&data_dir, &error);
            }
            return Err(error);
        }
    };
    match spawned_at.get() {
        Some(at) if spawned => steps.record("daemon.healthy", at),
        _ => steps.record("daemon.attach", probe_start),
    }
    if !spawned {
        return Ok(());
    }
    // The panel proof: this launch owns a running daemon, so the shell's own calls carry the desk's token. It goes
    // through the signer's gate as the main desk's, and a respawn keeps it (one launch, one secret, one token).
    match signer.panel_token(crate::window::MAIN_LABEL, &ownership) {
        Ok(token) => crate::daemon_http::carry_panel_token(token),
        Err(error) => eprintln!("[nakama] the shell's own daemon calls go without the panel proof: {error}"),
    }
    thread::spawn(move || {
        let mut restarts = 0;
        while !ownership.closing() {
            thread::sleep(RESTART_BACKOFF);
            if ownership.closing() {
                break;
            }
            if ownership.running() {
                continue;
            }
            if restarts == MAX_RESTARTS {
                eprintln!("[nakama] daemon restart limit reached");
                break;
            }
            restarts += 1;
            match launch(&ownership, &url, || {
                command(&payload, &url, &signer)?.spawn().map_err(|e| e.to_string())
            }) {
                Ok(true) => {}
                Ok(false) => break,
                Err(error) => eprintln!("[nakama] daemon restart failed: {error}"),
            }
        }
    });
    Ok(())
}

/// A debug shell (`pnpm tauri dev`) keeps attaching to the dev tree's daemon; a release shell claims or spawns.
fn launch(
    ownership: &DaemonOwnership,
    url: &str,
    spawn: impl FnOnce() -> Result<Child, String>,
) -> Result<bool, String> {
    if cfg!(debug_assertions) {
        return attach_or_spawn(ownership, url, spawn);
    }
    let record = crate::daemon_endpoint::data_dir()?.join(OWNER_RECORD_FILE);
    claim_or_spawn(ownership, url, &record, spawn)
}

/// The ownership record: which process this app spawned as its daemon, by pid, creation time and image, each read
/// from the live process. A pid alone is not enough (Windows reuses them); all three must match before anything is
/// stopped. Raw kernel32 calls, as `process_job.rs`; off Windows there is no record and nothing is ever stopped.
mod owner_record {
    use std::{path::Path, process::Child};

    #[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug)]
    pub(super) struct Record {
        pub pid: u32,
        pub created: u64,
        pub image: String,
    }

    pub(super) fn write(path: &Path, child: &Child) -> Result<(), String> {
        let record = live(child.id()).ok_or("the spawned daemon could not be read back")?;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let json = serde_json::to_vec(&record).map_err(|e| e.to_string())?;
        std::fs::write(path, json).map_err(|e| e.to_string())
    }

    pub(super) fn read(path: &Path) -> Option<Record> {
        serde_json::from_slice(&std::fs::read(path).ok()?).ok()
    }

    /// Stop the recorded process if, and only if, the process now at that pid is the one recorded. True when stopped.
    pub(super) fn stop_recorded(path: &Path) -> bool {
        read(path).is_some_and(|record| terminate_if(&record))
    }

    #[cfg(windows)]
    mod ffi {
        pub type Handle = isize;
        pub const PROCESS_TERMINATE: u32 = 0x0001;
        pub const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
        pub const SYNCHRONIZE: u32 = 0x0010_0000;
        pub const WAIT_TIMEOUT_MS: u32 = 5_000;
        #[repr(C)]
        #[derive(Default)]
        pub struct FileTime {
            pub low: u32,
            pub high: u32,
        }
        #[link(name = "kernel32")]
        extern "system" {
            pub fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
            pub fn GetProcessTimes(
                h: Handle,
                created: *mut FileTime,
                exited: *mut FileTime,
                kernel: *mut FileTime,
                user: *mut FileTime,
            ) -> i32;
            pub fn QueryFullProcessImageNameW(h: Handle, flags: u32, name: *mut u16, size: *mut u32) -> i32;
            pub fn TerminateProcess(h: Handle, code: u32) -> i32;
            pub fn WaitForSingleObject(h: Handle, ms: u32) -> u32;
            pub fn CloseHandle(h: Handle) -> i32;
        }
    }

    /// A process handle, closed on drop.
    #[cfg(windows)]
    struct Process(ffi::Handle);

    #[cfg(windows)]
    impl Drop for Process {
        fn drop(&mut self) {
            unsafe { ffi::CloseHandle(self.0) };
        }
    }

    #[cfg(windows)]
    fn open(pid: u32, access: u32) -> Option<(Process, Record)> {
        let handle = unsafe { ffi::OpenProcess(access, 0, pid) };
        if handle == 0 {
            return None;
        }
        let process = Process(handle);
        let mut created = ffi::FileTime::default();
        let (mut exited, mut kernel, mut user) =
            (ffi::FileTime::default(), ffi::FileTime::default(), ffi::FileTime::default());
        if unsafe { ffi::GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user) } == 0 {
            return None;
        }
        let mut name = vec![0u16; 1024];
        let mut size = name.len() as u32;
        if unsafe { ffi::QueryFullProcessImageNameW(handle, 0, name.as_mut_ptr(), &mut size) } == 0 {
            return None;
        }
        let image = String::from_utf16_lossy(&name[..size as usize]);
        let created = (u64::from(created.high) << 32) | u64::from(created.low);
        Some((process, Record { pid, created, image }))
    }

    #[cfg(windows)]
    fn live(pid: u32) -> Option<Record> {
        open(pid, ffi::PROCESS_QUERY_LIMITED_INFORMATION).map(|(_, record)| record)
    }

    #[cfg(windows)]
    fn terminate_if(record: &Record) -> bool {
        let access = ffi::PROCESS_QUERY_LIMITED_INFORMATION | ffi::PROCESS_TERMINATE | ffi::SYNCHRONIZE;
        let Some((process, now)) = open(record.pid, access) else { return false };
        if &now != record {
            return false;
        }
        let stopped = unsafe { ffi::TerminateProcess(process.0, 1) } != 0;
        if stopped {
            unsafe { ffi::WaitForSingleObject(process.0, ffi::WAIT_TIMEOUT_MS) };
        }
        stopped
    }

    #[cfg(not(windows))]
    fn live(_pid: u32) -> Option<Record> {
        None
    }

    #[cfg(not(windows))]
    fn terminate_if(_record: &Record) -> bool {
        false
    }
}

#[cfg(test)]
#[path = "sidecar_tests.rs"]
mod tests;

#[cfg(all(test, windows))]
mod no_attach_tests {
    use super::*;
    use std::net::TcpListener;

    /// A health-answering stand-in on a given port.
    fn stand_in(port: u16) -> Command {
        let mut command =
            Command::new(std::env::var_os("NAKAMA_TEST_NODE").unwrap_or_else(|| "node".into()));
        command.args(["-e", &format!(
            "require('node:http').createServer((q,s)=>s.end(JSON.stringify({{ok:true,version:'test',personas:{{running:0}}}}))).listen({port},'127.0.0.1');process.stdin.on('end',()=>process.exit(0))"
        )]);
        command.stdin(Stdio::piped());
        command
    }

    fn free_port() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.local_addr().unwrap().port()
    }

    fn up(url: &str) -> bool {
        let deadline = Instant::now() + Duration::from_secs(15);
        while Instant::now() < deadline {
            if healthy(url) {
                return true;
            }
            thread::sleep(PROBE_INTERVAL);
        }
        false
    }

    fn scratch_record(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("nakama-owner-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir.join(OWNER_RECORD_FILE)
    }

    fn end(mut child: Child, record: &Path) {
        let _ = child.kill();
        let _ = child.wait();
        let _ = std::fs::remove_dir_all(record.parent().unwrap());
    }

    #[test]
    fn a_stranger_is_named_and_left_running_and_nothing_is_spawned() {
        let port = free_port();
        let url = format!("http://127.0.0.1:{port}");
        let mut stranger = stand_in(port).spawn().unwrap();
        assert!(up(&url));
        let record = scratch_record("stranger");
        let ownership = DaemonOwnership::default();
        let refused = claim_or_spawn_within(&ownership, &url, &record, Duration::from_secs(10), || {
            panic!("a stranger's port is never spawned on")
        })
        .unwrap_err();
        assert!(refused.contains("did not start") && refused.contains(&url), "{refused}");
        assert_eq!(ownership.mode(), crate::daemon_ownership::DaemonMode::None);
        assert!(stranger.try_wait().unwrap().is_none(), "the stranger is never stopped");
        assert!(healthy(&url));
        end(stranger, &record);
    }

    #[test]
    fn a_record_that_names_another_process_stops_nothing() {
        let port = free_port();
        let url = format!("http://127.0.0.1:{port}");
        let mut stranger = stand_in(port).spawn().unwrap();
        assert!(up(&url));
        let record = scratch_record("mismatch");
        owner_record::write(&record, &stranger).unwrap();
        // The same pid with another creation time is a reused pid: not ours.
        let mut forged = owner_record::read(&record).unwrap();
        forged.created += 1;
        std::fs::write(&record, serde_json::to_vec(&forged).unwrap()).unwrap();
        let ownership = DaemonOwnership::default();
        assert!(claim_or_spawn_within(&ownership, &url, &record, Duration::from_secs(10), || panic!("never spawned")).is_err());
        assert!(stranger.try_wait().unwrap().is_none());
        end(stranger, &record);
    }

    #[test]
    fn the_recorded_orphan_is_stopped_and_replaced_and_the_record_names_the_new_daemon() {
        let port = free_port();
        let url = format!("http://127.0.0.1:{port}");
        let mut orphan = stand_in(port).spawn().unwrap();
        assert!(up(&url));
        let record = scratch_record("orphan");
        owner_record::write(&record, &orphan).unwrap();
        let ownership = DaemonOwnership::default();
        let mut replacement = stand_in(port);
        assert!(claim_or_spawn_within(&ownership, &url, &record, Duration::from_secs(20), || {
            replacement.spawn().map_err(|e| e.to_string())
        })
        .unwrap());
        assert!(orphan.try_wait().unwrap().is_some(), "the orphan was stopped");
        assert_eq!(ownership.mode(), crate::daemon_ownership::DaemonMode::Owned);
        assert_ne!(owner_record::read(&record).unwrap().pid, orphan.id());
        ownership.close(&url).unwrap();
        end(orphan, &record);
    }

    #[test]
    fn a_free_port_is_spawned_on_and_recorded() {
        let port = free_port();
        let url = format!("http://127.0.0.1:{port}");
        let record = scratch_record("free");
        let ownership = DaemonOwnership::default();
        let mut daemon = stand_in(port);
        assert!(claim_or_spawn_within(&ownership, &url, &record, Duration::from_secs(20), || {
            daemon.spawn().map_err(|e| e.to_string())
        })
        .unwrap());
        assert!(owner_record::read(&record).is_some());
        ownership.close(&url).unwrap();
        let _ = std::fs::remove_dir_all(record.parent().unwrap());
    }
}

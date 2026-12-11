use super::*;
use std::net::TcpListener;

fn scratch() -> (String, Command) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    let mut command =
        Command::new(std::env::var_os("NAKAMA_TEST_NODE").unwrap_or_else(|| "node".into()));
    command.args(["-e", &format!(
        "require('node:http').createServer((q,s)=>{{s.end(JSON.stringify({{ok:true,version:'test',personas:{{running:0}}}}));if(q.url==='/api/shutdown')setTimeout(()=>process.exit(0),20)}}).listen({port},'127.0.0.1');process.stdin.on('data',()=>process.exit(0));process.stdin.on('end',()=>process.exit(0))"
    )]);
    command.stdin(Stdio::piped());
    (format!("http://127.0.0.1:{port}"), command)
}

#[test]
fn spawn_then_owned_close_stops_child() {
    let (url, mut command) = scratch();
    let ownership = DaemonOwnership::default();
    assert!(attach_or_spawn(&ownership, &url, || Ok(command.spawn().unwrap())).unwrap());
    assert!(ownership.is_owned());
    assert!(healthy(&url));
    ownership.close(&url).unwrap();
    assert!(!healthy(&url));
    assert!(!ownership.is_owned());
}

#[test]
fn attach_then_close_leaves_existing_child_running() {
    let (url, mut command) = scratch();
    let original = DaemonOwnership::default();
    attach_or_spawn(&original, &url, || Ok(command.spawn().unwrap())).unwrap();
    let attached = DaemonOwnership::default();
    assert!(!attach_or_spawn(&attached, &url, || panic!("attach must never spawn")).unwrap());
    attached.close(&url).unwrap();
    assert!(healthy(&url));
    original.close(&url).unwrap();
}

#[test]
fn failed_spawn_never_takes_ownership() {
    let (url, _) = scratch();
    let ownership = DaemonOwnership::default();
    assert!(attach_or_spawn(&ownership, &url, || Err("spawn failed".into())).is_err());
    assert!(!ownership.is_owned());
}

#[test]
fn dead_owned_child_cannot_shutdown_replacement_listener() {
    let (url, mut command) = scratch();
    let ownership = DaemonOwnership::default();
    attach_or_spawn(&ownership, &url, || Ok(command.spawn().unwrap())).unwrap();
    // Terminate exactly the owned fixture through its private pipe, retaining
    // the stale ownership handle while another process takes the same address.
    ownership.signal_for_test();
    thread::sleep(Duration::from_millis(200));
    let replacement = DaemonOwnership::default();
    attach_or_spawn(&replacement, &url, || Ok(command.spawn().unwrap())).unwrap();
    ownership.close(&url).unwrap();
    assert!(healthy(&url));
    replacement.close(&url).unwrap();
}

#[test]
fn remote_endpoint_never_spawns() {
    assert!(attach_or_spawn(
        &DaemonOwnership::default(),
        "http://example.invalid:3737",
        || panic!("must not spawn")
    )
    .is_err());
}

/// A daemon that starts a worker of its own outside node's own child job (detached, as a ConPTY
/// shell or a detached helper is) and, like a careless shutdown, exits on stdin without stopping it. Returns the daemon URL, the
/// worker's port and the command.
fn tree_fixture() -> (String, u16, Command) {
    let free = || {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.local_addr().unwrap().port()
    };
    let (port, worker_port) = (free(), free());
    let worker = serde_json::to_string(&format!(
        "require('node:http').createServer((q,s)=>s.end('w')).listen({worker_port},'127.0.0.1')"
    ))
    .unwrap();
    let mut command =
        Command::new(std::env::var_os("NAKAMA_TEST_NODE").unwrap_or_else(|| "node".into()));
    command.args(["-e", &format!(
        "require('node:child_process').spawn(process.execPath,['-e',{worker}],{{stdio:'ignore',detached:true}});require('node:http').createServer((q,s)=>s.end(JSON.stringify({{ok:true,version:'test',personas:{{running:0}}}}))).listen({port},'127.0.0.1');process.stdin.on('data',()=>process.exit(0));process.stdin.on('end',()=>process.exit(0))"
    )]);
    command.stdin(Stdio::piped());
    (format!("http://127.0.0.1:{port}"), worker_port, command)
}

fn listening(port: u16) -> bool {
    TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), PROBE_TIMEOUT).is_ok()
}

/// Poll `want` for up to `within` (a process tree takes a moment to start and to die).
fn eventually(within: Duration, want: impl Fn() -> bool) -> bool {
    let deadline = Instant::now() + within;
    while Instant::now() < deadline {
        if want() {
            return true;
        }
        thread::sleep(PROBE_INTERVAL);
    }
    want()
}

const TREE_WINDOW: Duration = Duration::from_secs(5);

#[test]
fn owned_close_stops_the_whole_tree_not_only_the_daemon() {
    let (url, worker_port, mut command) = tree_fixture();
    let ownership = DaemonOwnership::default();
    assert!(attach_or_spawn(&ownership, &url, || Ok(command.spawn().unwrap())).unwrap());
    assert_eq!(ownership.mode(), crate::daemon_ownership::DaemonMode::Owned);
    assert!(eventually(TREE_WINDOW, || listening(worker_port)), "the worker never started");
    ownership.close(&url).unwrap();
    assert!(!healthy(&url));
    assert!(
        eventually(TREE_WINDOW, || !listening(worker_port)),
        "quit left the daemon's worker running"
    );
}

#[test]
fn a_crash_exit_takes_the_whole_tree_with_it() {
    let (url, worker_port, mut command) = tree_fixture();
    let ownership = DaemonOwnership::default();
    attach_or_spawn(&ownership, &url, || Ok(command.spawn().unwrap())).unwrap();
    assert!(eventually(TREE_WINDOW, || listening(worker_port)), "the worker never started");
    // No close: only what the OS does when the app dies (its job handle closes).
    ownership.crash_for_test();
    assert!(eventually(TREE_WINDOW, || !healthy(&url)), "the daemon outlived the app");
    assert!(
        eventually(TREE_WINDOW, || !listening(worker_port)),
        "the daemon's worker outlived the app"
    );
}

#[test]
fn an_attached_daemon_is_named_and_survives_quit_with_its_tree() {
    let (url, worker_port, mut command) = tree_fixture();
    let original = DaemonOwnership::default();
    attach_or_spawn(&original, &url, || Ok(command.spawn().unwrap())).unwrap();
    assert!(eventually(TREE_WINDOW, || listening(worker_port)), "the worker never started");
    let attached = DaemonOwnership::default();
    assert!(!attach_or_spawn(&attached, &url, || panic!("attach must never spawn")).unwrap());
    assert_eq!(attached.mode(), crate::daemon_ownership::DaemonMode::Attached);
    attached.close(&url).unwrap();
    assert!(healthy(&url));
    assert!(listening(worker_port));
    original.close(&url).unwrap();
    assert!(eventually(TREE_WINDOW, || !listening(worker_port)));
}

#[test]
fn no_daemon_is_neither_owned_nor_attached() {
    assert_eq!(
        DaemonOwnership::default().mode(),
        crate::daemon_ownership::DaemonMode::None
    );
}

#[test]
fn the_payload_path_is_one_node_can_resolve() {
    use std::path::{Path, PathBuf};
    assert_eq!(
        node_path(Path::new(r"\\?\C:\Users\me\AppData\Local\Nakama\daemon")),
        PathBuf::from(r"C:\Users\me\AppData\Local\Nakama\daemon")
    );
    assert_eq!(
        node_path(Path::new(r"C:\Program Files\Nakama\daemon")),
        PathBuf::from(r"C:\Program Files\Nakama\daemon")
    );
    assert_eq!(
        node_path(Path::new(r"\\?\UNC\server\share\daemon")),
        PathBuf::from(r"\\?\UNC\server\share\daemon")
    );
}

fn stderr_scratch(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("nakama-stderr-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

#[test]
fn stderr_log_appends_under_the_cap_and_starts_over_past_it() {
    let dir = stderr_scratch("cap");
    open_stderr_log(&dir).unwrap().write_all(b"first\n").unwrap();
    open_stderr_log(&dir).unwrap().write_all(b"second\n").unwrap();
    let path = dir.join(STDERR_LOG_DIR).join(STDERR_LOG_FILE);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "first\nsecond\n");
    std::fs::write(&path, vec![b'x'; (STDERR_LOG_CAP + 1) as usize]).unwrap();
    open_stderr_log(&dir).unwrap().write_all(b"fresh\n").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "fresh\n");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn stderr_log_that_cannot_open_is_an_error_the_spawn_turns_into_null() {
    let dir = stderr_scratch("blocked");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(STDERR_LOG_DIR), b"a file where the folder should be").unwrap();
    assert!(open_stderr_log(&dir).is_err());
    let _null: Stdio = stderr_log(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn the_spawn_sends_stderr_to_the_log_and_keeps_stdout_null() {
    let source = include_str!("sidecar.rs");
    assert!(source.contains(".stderr(stderr_log(&data_dir))"));
    assert!(!source.contains(".stderr(Stdio::null())"));
    assert_eq!(STDERR_LOG_FILE, "daemon-stderr.log");
}

#[test]
fn moderation_signer_tracks_owned_respawn_and_replacement_attach() {
    let signer = ModerationSigner::new().unwrap();
    let request = serde_json::json!({"action":"timeout","platform":"twitch","targetName":"spambot9","durationSec":600});
    let (url, mut command) = scratch();
    signer.handoff(&mut command);
    let ownership = DaemonOwnership::default();
    assert!(signer.sign_for("main", &ownership, &request).is_err());
    attach_or_spawn(&ownership, &url, || Ok(command.spawn().unwrap())).unwrap();
    let first = serde_json::to_value(signer.sign_for("main", &ownership, &request).unwrap()).unwrap();
    let next = serde_json::to_value(signer.sign_for("nakama-chat", &ownership, &request).unwrap()).unwrap();
    assert_ne!(first["nonce"], next["nonce"]);
    ownership.signal_for_test();
    assert!(signer.sign_for("main", &ownership, &request).is_err());
    assert!(attach_or_spawn(&ownership, &url, || Ok(command.spawn().unwrap())).unwrap());
    assert!(signer.sign_for("main", &ownership, &request).is_ok());
    ownership.signal_for_test();
    assert!(!ownership.running());
    let replacement = DaemonOwnership::default();
    attach_or_spawn(&replacement, &url, || Ok(command.spawn().unwrap())).unwrap();
    assert!(!attach_or_spawn(&ownership, &url, || panic!("replacement must attach")).unwrap());
    let refusal = signer.sign_for("main", &ownership, &request).err().unwrap();
    assert!(refusal.contains("attached daemon"));
    ownership.close(&url).unwrap();
    assert!(signer.sign_for("main", &ownership, &request).err().unwrap().contains("closing"));
    assert!(healthy(&url));
    replacement.close(&url).unwrap();
}

#[test]
fn moderation_signer_initial_attach_never_signs() {
    let (url, mut command) = scratch();
    let original = DaemonOwnership::default();
    attach_or_spawn(&original, &url, || Ok(command.spawn().unwrap())).unwrap();
    let attached = DaemonOwnership::default();
    attach_or_spawn(&attached, &url, || panic!("must attach")).unwrap();
    let signer = ModerationSigner::new().unwrap();
    assert!(signer.sign_for("main", &attached, &serde_json::json!({})).err().unwrap().contains("attached daemon"));
    original.close(&url).unwrap();
}

#[test]
fn moderation_signer_production_spawns_share_the_launch_key() {
    let source = include_str!("sidecar.rs");
    assert_eq!(source.matches("ModerationSigner::new()").count(), 1);
    assert_eq!(source.matches("command(&payload, &url, &signer)").count(), 2);
    assert!(source.contains("signer.handoff(&mut command)"));
    assert!(!source.contains("std::env::set_var"));
}

/// A daemon that answers health only after `delay_ms` (a cold first launch spends most of its start loading modules).
fn slow_scratch(delay_ms: u64) -> (String, Command) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    let mut command =
        Command::new(std::env::var_os("NAKAMA_TEST_NODE").unwrap_or_else(|| "node".into()));
    command.args(["-e", &format!(
        "setTimeout(()=>require('node:http').createServer((q,s)=>s.end(JSON.stringify({{ok:true,version:'test',personas:{{running:0}}}}))).listen({port},'127.0.0.1'),{delay_ms});process.stdin.on('data',()=>process.exit(0));process.stdin.on('end',()=>process.exit(0))"
    )]);
    command.stdin(Stdio::piped());
    (format!("http://127.0.0.1:{port}"), command)
}

#[test]
fn a_slow_start_inside_the_deadline_is_kept() {
    let (url, mut command) = slow_scratch(1500);
    let ownership = DaemonOwnership::default();
    assert!(attach_or_spawn_within(&ownership, &url, Duration::from_secs(6), || Ok(command.spawn().unwrap())).unwrap());
    assert!(ownership.running());
    assert!(healthy(&url));
    ownership.close(&url).unwrap();
}

#[test]
fn a_start_past_the_deadline_is_stopped_and_named() {
    let (url, mut command) = slow_scratch(5000);
    let ownership = DaemonOwnership::default();
    let err = attach_or_spawn_within(&ownership, &url, Duration::from_millis(800), || Ok(command.spawn().unwrap()))
        .unwrap_err();
    assert!(err.contains("startup deadline"), "{err}");
    assert!(err.contains("0.8 s"), "the error names the deadline it missed: {err}");
    assert!(!ownership.running());
}

#[test]
fn the_startup_deadline_covers_a_measured_cold_start() {
    // Measured on the development PC (2026-11-22): a cold first launch reached ready at 22.8 s, and a 19.4 s module load was
    // killed by the old 20 s deadline. The deadline keeps a wide margin over the slowest start seen.
    assert!(STARTUP_TIMEOUT >= Duration::from_secs(60));
}

#[test]
fn a_startup_failure_is_written_to_the_stderr_log() {
    let dir = stderr_scratch("startup");
    note_startup_failure(&dir, "Bundled daemon did not become healthy within the startup deadline (60.0 s)");
    let text = std::fs::read_to_string(dir.join(STDERR_LOG_DIR).join(STDERR_LOG_FILE)).unwrap();
    assert!(text.contains("[nakama] startup: Bundled daemon did not become healthy"), "{text}");
    let _ = std::fs::remove_dir_all(&dir);
    let source = include_str!("sidecar.rs");
    assert!(source.contains("note_startup_failure(&data_dir, &error)"));
}

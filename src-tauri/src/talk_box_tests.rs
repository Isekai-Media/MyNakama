//! The talk box's shell side, as its security design sets it (§ 5 tests 1–8 and
//! 19, option (a): the window holds no token and the shell makes the calls). The Rust half of test 18 (the merge
//! traps) is here too, because under option (a) the shell does the merge; the page side of 18 is `toggles.test.ts`.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use serde_json::{json, Value};

use crate::daemon_http;
use crate::daemon_ownership::DaemonOwnership;
use crate::desktop_feed::Rect;
use crate::moderation_signer::ModerationSigner;
use crate::panel_token::panel_token_for;
use crate::talk_box::*;

const TALK_BOX_RS: &str = include_str!("talk_box.rs");
const PRESENTER_RS: &str = include_str!("presenter.rs");
const LIB_RS: &str = include_str!("lib.rs");
const BUILD_RS: &str = include_str!("../build.rs");
const TALK_CAPABILITY: &str = include_str!("../capabilities/talk-box.json");

const TALK_COMMANDS: [&str; 5] = ["talk_send", "talk_toggle", "talk_open", "talk_close", "talk_can_send"];

fn with_owned(run: impl FnOnce(&ModerationSigner, &DaemonOwnership)) {
    let child = Command::new("node")
        .args(["-e", "setTimeout(()=>{},10000)"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let ownership = DaemonOwnership::default();
    ownership.take(child).unwrap();
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&ModerationSigner::new().unwrap(), &ownership)));
    ownership.close("").unwrap();
    if let Err(error) = outcome {
        std::panic::resume_unwind(error);
    }
}

/// The source of one function, from its `fn name` to the next top-level item.
fn body_of<'a>(source: &'a str, signature: &str) -> &'a str {
    let start = source.find(signature).unwrap_or_else(|| panic!("no {signature}"));
    let rest = &source[start..];
    let end = rest[1..].find("\n}\n").map(|i| i + 3).unwrap_or(rest.len());
    &rest[..end]
}

// ── 1. No token, no signature, for the talk window ──────────────────────────────────────────────────────────────

#[test]
fn t01_the_talk_window_gets_no_panel_token_and_no_signature() {
    with_owned(|signer, owner| {
        let token = panel_token_for(signer, TALK_LABEL, owner).unwrap_err();
        assert!(token.contains("window not authorized"), "{token}");
        let Err(sign) = signer.sign_for(TALK_LABEL, owner, &json!({"action": "timeout"})) else { panic!("the talk window got a signature") };
        assert!(sign.contains("window not authorized"), "{sign}");
        // The gate itself still names the two desk windows and nothing else.
        assert!(panel_token_for(signer, "main", owner).is_ok());
        assert!(panel_token_for(signer, "nakama-chat", owner).is_ok());
    });
    let signer_rs = include_str!("moderation_signer.rs");
    assert!(signer_rs.contains(r#"if !matches!(label, "main" | "nakama-chat") {"#));
    assert!(!signer_rs.contains(TALK_LABEL), "the signer never learns the talk window's name");
}

// ── 2. The capability is exactly its list; the handler list and manifest carry the commands ─────────────────────

#[test]
fn t02_the_talk_capability_is_exactly_its_list_and_the_commands_are_registered() {
    let capability: Value = serde_json::from_str(TALK_CAPABILITY).unwrap();
    assert_eq!(capability["windows"], json!([TALK_LABEL]));
    assert!(capability.get("remote").is_none(), "no remote URL may reach these commands");
    assert_eq!(
        capability["permissions"],
        json!([
            "core:event:allow-listen",
            "core:event:allow-unlisten",
            "allow-daemon-url",
            "allow-talk-send",
            "allow-talk-toggle",
            "allow-talk-open",
            "allow-talk-close",
            "allow-talk-can-send"
        ])
    );
    for forbidden in ["allow-panel-token", "allow-sign-moderation", "core:default", "opener"] {
        assert!(!TALK_CAPABILITY.contains(forbidden), "{forbidden} in talk-box.json");
    }
    for command in TALK_COMMANDS.iter().chain(&["presenter_talk", "presenter_talk_anchor"]) {
        assert!(BUILD_RS.contains(&format!("\"{command}\"")), "{command} missing from build.rs");
        assert!(LIB_RS.contains(&format!("::{command},")) || LIB_RS.contains(&format!("::{command}\n")), "{command} missing from the handler list");
    }
    // No other window may call a talk command: only talk-box.json grants them.
    for (name, file) in [
        ("default.json", include_str!("../capabilities/default.json")),
        ("chat-widget.json", include_str!("../capabilities/chat-widget.json")),
        ("presenter.json", include_str!("../capabilities/presenter.json")),
        ("stage-preview.json", include_str!("../capabilities/stage-preview.json")),
    ] {
        assert!(!file.contains("allow-talk-"), "{name} grants a talk command");
    }
}

// ── 3. Each command checks its caller's label itself ────────────────────────────────────────────────────────────

#[test]
fn t03_every_talk_command_refuses_the_other_windows() {
    for label in ["presenter", "stage-preview", "main", "nakama-chat", "", "NAKAMA-TALK", "nakama-talk "] {
        assert!(require_talk(label).is_err(), "{label:?} passed the talk gate");
    }
    assert!(require_talk(TALK_LABEL).is_ok());
    for command in TALK_COMMANDS {
        let body = body_of(TALK_BOX_RS, &format!("pub async fn {command}"));
        let gate = body.find("require_talk(window.label())?;").unwrap_or_else(|| panic!("{command} has no label check"));
        // The gate runs before any other work in the command.
        let first_work = ["spawn_blocking", "close(", "focus_main", "holds_panel_token", "parse("]
            .iter()
            .filter_map(|w| body.find(w))
            .min()
            .unwrap_or(usize::MAX);
        assert!(gate < first_work, "{command} works before it checks its caller");
    }
    // The presenter's two commands check for the presenter, the same way.
    for label in ["nakama-talk", "main", "nakama-chat", "stage-preview"] {
        assert!(crate::presenter::require_presenter(label).is_err());
    }
    for command in ["pub async fn presenter_talk<", "pub fn presenter_talk_anchor<"] {
        assert!(body_of(PRESENTER_RS, command).contains("require_presenter(window.label())?;"), "{command}");
    }
}

// ── 4. The send's body is built by serde: the text stays data ───────────────────────────────────────────────────

#[test]
fn t04_the_send_body_is_exactly_text_and_typed() {
    let hostile = "say \"hi\"\r\nx-nakama-panel: forged\r\n\r\n{\"evil\":1}";
    let body = converse_body(hostile);
    let parsed: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(parsed, json!({ "text": hostile, "typed": true }));
    assert!(!body.contains('\r') && !body.contains('\n'), "a raw line break left the body: {body}");
    assert!(!TALK_BOX_RS.contains("format!(\"{{\\\"text"), "the body is never hand-formatted");
}

#[test]
fn t04_a_hostile_sentence_never_reaches_the_request_head() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let server = thread::spawn(move || read_one(&listener, Duration::ZERO, "HTTP/1.1 200 OK\r\n\r\n{\"ok\":true,\"reply\":\"hello\"}"));
    let hostile = "a\r\nx-nakama-panel: forged\r\nb";
    let outcome = send_with(&SendGate::default(), hostile, true, |body| {
        daemon_http::request_long(&url, "POST", "/api/avatar/converse", Some(body), SEND_TIMEOUT)
    });
    let seen = server.join().unwrap();
    assert_eq!(outcome, SendOutcome::Reply { text: "hello".into() });
    let (head, body) = seen.split_once("\r\n\r\n").unwrap();
    assert!(head.starts_with("POST /api/avatar/converse HTTP/1.1\r\n"));
    assert!(!head.contains("forged"), "{head}");
    assert_eq!(serde_json::from_str::<Value>(body).unwrap(), json!({ "text": hostile, "typed": true }));
}

// ── 5. The persona id the shell writes into a path is a strict slug ─────────────────────────────────────────────

#[test]
fn t05_a_persona_id_that_is_not_a_slug_is_refused_before_any_request() {
    for bad in ["a/b", "..", "../etc", "two words", "x\r\nHost: evil", "", "-lead", "_lead", "é", &"a".repeat(81)] {
        assert!(!is_persona_slug(bad), "{bad:?} passed");
        let list = json!([{ "id": bad, "avatar": { "enabled": true, "voice": { "enabled": true } } }]).to_string();
        assert_eq!(pick_persona(&list), None, "{bad:?} was picked");
    }
    for good in ["companion", "Dragon_1", "my-dragon", &"a".repeat(80)] {
        assert!(is_persona_slug(good), "{good:?} refused");
    }
    // The pick: the avatar-enabled persona, else the first.
    let two = json!([{ "id": "first", "avatar": { "enabled": false } }, { "id": "dragon", "avatar": { "enabled": true } }]);
    assert_eq!(pick_persona(&two.to_string()), Some("dragon".into()));
    let none = json!([{ "id": "first" }, { "id": "second" }]);
    assert_eq!(pick_persona(&none.to_string()), Some("first".into()));
    // The voice switch asks for the id from the pick, never from the page.
    let voice = body_of(TALK_BOX_RS, "fn toggle_now");
    assert!(voice.find("pick_persona(&body)").unwrap() < voice.find("format!(\"{PERSONAS_PATH}/{id}\")").unwrap());
}

// ── 6. Closed names; no command takes a path or a body ──────────────────────────────────────────────────────────

#[test]
fn t06_unknown_names_are_refused_and_no_command_takes_a_path_or_body() {
    for bad in ["", "Mic", "panel", "../mic", "mic ", "Persona", "persona ", "PUT /api/settings"] {
        assert_eq!(Toggle::parse(bad), None, "{bad:?}");
        assert_eq!(OpenTarget::parse(bad), None, "{bad:?}");
    }
    assert_eq!(Toggle::parse("persona"), Some(Toggle::Persona));
    assert_eq!(Toggle::parse("mic"), Some(Toggle::Mic));
    assert_eq!(Toggle::parse("wake"), Some(Toggle::Wake));
    assert_eq!(Toggle::parse("voice"), Some(Toggle::Voice));
    assert_eq!(Toggle::parse("quiet-hours"), Some(Toggle::QuietHours));
    // Each command's arguments, from its signature: only these, and none is a method, path, header or body.
    let allowed: [(&str, &[&str]); 5] = [
        ("talk_send", &["text: String"]),
        ("talk_toggle", &["name: String", "on: bool"]),
        ("talk_open", &["target: String"]),
        ("talk_close", &[]),
        ("talk_can_send", &[]),
    ];
    for (command, args) in allowed {
        let body = body_of(TALK_BOX_RS, &format!("pub async fn {command}"));
        let signature = &body[..body.find("->").unwrap()];
        let page_args: Vec<&str> = signature
            .split(['(', ','])
            .map(str::trim)
            .filter(|a| a.contains(": ") && !a.contains("fn ") && !a.contains("WebviewWindow") && !a.contains("AppHandle") && !a.contains("State<"))
            .map(|a| a.trim_end_matches(')').trim())
            .collect();
        assert_eq!(page_args, args.to_vec(), "{command}");
        for word in ["method", "path", "header", "json", "body", "url"] {
            assert!(!signature.contains(&format!("{word}:")), "{command} takes {word}");
        }
    }
}

// ── 7. A slow reply arrives; a timeout is never a second send ───────────────────────────────────────────────────

/// One request read whole, answered after `delay`; returns what was sent. Counts connections in `hits` if given.
fn read_one(listener: &TcpListener, delay: Duration, answer: &str) -> String {
    let (mut socket, _) = listener.accept().unwrap();
    let mut seen = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        let text = String::from_utf8_lossy(&seen).to_string();
        if let Some((head, body)) = text.split_once("\r\n\r\n") {
            let length = head
                .lines()
                .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                .unwrap_or(0);
            if body.len() >= length {
                break;
            }
        }
        let n = socket.read(&mut buf).unwrap();
        if n == 0 {
            break;
        }
        seen.extend_from_slice(&buf[..n]);
    }
    thread::sleep(delay);
    let _ = socket.write_all(answer.as_bytes());
    String::from_utf8_lossy(&seen).to_string()
}

#[test]
fn t07_a_reply_slower_than_the_shells_usual_wait_still_arrives() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let server = thread::spawn(move || read_one(&listener, Duration::from_millis(2200), "HTTP/1.1 200 OK\r\n\r\n{\"ok\":true,\"reply\":\"late but here\"}"));
    let outcome = send_with(&SendGate::default(), "hello", true, |body| {
        daemon_http::request_long(&url, "POST", "/api/avatar/converse", Some(body), SEND_TIMEOUT)
    });
    server.join().unwrap();
    assert_eq!(outcome, SendOutcome::Reply { text: "late but here".into() });
    assert!(SEND_TIMEOUT >= Duration::from_secs(60), "the send waits for a whole Brain turn");
}

#[test]
fn t07_a_timeout_is_one_send_never_two() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(false).unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let hits = Arc::new(AtomicUsize::new(0));
    let counted = hits.clone();
    let server = thread::spawn(move || {
        let _ = read_one(&listener, Duration::from_millis(900), "HTTP/1.1 200 OK\r\n\r\n{}");
        counted.fetch_add(1, Ordering::SeqCst);
        // Any second connection inside the window would be a retry.
        listener.set_nonblocking(true).unwrap();
        thread::sleep(Duration::from_millis(600));
        while listener.accept().is_ok() {
            counted.fetch_add(1, Ordering::SeqCst);
        }
    });
    let gate = SendGate::default();
    let outcome = send_with(&gate, "hello", true, |body| {
        daemon_http::request_long(&url, "POST", "/api/avatar/converse", Some(body), Duration::from_millis(300))
    });
    server.join().unwrap();
    assert_eq!(outcome, SendOutcome::Failed);
    assert_eq!(hits.load(Ordering::SeqCst), 1, "a timed-out send was sent again");
    // The gate is free again after a failure, and holds while a send is in flight.
    let mut inner = None;
    let first = send_with(&gate, "one", true, |_| {
        inner = Some(send_with(&gate, "two", true, |_| panic!("a second send went out while one was in flight")));
        Ok((200, "{\"reply\":\"ok\"}".into()))
    });
    assert_eq!(first, SendOutcome::Reply { text: "ok".into() });
    assert_eq!(inner, Some(SendOutcome::InFlight));
}

#[test]
fn t07_the_send_refuses_empty_and_over_long_text_without_a_call() {
    let gate = SendGate::default();
    assert_eq!(send_with(&gate, "   ", true, |_| panic!("called")), SendOutcome::Empty);
    assert_eq!(send_with(&gate, &"x".repeat(SEND_MAX_CHARS + 1), true, |_| panic!("called")), SendOutcome::TooLong);
    let at_cap = send_with(&gate, &"é".repeat(SEND_MAX_CHARS), true, |_| Ok((200, "{\"reply\":\"\"}".into())));
    assert_eq!(at_cap, SendOutcome::Silent, "the cap counts characters, not bytes");
}

#[test]
fn t07_each_daemon_answer_has_its_one_outcome() {
    assert_eq!(send_outcome(200, r#"{"ok":true,"reply":"  hi  "}"#), SendOutcome::Reply { text: "hi".into() });
    assert_eq!(send_outcome(200, r#"{"ok":true,"reply":"","skipped":true}"#), SendOutcome::Silent);
    assert_eq!(send_outcome(202, r#"{"held":true}"#), SendOutcome::Held);
    assert_eq!(send_outcome(403, r#"{"reason":"x"}"#), SendOutcome::Dropped);
    assert_eq!(send_outcome(409, r#"{"error":"busy","reason":"self_speech"}"#), SendOutcome::Busy);
    assert_eq!(send_outcome(503, "{}"), SendOutcome::NoBrain);
    assert_eq!(send_outcome(502, r#"{"error":"boom"}"#), SendOutcome::Failed);
    // A refused turn names why with a closed word; nothing else of the answer is read.
    assert_eq!(send_outcome(502, r#"{"ok":false,"error":"no avatar-enabled persona","reason":"persona_off"}"#), SendOutcome::PersonaOff);
    assert_eq!(send_outcome(502, r#"{"ok":false,"error":"still loading: waiting for chat","reason":"loading"}"#), SendOutcome::Waking);
    assert_eq!(send_outcome(502, r#"{"reason":"persona_off\r\nx"}"#), SendOutcome::Failed);
    assert_eq!(send_outcome(502, r#"{"reason":"self_speech"}"#), SendOutcome::Failed);
    assert_eq!(send_outcome(502, "not json"), SendOutcome::Failed);
    assert_eq!(send_outcome(409, r#"{"reason":"persona_off"}"#), SendOutcome::Busy, "only a refused turn (502) is read for it");
    assert_eq!(serde_json::to_value(SendOutcome::PersonaOff).unwrap(), json!({ "kind": "persona-off" }));
    assert_eq!(serde_json::to_value(SendOutcome::Waking).unwrap(), json!({ "kind": "waking" }));
    assert_eq!(send_outcome(401, "{}"), SendOutcome::Failed);
}

// ── 8. No token: the box says so; the token is in no result, event or log ──────────────────────────────────────

#[test]
fn t08_with_no_token_the_send_says_so_and_makes_no_call() {
    let outcome = send_with(&SendGate::default(), "hello", false, |_| panic!("an attached daemon was called"));
    assert_eq!(outcome, SendOutcome::NoToken);
    assert_eq!(serde_json::to_value(&outcome).unwrap(), json!({ "kind": "no-token" }));
    assert_eq!(serde_json::to_value(ToggleOutcome::NoToken).unwrap(), json!({ "kind": "no-token" }));
    // toggle_now says no-token before any request too.
    let toggle = body_of(TALK_BOX_RS, "fn toggle_now");
    assert!(toggle.find("holds_panel_token()").unwrap() < toggle.find("daemon()").unwrap());
}

#[test]
fn t08_the_token_appears_in_no_command_result_event_or_log() {
    // The talk module never touches the token itself: it asks daemon_http yes or no.
    for word in ["PANEL_TOKEN", "::panel_token", "panel_token_for", "carry_panel_token", "x-nakama-panel", "derive_panel_token", "println!", "eprintln!", "log::"] {
        assert!(!TALK_BOX_RS.contains(word), "talk_box.rs contains {word}");
    }
    // Results carry only closed kinds and the reply's text.
    for outcome in [
        SendOutcome::Silent, SendOutcome::Busy, SendOutcome::Held, SendOutcome::Dropped, SendOutcome::NoBrain, SendOutcome::PersonaOff, SendOutcome::Waking,
        SendOutcome::NoToken, SendOutcome::InFlight, SendOutcome::TooLong, SendOutcome::Empty, SendOutcome::Failed,
    ] {
        let value = serde_json::to_value(&outcome).unwrap();
        assert_eq!(value.as_object().unwrap().len(), 1, "{value}");
    }
    // The one event the box hears carries nothing.
    assert!(TALK_BOX_RS.contains("app.emit_to(TALK_LABEL, OPENED_EVENT, ())"));
    assert_eq!(TALK_BOX_RS.matches("emit_to(").count(), 2, "one event to the box, one to the main window");
    // A daemon answer that echoed a token is never passed through: only `reply` is read.
    let echoed = send_outcome(200, r#"{"reply":"hi","token":"8a46b965","headers":{"x-nakama-panel":"8a46b965"}}"#);
    assert_eq!(serde_json::to_string(&echoed).unwrap(), r#"{"kind":"reply","text":"hi"}"#);
}

// ── 18 (shell half). The merge traps ────────────────────────────────────────────────────────────────────────────

#[test]
fn t18_the_wake_switch_keeps_words_general_and_heard_as() {
    let stored = json!({ "settings": { "conversation": { "wake": {
        "on": false, "words": ["dragon", "hey nakama"], "general": true, "heardAs": { "dragon": ["drag on"] }
    }, "other": 1 } } });
    let patch: Value = serde_json::from_str(&wake_patch(&stored.to_string(), true).unwrap()).unwrap();
    assert_eq!(patch, json!({ "conversation": { "wake": {
        "on": true, "words": ["dragon", "hey nakama"], "general": true, "heardAs": { "dragon": ["drag on"] }
    } } }));
    // Nothing stored yet: only `on`.
    let fresh: Value = serde_json::from_str(&wake_patch(r#"{"settings":{}}"#, true).unwrap()).unwrap();
    assert_eq!(fresh, json!({ "conversation": { "wake": { "on": true } } }));
    // An unreadable answer is never written blind.
    assert!(wake_patch("not json", true).is_err());
    assert!(wake_patch(r#"{"settings":{"conversation":{"wake":"on"}}}"#, true).is_err());
    assert!(wake_patch(r#"{"nope":1}"#, true).is_err());
}

#[test]
fn t18_the_voice_switch_keeps_every_other_avatar_field() {
    let avatar = json!({
        "enabled": true, "model": "dragon.glb", "scale": 1.2,
        "voice": { "enabled": false, "engine": "pocket", "voice": "alba", "speed": 1.1 },
        "overlay": { "x": 10 }
    });
    let list = json!([{ "id": "dragon", "name": "Drako", "avatar": avatar }]).to_string();
    let patch: Value = serde_json::from_str(&voice_patch(&list, "dragon", true).unwrap()).unwrap();
    let mut want = avatar.clone();
    want["voice"]["enabled"] = Value::Bool(true);
    assert_eq!(patch, json!({ "avatar": want }));
    assert!(voice_patch(&list, "other", true).is_err());
    assert!(voice_patch(&json!([{ "id": "dragon" }]).to_string(), "dragon", true).is_err());
    // The two safe patches carry only their own bit.
    assert_eq!(serde_json::from_str::<Value>(&quiet_hours_patch(true)).unwrap(), json!({ "companion": { "quietHours": { "enabled": true } } }));
    assert_eq!(serde_json::from_str::<Value>(&mic_body(false)).unwrap(), json!({ "on": false }));
}

// ── The persona switch ───────────────────────────────────────────────────────────────────────────────────────────

#[test]
fn the_persona_switch_writes_only_enabled_to_the_companion_the_shell_picked() {
    assert_eq!(serde_json::from_str::<Value>(&persona_power_body(true)).unwrap(), json!({ "enabled": true }));
    assert_eq!(serde_json::from_str::<Value>(&persona_power_body(false)).unwrap(), json!({ "enabled": false }));
    let toggle = body_of(TALK_BOX_RS, "fn toggle_now");
    let arm = &toggle[toggle.find("Toggle::Persona =>").unwrap()..toggle.find("Toggle::Mic =>").unwrap()];
    // The id is the shell's own pick from the open list (a strict slug), never the page's; the body is the fixed one.
    assert!(arm.find("get_ok(&url, PERSONAS_PATH)").unwrap() < arm.find("pick_persona(&body)").unwrap());
    assert!(arm.find("pick_persona(&body)").unwrap() < arm.find("format!(\"{PERSONAS_PATH}/{id}\")").unwrap());
    assert!(arm.contains("\"PUT\"") && arm.contains("persona_power_body(on)"));
    // Turning on waits for the CLI to start: the long wait, still one attempt.
    assert!(arm.contains("request_long(") && arm.contains("PERSONA_SWITCH_TIMEOUT"));
    assert!(PERSONA_SWITCH_TIMEOUT >= Duration::from_secs(30));
    // No token check is skipped: toggle_now says no-token before the arm runs (t08).
    assert!(toggle.find("holds_panel_token()").unwrap() < toggle.find("Toggle::Persona =>").unwrap());
}

// ── Placement ───────────────────────────────────────────────────────────────────────────────────────────────────

#[test]
fn the_box_sits_above_the_crown_and_flips_when_there_is_no_room() {
    let work = Rect { left: 0, top: 0, right: 1920, bottom: 1040 };
    let size = (380, 250);
    // Room above: centred above.
    assert_eq!(place_box((960, 600), size, work, 12), (770, 338));
    // No room above: below.
    assert_eq!(place_box((960, 100), size, work, 12), (770, 112));
    // Clamped at the left and right edges.
    assert_eq!(place_box((20, 600), size, work, 12).0, 0);
    assert_eq!(place_box((1910, 600), size, work, 12).0, 1540);
    // A short work area: to the side, right first, else left.
    let short = Rect { left: 0, top: 0, right: 1920, bottom: 400 };
    assert_eq!(place_box((500, 200), size, short, 12), (512, 75));
    assert_eq!(place_box((1800, 200), size, short, 12), (1408, 75));
    // A second monitor at negative coordinates.
    let left_screen = Rect { left: -1920, top: 0, right: 0, bottom: 1040 };
    assert_eq!(place_box((-960, 600), size, left_screen, 12), (-1150, 338));
    // CSS pixels to physical, with scale.
    let area = crate::cursor_watch::CursorArea { work: Rect { left: 1920, top: 0, right: 4480, bottom: 1400 }, scale: 1.5 };
    assert_eq!(anchor_to_physical((100.0, 200.0), &area), (2070, 300));
}

// ── 19. The box opens only from presenter_talk ──────────────────────────────────────────────────────────────────

#[test]
fn t19_the_box_opens_only_from_the_presenters_own_command() {
    // Inside talk_box.rs: the window is built only by `open`, and `open` is called only by `toggle`.
    assert_eq!(TALK_BOX_RS.matches("WebviewWindowBuilder::new(").count(), 1);
    assert!(body_of(TALK_BOX_RS, "fn open<").contains("None => build(app)?"));
    assert_eq!(TALK_BOX_RS.matches("build(app)").count(), 1);
    let opens: Vec<_> = TALK_BOX_RS.match_indices("open(app, anchor)").collect();
    assert_eq!(opens.len(), 1);
    assert!(body_of(TALK_BOX_RS, "pub fn toggle<").contains("open(app, anchor)"));
    // `follow` moves an open box and never shows a closed one.
    let follow = body_of(TALK_BOX_RS, "pub fn follow<");
    assert!(follow.contains("if !is_open(app)") && !follow.contains("show()") && !follow.contains("set_focus"));
    // Across the shell: only presenter_talk calls toggle; nothing else builds or shows the talk window.
    let sources = [
        ("presenter.rs", PRESENTER_RS),
        ("lib.rs", LIB_RS),
        ("chat_widget.rs", include_str!("chat_widget.rs")),
        ("tray.rs", include_str!("tray.rs")),
        ("window.rs", include_str!("window.rs")),
        ("daemon_endpoint.rs", include_str!("daemon_endpoint.rs")),
        ("stage_preview.rs", include_str!("stage_preview.rs")),
    ];
    for (name, whole) in sources {
        // The shipped code only: a test module may name the window to pin it.
        let source = whole.split("#[cfg(test)]").next().unwrap();
        let toggles = source.matches("talk_box::toggle(").count();
        if name == "presenter.rs" {
            assert_eq!(toggles, 1);
            assert!(body_of(source, "pub async fn presenter_talk<").contains("talk_box::toggle(&app, (x, y))"));
        } else {
            assert_eq!(toggles, 0, "{name} opens the talk box");
        }
        assert!(!source.contains("\"nakama-talk\""), "{name} names the talk window");
    }
    // Only the presenter window may call presenter_talk.
    let presenter: Value = serde_json::from_str(include_str!("../capabilities/presenter.json")).unwrap();
    assert!(presenter["permissions"].as_array().unwrap().contains(&json!("allow-presenter-talk")));
    for (name, file) in [
        ("default.json", include_str!("../capabilities/default.json")),
        ("chat-widget.json", include_str!("../capabilities/chat-widget.json")),
        ("stage-preview.json", include_str!("../capabilities/stage-preview.json")),
        ("talk-box.json", TALK_CAPABILITY),
    ] {
        assert!(!file.contains("allow-presenter-talk"), "{name} may open the talk box");
    }
}

#[test]
fn a_click_outside_hides_the_box_and_never_pulls_the_keyboard_back() {
    let build = body_of(TALK_BOX_RS, "fn build");
    assert!(build.contains("WindowEvent::Focused(false) => blur(&handle)"), "losing the keyboard hides the box");
    let blur = body_of(TALK_BOX_RS, "fn blur");
    assert!(blur.contains("talk.hide()"), "the blur hides the box");
    assert!(blur.contains("*before = None"), "the window saved at open is dropped");
    assert!(!blur.contains("give_back"), "a click outside keeps the keyboard where the click put it");
    assert!(blur.find("still_in_front").unwrap() < blur.find("talk.hide()").unwrap(), "a focus move inside the box is not a click outside");
    // close takes the saved window before it hides, so the blur that hide causes cannot drop it first.
    let close = body_of(TALK_BOX_RS, "pub fn close");
    let (taken, hidden) = (close.find("b.take()").expect("close takes the window"), close.find("talk.hide()").expect("close hides"));
    assert!(taken < hidden, "close takes the window, then hides");
}

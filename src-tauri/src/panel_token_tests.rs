//! The shell's side of the panel proof (design note § 3 and § 8: the grant and the token the window asks for).
//!
//! THE CONTRACT (the daemon and UI test files use the same names):
//!  - lib.rs: `mod panel_token;` and, under `#[cfg(test)]`, `#[path = "panel_token_tests.rs"] mod panel_token_tests;`.
//!  - `crate::panel_token::derive_panel_token(secret: &[u8; 32]) -> String`: lower-case hex of
//!    HMAC-SHA256(secret, b"nakama-panel-v1"). The secret is the launch secret the ModerationSigner already holds
//!    (the same 32 bytes the daemon reads from NAKAMA_MODERATION_SECRET); no second secret.
//!  - `crate::panel_token::panel_token_for(signer: &ModerationSigner, label: &str, ownership: &DaemonOwnership)
//!    -> Result<String, String>`: the window gate is the signer's. `main` and `nakama-chat` only ("window not
//!    authorized" for any other); refused when attached (the error names "attached"); refused with no running owned
//!    daemon.
//!  - the Tauri command `panel_token`, listed in build.rs, granted as `allow-panel-token` in default.json and
//!    chat-widget.json only, registered in lib.rs's invoke handler as `panel_token::panel_token`.
//!  - `daemon_http.rs` sends `x-nakama-panel` on the shell's own calls to the daemon.
//!  - the token is never put in the environment: panel_token.rs has no `set_var` and no `.env(`.
//!
//! The cross-language vector: key = 32 bytes of 7, the token is
//! 8a46b965333ed0d6edbc071c73c4821e9040d9238a570bfd42b12c754d472710 (the daemon test pins the same hex).

use crate::daemon_ownership::DaemonOwnership;
use crate::moderation_signer::ModerationSigner;
use crate::panel_token::{derive_panel_token, panel_token_for};
use serde_json::{json, Value};
use std::process::{Command, Stdio};

const VECTOR: &str = "8a46b965333ed0d6edbc071c73c4821e9040d9238a570bfd42b12c754d472710";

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
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        run(&ModerationSigner::new().unwrap(), &ownership)
    }));
    ownership.close("").unwrap();
    if let Err(error) = outcome {
        std::panic::resume_unwind(error);
    }
}

#[test]
fn the_token_matches_the_daemons_derivation() {
    assert_eq!(derive_panel_token(&[7u8; 32]), VECTOR);
    assert_ne!(derive_panel_token(&[9u8; 32]), VECTOR);
}

#[test]
fn the_two_desk_windows_get_a_token_from_an_owned_daemon() {
    with_owned(|signer, owner| {
        let main = panel_token_for(signer, "main", owner).unwrap();
        let chat = panel_token_for(signer, "nakama-chat", owner).unwrap();
        assert_eq!(main.len(), 64);
        assert!(main.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert_eq!(main, chat, "one launch, one token");
    });
}

#[test]
fn two_launches_have_two_tokens() {
    with_owned(|first, owner| {
        let second = ModerationSigner::new().unwrap();
        assert_ne!(
            panel_token_for(first, "main", owner).unwrap(),
            panel_token_for(&second, "main", owner).unwrap()
        );
    });
}

#[test]
fn every_other_window_is_refused() {
    with_owned(|signer, owner| {
        for label in ["presenter", "stage-preview", "browser", "main-2", "", "MAIN"] {
            let refused = panel_token_for(signer, label, owner).unwrap_err();
            assert!(refused.contains("window not authorized"), "{label}: {refused}");
        }
    });
}

#[test]
fn an_attached_daemon_gets_no_token() {
    let signer = ModerationSigner::new().unwrap();
    let ownership = DaemonOwnership::default();
    ownership.mark_attached();
    let refused = panel_token_for(&signer, "main", &ownership).unwrap_err();
    assert!(refused.to_lowercase().contains("attached"), "{refused}");
}

#[test]
fn no_running_owned_daemon_gets_no_token() {
    let signer = ModerationSigner::new().unwrap();
    assert!(panel_token_for(&signer, "main", &DaemonOwnership::default()).is_err());
}

#[test]
fn the_token_command_is_granted_to_the_two_desk_windows_only() {
    assert!(include_str!("../build.rs").contains("\"panel_token\""));
    for source in [
        include_str!("../capabilities/default.json"),
        include_str!("../capabilities/chat-widget.json"),
    ] {
        let capability: Value = serde_json::from_str(source).unwrap();
        assert!(capability["permissions"]
            .as_array()
            .unwrap()
            .contains(&json!("allow-panel-token")));
    }
    for source in [
        include_str!("../capabilities/presenter.json"),
        include_str!("../capabilities/stage-preview.json"),
    ] {
        assert!(!source.contains("allow-panel-token"));
    }
    assert!(include_str!("lib.rs").contains("panel_token::panel_token"));
}

#[test]
fn the_shell_sends_the_token_on_its_own_daemon_calls() {
    assert!(include_str!("daemon_http.rs").contains("x-nakama-panel"));
}

#[test]
fn the_token_never_enters_an_environment() {
    let source = include_str!("panel_token.rs");
    assert!(!source.contains("set_var"));
    assert!(!source.contains(".env("));
    let before: Vec<(String, String)> = std::env::vars().collect();
    with_owned(|signer, owner| {
        let token = panel_token_for(signer, "main", owner).unwrap();
        assert!(std::env::vars().all(|(_, value)| !value.contains(&token)));
    });
    assert_eq!(before.len(), std::env::vars().count());
}

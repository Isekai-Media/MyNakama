//! The per-launch signing key never leaves Rust except in the owned daemon's child environment.
use crate::daemon_ownership::{DaemonMode, DaemonOwnership};
use hmac::{Hmac, Mac};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::Sha256;
use std::{
    process::Command,
    sync::{Arc, Mutex, TryLockError},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};

const SECRET_ENV: &str = "NAKAMA_MODERATION_SECRET";
const PROOF_LIFE_MS: u64 = 10_000;
const MAX_REQUEST_BYTES: usize = 3_072;
const REQUEST_FIELDS: [&str; 9] = [
    "action",
    "platform",
    "targetId",
    "targetName",
    "durationSec",
    "confirmed",
    "reason",
    "messageId",
    "broadcastId",
];

// Intentionally no Debug/Serialize: neither diagnostics nor IPC can expose this state.
pub struct ModerationSigner {
    secret: [u8; 32],
    ban_pending: Mutex<()>,
}

impl ModerationSigner {
    pub fn new() -> Result<Self, String> {
        let mut secret = [0; 32];
        getrandom::fill(&mut secret).map_err(|_| "Moderation unavailable: random source failed")?;
        Ok(Self { secret, ban_pending: Mutex::new(()) })
    }

    /// Child-only environment; never std::env::set_var or an on-disk config.
    pub fn handoff(&self, command: &mut Command) {
        command.env(SECRET_ENV, hex(&self.secret));
    }

    /// The panel proof's token: the same window and ownership gate as a signature, then a
    /// one-way derivation of this launch's secret. The token comes out; the secret never does.
    pub(crate) fn panel_token(&self, label: &str, ownership: &DaemonOwnership) -> Result<String, String> {
        Self::authorize(label, ownership).map_err(|error| error.replacen("Moderation", "Panel proof", 1))?;
        Ok(crate::panel_token::derive_panel_token(&self.secret))
    }

    fn authorize(
        label: &str,
        ownership: &DaemonOwnership,
    ) -> Result<(), String> {
        if !matches!(label, "main" | "nakama-chat") {
            return Err("Moderation unavailable: window not authorized".into());
        }
        if ownership.closing() {
            return Err("Moderation unavailable: daemon closing".into());
        }
        // Reap an exited owned child before checking mode: a stale handle cannot authorize a proof.
        let running = ownership.running();
        match ownership.mode() {
            DaemonMode::Attached => {
                return Err(
                    "Moderation off: attached daemon did not receive this launch's secret".into(),
                )
            }
            DaemonMode::Owned if running => {}
            _ => return Err("Moderation unavailable: no running owned daemon".into()),
        }
        Ok(())
    }

    fn sign_with_confirmation(
        &self,
        label: &str,
        ownership: &DaemonOwnership,
        request: &Value,
        confirm: impl FnOnce(&str) -> bool,
    ) -> Result<Proof, String> {
        Self::authorize(label, ownership)?;
        validate(request)?;
        let _pending;
        if request["action"] == "ban" {
            _pending = self.ban_pending.try_lock()
                .or_else(|error| match error {
                    // This mutex protects only the pending slot, not mutable data. A dialog panic
                    // releases that slot; retain the recovered guard so later dialogs still serialize.
                    TryLockError::Poisoned(poisoned) => Ok(poisoned.into_inner()),
                    TryLockError::WouldBlock => Err("A ban confirmation is already open"),
                })?;
            let text = ban_confirmation_text(request)?;
            if !confirm(&text) { return Err("Ban cancelled".into()); }
        }
        // A native dialog can outlive the daemon or the shell's closing transition.
        Self::authorize(label, ownership)?;
        let mut nonce = [0; 16];
        getrandom::fill(&mut nonce).map_err(|_| "Moderation unavailable: random source failed")?;
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "Moderation unavailable: clock failed")?
            .as_millis();
        let expires_at = u64::try_from(millis)
            .ok()
            .and_then(|n| n.checked_add(PROOF_LIFE_MS))
            .ok_or("Moderation unavailable: clock overflow")?;
        proof(&self.secret, request, hex(&nonce), expires_at)
    }
}

fn ban_confirmation_text(request: &Value) -> Result<String, String> {
    let platform = request["platform"].as_str().ok_or("Moderation request is invalid")?;
    let field = if platform == "youtube" { "targetId" } else { "targetName" };
    let target = request[field].as_str().ok_or("Ban target is invalid")?;
    let valid = |s: &str| !s.is_empty() && s.len() <= 64
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if !valid(target) { return Err("Ban target is invalid".into()); }
    if platform == "youtube" {
        let broadcast = request["broadcastId"].as_str().ok_or("Ban broadcast is invalid")?;
        if !valid(broadcast) { return Err("Ban broadcast is invalid".into()); }
        Ok(format!("Ban {target} on {platform} (broadcast {broadcast})?"))
    } else {
        Ok(format!("Ban {target} on {platform}?"))
    }
}

fn native_confirm(window: &WebviewWindow, text: &str) -> bool {
    explicit_ban(window.dialog().message(text).title("Confirm ban")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom("Cancel".into(), "Ban".into()))
        .blocking_show_with_result())
}

fn explicit_ban(result: MessageDialogResult) -> bool {
    matches!(result, MessageDialogResult::Custom(label) if label == "Ban")
}


fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn validate(request: &Value) -> Result<(), String> {
    let bad = || "Moderation request is invalid".to_string();
    let fields = request.as_object().ok_or_else(bad)?;
    if fields
        .keys()
        .any(|key| !REQUEST_FIELDS.contains(&key.as_str()))
        || serde_json::to_vec(request).map_err(|_| bad())?.len() > MAX_REQUEST_BYTES
    {
        return Err(bad());
    }
    let action = request["action"].as_str().ok_or_else(bad)?;
    let platform = request["platform"].as_str().ok_or_else(bad)?;
    if !matches!(action, "timeout" | "ban" | "delete-message")
        || !matches!(platform, "twitch" | "kick" | "youtube")
        || (platform == "youtube" && action == "delete-message")
    {
        return Err("Moderation action is not allowed".into());
    }
    for name in [
        "targetId",
        "targetName",
        "reason",
        "messageId",
        "broadcastId",
    ] {
        if !request[name].is_null() && !request[name].is_string() {
            return Err(bad());
        }
    }
    if !request["confirmed"].is_null() && !request["confirmed"].is_boolean() {
        return Err(bad());
    }
    if action == "ban" && request["confirmed"] != true {
        return Err("Ban requires confirmation".into());
    }
    if (action == "timeout" || !request["durationSec"].is_null())
        && !matches!(
            request["durationSec"].as_u64(),
            Some(60 | 600 | 3600 | 86400)
        )
    {
        return Err(bad());
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Proof {
    nonce: String,
    expires_at: u64,
    sig: String,
}

fn proof(
    secret: &[u8; 32],
    request: &Value,
    nonce: String,
    expires_at: u64,
) -> Result<Proof, String> {
    let text = serde_json::to_vec(&json!([
        "nakama-moderation-v1",
        request["action"],
        request["platform"],
        request["targetId"],
        request["targetName"],
        request["durationSec"],
        request["confirmed"],
        request["reason"],
        request["messageId"],
        request["broadcastId"],
        nonce,
        expires_at
    ]))
    .map_err(|_| "Moderation request cannot be serialized")?;
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret).map_err(|_| "Moderation signing unavailable")?;
    mac.update(&text);
    Ok(Proof {
        nonce,
        expires_at,
        sig: hex(&mac.finalize().into_bytes()),
    })
}

/// The caller label is supplied by Tauri, not by a request argument. This does not attest a DOM gesture:
/// scripts in either authorized page can invoke it directly (the named M2b threat-model limit).
#[tauri::command]
pub async fn sign_moderation(
    window: WebviewWindow,
    ownership: State<'_, DaemonOwnership>,
    signer: State<'_, Arc<ModerationSigner>>,
    request: Value,
) -> Result<Proof, String> {
    let ownership = ownership.inner().clone();
    let signer = Arc::clone(signer.inner());
    tauri::async_runtime::spawn_blocking(move || {
        signer.sign_with_confirmation(window.label(), &ownership, &request,
            |text| native_confirm(&window, text))
    }).await.map_err(|_| "Moderation confirmation failed".to_string())?
}

#[cfg(test)]
impl ModerationSigner {
    pub(crate) fn sign_for(&self, label: &str, ownership: &DaemonOwnership, request: &Value) -> Result<Proof, String> {
        self.sign_with_confirmation(label, ownership, request, |_| false)
    }
}

#[cfg(test)]
#[path = "moderation_signer_interop_tests.rs"]
mod interop_tests;

#[cfg(test)]
mod tests {
#[test]
fn moderation_signer_cancel_is_first_and_only_explicit_ban_can_confirm() {
    let source = include_str!("moderation_signer.rs");
    let production = source.split("#[test]").next().unwrap();
    assert!(production.contains("OkCancelCustom(\"Cancel\".into(), \"Ban\".into())"));
    assert!(production.contains("blocking_show_with_result()"));
    assert!(explicit_ban(MessageDialogResult::Custom("Ban".into())));
    for result in [
        MessageDialogResult::Cancel, MessageDialogResult::Ok,
        MessageDialogResult::Yes, MessageDialogResult::No,
        MessageDialogResult::Custom("Cancel".into()),
        MessageDialogResult::Custom("ban".into()),
        MessageDialogResult::Custom("".into()),
    ] {
        assert!(!explicit_ban(result));
    }
}

    use super::*;

    fn with_owned(run: impl FnOnce(&ModerationSigner, &DaemonOwnership)) {
        let child = Command::new("node").args(["-e", "setTimeout(()=>{},10000)"])
            .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null()).spawn().unwrap();
        let ownership = DaemonOwnership::default();
        ownership.take(child).unwrap();
        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&ModerationSigner::new().unwrap(), &ownership)));
        ownership.close("").unwrap();
        if let Err(error) = outcome { std::panic::resume_unwind(error); }
    }

    /// Ruling (2026-12-01): the signer hands out the DERIVED panel token, never the root secret or its bytes.
    #[test]
    fn the_signer_hands_out_the_derived_panel_token_never_the_secret() {
        let source = include_str!("moderation_signer.rs");
        let production = source.split("#[cfg(test)]").next().unwrap();
        // Every read of the secret, named: the owned child's environment, the moderation proof, the panel token.
        assert_eq!(production.matches("self.secret").count(), 3);
        assert!(production.contains("command.env(SECRET_ENV, hex(&self.secret))"));
        assert!(production.contains("proof(&self.secret, request"));
        assert!(production.contains("derive_panel_token(&self.secret)"));
        // No method returns bytes of any kind, and the struct cannot be printed or serialized.
        for signature in ["-> [u8", "-> &[u8", "-> Vec<u8>", "-> &'static [u8", "-> Option<[u8"] {
            assert!(!production.contains(signature), "{signature}");
        }
        let before_struct = production.split("pub struct ModerationSigner").next().unwrap();
        assert!(before_struct.lines().rev().take(2).all(|line| !line.contains("#[derive")));
        with_owned(|signer, owner| {
            let mut child = Command::new("unused");
            signer.handoff(&mut child);
            let secret_hex = child.get_envs()
                .find(|(key, _)| *key == SECRET_ENV)
                .and_then(|(_, value)| value)
                .unwrap().to_string_lossy().into_owned();
            let mut secret = [0u8; 32];
            for (i, byte) in secret.iter_mut().enumerate() {
                *byte = u8::from_str_radix(&secret_hex[i * 2..i * 2 + 2], 16).unwrap();
            }
            let token = signer.panel_token("main", owner).unwrap();
            assert_eq!(token, crate::panel_token::derive_panel_token(&secret), "derived from this launch's secret");
            assert!(!token.contains(&secret_hex), "the token is not the secret");
        });
    }

    #[test]
    fn ban_cancel_returns_no_proof_and_releases_confirmation_slot() {
        with_owned(|signer, owner| {
            let request = json!({"action":"ban","platform":"twitch","targetName":"exact_login","confirmed":true});
            let refused = signer.sign_with_confirmation("main", owner, &request, |text| {
                assert_eq!(text, "Ban exact_login on twitch?"); false
            });
            assert_eq!(refused.err().unwrap(), "Ban cancelled");
            assert!(signer.sign_with_confirmation("main", owner, &request, |_| true).is_ok());
        });
    }

    #[test]
    fn panic_in_confirmation_does_not_disable_future_bans_or_allow_stacking() {
        with_owned(|signer, owner| {
            let request = json!({"action":"ban","platform":"twitch","targetName":"exact_login","confirmed":true});
            let panicked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let _ = signer.sign_with_confirmation("main", owner, &request, |_| panic!("dialog failure"));
            }));
            assert!(panicked.is_err());
            assert!(signer.ban_pending.is_poisoned());
            assert_eq!(signer.sign_with_confirmation("main", owner, &request, |_| false).err().unwrap(), "Ban cancelled");
            assert!(signer.sign_with_confirmation("main", owner, &request, |_| {
                let nested = signer.sign_with_confirmation("nakama-chat", owner, &request, |_| panic!("stacked dialog"));
                assert_eq!(nested.err().unwrap(), "A ban confirmation is already open");
                true
            }).is_ok());
        });
    }

    #[test]
    fn ban_confirmations_cannot_stack_even_across_windows() {
        with_owned(|signer, owner| {
            let request = json!({"action":"ban","platform":"kick","targetName":"exact_login","confirmed":true});
            assert!(signer.sign_with_confirmation("main", owner, &request, |_| {
                let second = signer.sign_with_confirmation("nakama-chat", owner, &request, |_| panic!("second dialog"));
                assert_eq!(second.err().unwrap(), "A ban confirmation is already open"); true
            }).is_ok());
        });
    }

    #[test]
    fn validation_and_ownership_precede_dialog_and_ownership_is_rechecked_after_it() {
        with_owned(|signer, owner| {
            let invalid = json!({"action":"ban","platform":"twitch","confirmed":true,"targetName":"viewer\nother"});
            assert!(signer.sign_with_confirmation("main", owner, &invalid, |_| panic!("invalid target dialog")).is_err());
            let request = json!({"action":"ban","platform":"youtube","targetId":"UC_fixture","broadcastId":"broadcast_fixture","confirmed":true});
            assert!(signer.sign_with_confirmation("presenter", owner, &request, |_| panic!("unauthorized dialog")).is_err());
            assert!(signer.sign_with_confirmation("main", owner, &request, |text| {
                assert_eq!(text, "Ban UC_fixture on youtube (broadcast broadcast_fixture)?");
                owner.close("").unwrap(); true
            }).is_err());
        });
    }

    #[test]
    fn timeout_and_delete_never_ask_for_confirmation() {
        with_owned(|signer, owner| {
            for request in [json!({"action":"timeout","platform":"kick","targetName":"viewer","durationSec":60}),
                json!({"action":"delete-message","platform":"twitch","messageId":"00000000-0000-4000-8000-000000000001"})] {
                assert!(signer.sign_with_confirmation("main", owner, &request, |_| panic!("non-ban dialog")).is_ok());
            }
        });
    }

    #[test]
    fn moderation_signer_matches_m2a_vector() {
        let request = json!({"action":"timeout","platform":"twitch","targetId":"1001","targetName":"spambot9","durationSec":600});
        let signed = proof(&[7; 32], &request, "fixed-nonce".into(), 1_800_000_010_000).unwrap();
        assert_eq!(
            signed.sig,
            "855a363087b79b53997214f8a93d31fa5d62a202f396370ab96543250db00c04"
        );
    }

    #[test]
    fn moderation_signer_grants_only_the_two_desk_windows() {
        let manifest = include_str!("../build.rs");
        assert!(manifest.contains("\"sign_moderation\""));
        for source in [
            include_str!("../capabilities/default.json"),
            include_str!("../capabilities/chat-widget.json"),
        ] {
            let capability: Value = serde_json::from_str(source).unwrap();
            assert!(capability["permissions"]
                .as_array()
                .unwrap()
                .contains(&json!("allow-sign-moderation")));
        }
        for source in [
            include_str!("../capabilities/presenter.json"),
            include_str!("../capabilities/stage-preview.json"),
        ] {
            assert!(!source.contains("allow-sign-moderation"));
        }
        let signer = ModerationSigner::new().unwrap();
        for label in ["presenter", "stage-preview", "browser", "main-2"] {
            assert!(signer
                .sign_for(label, &DaemonOwnership::default(), &json!({}))
                .err()
                .unwrap()
                .contains("window not authorized"));
        }
    }

    #[test]
    fn moderation_signer_closed_actions_and_confirmed_ban() {
        for request in [
            json!({"action":"run","platform":"twitch"}),
            json!({"action":"ban","platform":"twitch"}),
            json!({"action":"ban","platform":"twitch","confirmed":"true"}),
            json!({"action":"timeout","platform":"kick","durationSec":12}),
            json!({"action":"delete-message","platform":"youtube"}),
            json!({"action":"ban","platform":"twitch","confirmed":true,"extra":1}),
        ] {
            assert!(validate(&request).is_err());
        }
        assert!(validate(&json!({"action":"ban","platform":"twitch","confirmed":true})).is_ok());
    }

    #[test]
    fn moderation_signer_handoff_reuses_launch_secret_without_setting_parent_env() {
        let signer = ModerationSigner::new().unwrap();
        let other = ModerationSigner::new().unwrap();
        let before = std::env::var_os(SECRET_ENV);
        let mut first = Command::new("node");
        let mut restart = Command::new("node");
        signer.handoff(&mut first);
        signer.handoff(&mut restart);
        let value = |cmd: &Command| {
            cmd.get_envs()
                .find(|(key, _)| *key == SECRET_ENV)
                .unwrap()
                .1
                .unwrap()
                .to_string_lossy()
                .into_owned()
        };
        let encoded = value(&first);
        assert!(
            encoded.len() == 64
                && encoded
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        );
        // Boolean assertions never print either random key on failure.
        assert!(encoded == value(&restart));
        other.handoff(&mut restart);
        assert!(encoded != value(&restart));
        assert!(std::env::var_os(SECRET_ENV) == before);
    }
}

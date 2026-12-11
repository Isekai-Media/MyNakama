//! The shell's side of the panel proof (design § 3): the token a desk window carries on
//! its daemon calls. It is HMAC-SHA256(launch secret, "nakama-panel-v1") as lower-case hex, the same derivation the
//! daemon makes from the secret it was spawned with. The launch secret stays inside `ModerationSigner`; only the
//! derived token comes out, and only through the signer's own window and ownership gate.
use crate::daemon_ownership::DaemonOwnership;
use crate::moderation_signer::ModerationSigner;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use std::sync::Arc;
use tauri::{State, WebviewWindow};

const PANEL_CONTEXT: &[u8] = b"nakama-panel-v1";

/// One-way: the token cannot be turned back into the secret, and it signs nothing the moderation proof accepts.
pub fn derive_panel_token(secret: &[u8; 32]) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret).expect("HMAC-SHA256 accepts a 32-byte key");
    mac.update(PANEL_CONTEXT);
    mac.finalize().into_bytes().iter().map(|byte| format!("{byte:02x}")).collect()
}

/// The windows `main` and `nakama-chat` only, and only while this launch owns a running daemon: the signer's gate.
pub fn panel_token_for(
    signer: &ModerationSigner,
    label: &str,
    ownership: &DaemonOwnership,
) -> Result<String, String> {
    signer.panel_token(label, ownership)
}

/// The caller label comes from Tauri, not from an argument. Granted to `main` and `nakama-chat` in their capability
/// files; the gate refuses every other window again here.
#[tauri::command]
pub fn panel_token(
    window: WebviewWindow,
    ownership: State<'_, DaemonOwnership>,
    signer: State<'_, Arc<ModerationSigner>>,
) -> Result<String, String> {
    panel_token_for(signer.inner(), window.label(), ownership.inner())
}

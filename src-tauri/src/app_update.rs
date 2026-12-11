//! In-app updates: the main window asks for a check after the start, shows what a newer release
//! brings, and installs it on the user's click.
//!
//! The release manifest (`latest.json`) and the signed installer come from the endpoint in
//! `tauri.conf.json > plugins > updater`. Every download is verified against the public key shipped
//! in that same config before anything runs; a package whose signature does not match is refused
//! and the running version stays as it is. The manifest itself is not signed, so a verified package
//! must also be signed under a file name that carries exactly the announced version; an older setup
//! announced as newer is refused the same way, before anything shuts down. A build with no key (one built from source with the key
//! removed) never asks the network at all: its check fails in plain words.
//!
//! On Windows the installer replaces files the bundled daemon holds open, so the owned daemon is
//! stopped (its own shutdown, then its process tree) right before the installer starts. The
//! installer then relaunches the new version itself. If the installer cannot be started after that
//! (an antivirus took the fresh setup, a policy blocks it), this version relaunches itself instead of
//! staying hidden with no daemon.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Runtime};
use tauri_plugin_updater::{Error as UpdateError, Update, UpdaterExt};

use crate::app_exit;

pub const NOT_CONFIGURED: &str = "Updates are not set up in this build of Nakama.";
pub const UNREACHABLE: &str = "Nakama could not reach the update server. It will try again next time it starts.";
pub const NOT_PUBLISHED: &str = "No update information is published yet. Nakama will look again next time it starts.";
pub const SIGNATURE_REFUSED: &str =
    "The update's signature does not match this copy of Nakama, so it was refused. Nothing was installed.";
pub const NOTHING_PENDING: &str = "There is no update waiting to install. Check again after the next start.";
pub const VERSION_REFUSED: &str =
    "The update's installer is signed as a different version than announced, so it was refused. Nothing was installed.";

/// What the notice shows about a newer release.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub current_version: String,
    pub notes: Option<String>,
    pub date: Option<String>,
}

/// How long one request to the release server may take, the check or the whole download. Sized
/// for the setup (tens of MB) on a slow line, so a stalled connection ends instead of hanging.
pub const UPDATE_REQUEST_TIMEOUT: Duration = Duration::from_secs(20 * 60);

/// The update the last check found, kept for the install click, and whether the app has begun
/// shutting down for its installer (the before-exit hook ran).
#[derive(Default)]
pub struct PendingUpdate {
    update: Mutex<Option<Update>>,
    shutting_down: Arc<AtomicBool>,
}

/// What follows an installer that could not be started.
#[derive(Debug, PartialEq, Eq)]
pub enum InstallFailure {
    /// Nothing was shut down yet: the window shows the sentence and the app runs on.
    Report(String),
    /// Windows, tray and daemon are already gone: say why on stderr, then relaunch this version.
    Relaunch(String),
}

/// Decide what a failed install leaves to do, given whether the before-exit hook already ran.
pub fn after_failed_install(error: &UpdateError, shut_down: bool) -> InstallFailure {
    let line = plain_error(error);
    if shut_down {
        InstallFailure::Relaunch(line)
    } else {
        InstallFailure::Report(line)
    }
}

/// Whether the build ships a key to verify updates with.
pub fn updates_configured(pubkey: &str) -> bool {
    !pubkey.trim().is_empty()
}

/// The plain sentence for a failed check, download or install.
pub fn plain_error(error: &UpdateError) -> String {
    match error {
        UpdateError::Minisign(_)
        | UpdateError::Base64(_)
        | UpdateError::SignatureUtf8(_)
        | UpdateError::SignedVersionMismatch { .. }
        | UpdateError::MissingSignedVersion => SIGNATURE_REFUSED.into(),
        UpdateError::ReleaseNotFound => NOT_PUBLISHED.into(),
        UpdateError::Reqwest(_) | UpdateError::Network(_) => UNREACHABLE.into(),
        other => format!("The update did not go through: {other}. Nakama keeps running on this version."),
    }
}

/// A minisign signature file is four lines: the untrusted comment, the signature, the trusted
/// comment and the global signature. Only the trusted comment is covered by the signature.
const TRUSTED_COMMENT_LINE: usize = 2;
const TRUSTED_COMMENT_PREFIX: &str = "trusted comment: ";
/// The trusted comment holds tab-separated `key:value` fields; the signer writes the signed
/// file's name under `file:`.
const TRUSTED_FIELD_SEPARATOR: char = '\t';
const SIGNED_FILE_FIELD: &str = "file:";
/// The Windows bundles are named `<product>_<version>_<arch>-setup.exe` and
/// `<product>_<version>_<arch>_<language>.msi`, so the version is one whole `_`-separated token.
pub const FILE_NAME_TOKEN_SEPARATOR: char = '_';
const BASE64_ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_PADDING: char = '=';

/// The signed file name out of an update's signature (the base64 of a minisign signature file).
pub fn signed_file_name(signature: &str) -> Option<String> {
    let text = String::from_utf8(decode_base64(signature)?).ok()?;
    text.lines()
        .nth(TRUSTED_COMMENT_LINE)?
        .strip_prefix(TRUSTED_COMMENT_PREFIX)?
        .split(TRUSTED_FIELD_SEPARATOR)
        .find_map(|field| field.strip_prefix(SIGNED_FILE_FIELD))
        .map(String::from)
}

/// Whether a signed file name carries exactly this version as one whole token. The comparison is
/// literal, pre-release and build tags included: `0.1.1` never matches `0.1.10`, and a release
/// candidate `0.1.1-rc.1` matches only a file named for `0.1.1-rc.1`, never the final `0.1.1`.
pub fn names_version(file_name: &str, version: &str) -> bool {
    !version.is_empty() && file_name.split(FILE_NAME_TOKEN_SEPARATOR).any(|token| token == version)
}

/// Refuse a package whose signed file name does not carry the announced version. The release
/// manifest is not signed, so without this an older validly signed setup could be announced as a
/// newer version. Call it only on a signature the download already verified.
pub fn verify_signed_file_version(signature: &str, announced: &str) -> Result<(), String> {
    match signed_file_name(signature) {
        Some(file_name) if names_version(&file_name, announced) => Ok(()),
        _ => Err(VERSION_REFUSED.into()),
    }
}

/// Standard base64 (RFC 4648 alphabet, optional trailing padding). `None` on anything else.
fn decode_base64(text: &str) -> Option<Vec<u8>> {
    let data = text.trim_end_matches(BASE64_PADDING);
    let mut bytes = Vec::with_capacity(data.len() * 3 / 4);
    let (mut word, mut bits) = (0u32, 0u32);
    for symbol in data.bytes() {
        let value = BASE64_ALPHABET.iter().position(|&letter| letter == symbol)? as u32;
        word = (word << 6) | value;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            bytes.push((word >> bits) as u8);
            word &= (1 << bits) - 1;
        }
    }
    Some(bytes)
}

fn configured_pubkey<R: Runtime>(app: &AppHandle<R>) -> String {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|updater| updater.get("pubkey"))
        .and_then(|key| key.as_str())
        .unwrap_or_default()
        .to_string()
}

fn info_of(update: &Update) -> UpdateInfo {
    UpdateInfo {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        notes: update.body.clone().filter(|notes| !notes.trim().is_empty()),
        date: update.date.map(|date| date.to_string()),
    }
}

/// Ask the release endpoint for a newer version. `None` means this one is the newest.
#[tauri::command]
pub async fn update_check<R: Runtime>(
    app: AppHandle<R>,
    pending: tauri::State<'_, PendingUpdate>,
) -> Result<Option<UpdateInfo>, String> {
    if !updates_configured(&configured_pubkey(&app)) {
        return Err(NOT_CONFIGURED.into());
    }
    let before_exit = app.clone();
    let shutting_down = Arc::clone(&pending.shutting_down);
    let updater = app
        .updater_builder()
        .timeout(UPDATE_REQUEST_TIMEOUT)
        .on_before_exit(move || {
            // The installer starts next and the process exits without the run loop's Exit event,
            // so what the app owns is stopped here.
            shutting_down.store(true, Ordering::SeqCst);
            before_exit.cleanup_before_exit();
            app_exit::stop_owned(&before_exit);
        })
        .build()
        .map_err(|error| plain_error(&error))?;
    let found = updater.check().await.map_err(|error| plain_error(&error))?;
    let info = found.as_ref().map(info_of);
    *pending.update.lock().map_err(|e| e.to_string())? = found;
    Ok(info)
}

/// Download the update the last check found, verify its signature, and install it. On Windows the
/// installer takes over and relaunches Nakama; elsewhere the app restarts itself.
#[tauri::command]
pub async fn update_install<R: Runtime>(
    app: AppHandle<R>,
    pending: tauri::State<'_, PendingUpdate>,
) -> Result<(), String> {
    let update = pending.update.lock().map_err(|e| e.to_string())?.take().ok_or(NOTHING_PENDING)?;
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|error| plain_error(&error))?;
    // The download verified the signature, trusted comment included; nothing has shut down yet.
    verify_signed_file_version(&update.signature, &update.version)?;
    pending.shutting_down.store(false, Ordering::SeqCst);
    if let Err(error) = update.install(bytes) {
        match after_failed_install(&error, pending.shutting_down.load(Ordering::SeqCst)) {
            InstallFailure::Report(line) => return Err(line),
            InstallFailure::Relaunch(line) => {
                eprintln!("[nakama] update: the installer did not start ({error}). {line} Relaunching this version.");
            }
        }
    }
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_build_without_a_key_is_not_configured() {
        assert!(!updates_configured(""));
        assert!(!updates_configured("   "));
        assert!(updates_configured("dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk="));
    }

    #[test]
    fn a_bad_signature_is_refused_in_plain_words() {
        assert_eq!(plain_error(&UpdateError::SignatureUtf8("not base64".into())), SIGNATURE_REFUSED);
        assert_eq!(plain_error(&UpdateError::MissingSignedVersion), SIGNATURE_REFUSED);
        let mismatch = UpdateError::SignedVersionMismatch { signed: "0.1.0".into(), announced: "0.1.1".into() };
        assert_eq!(plain_error(&mismatch), SIGNATURE_REFUSED);
    }

    #[test]
    fn a_failed_fetch_says_the_server_could_not_be_reached() {
        assert_eq!(plain_error(&UpdateError::Network("timed out".into())), UNREACHABLE);
    }

    #[test]
    fn a_missing_manifest_says_nothing_is_published_yet() {
        assert_eq!(plain_error(&UpdateError::ReleaseNotFound), NOT_PUBLISHED);
    }

    #[test]
    fn an_installer_that_fails_after_the_shutdown_relaunches_this_version() {
        let blocked = || UpdateError::Io(std::io::Error::other("the installer could not be started"));
        match after_failed_install(&blocked(), true) {
            InstallFailure::Relaunch(line) => assert!(line.contains("keeps running on this version")),
            other => panic!("expected a relaunch, got {other:?}"),
        }
        // Before the hook ran (writing the setup failed), the window is still there to say it.
        assert!(matches!(after_failed_install(&blocked(), false), InstallFailure::Report(_)));
    }

    #[test]
    fn a_stalled_download_ends_within_minutes_not_never() {
        assert!(UPDATE_REQUEST_TIMEOUT >= Duration::from_secs(10 * 60));
        assert!(UPDATE_REQUEST_TIMEOUT <= Duration::from_secs(60 * 60));
    }

    fn encode_base64(bytes: &[u8]) -> String {
        let mut out = String::new();
        for chunk in bytes.chunks(3) {
            let word = chunk.iter().enumerate().fold(0u32, |word, (i, byte)| word | u32::from(*byte) << (16 - 8 * i));
            for i in 0..4 {
                out.push(if i <= chunk.len() { BASE64_ALPHABET[(word >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
            }
        }
        out
    }

    /// An update's `signature` as the release manifest carries it: the base64 of the `.sig` file.
    fn signature_with(untrusted: &str, trusted: &str) -> String {
        encode_base64(
            format!(
                "untrusted comment: {untrusted}\nRUQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\ntrusted comment: {trusted}\nAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n"
            )
            .as_bytes(),
        )
    }

    fn signed(file: &str) -> String {
        signature_with("signature from tauri secret key", &format!("timestamp:1797009342\tfile:{file}"))
    }

    #[test]
    fn the_signed_file_name_is_read_from_the_trusted_comment() {
        assert_eq!(signed_file_name(&signed("Nakama_0.1.1_x64-setup.exe")).as_deref(), Some("Nakama_0.1.1_x64-setup.exe"));
        let crlf = encode_base64(b"untrusted comment: c\r\nRUQA\r\ntrusted comment: timestamp:1\tfile:Nakama_0.1.1_x64-setup.exe\r\nAAAA\r\n");
        assert_eq!(signed_file_name(&crlf).as_deref(), Some("Nakama_0.1.1_x64-setup.exe"));
    }

    #[test]
    fn the_announced_version_in_the_signed_file_name_is_accepted() {
        assert_eq!(verify_signed_file_version(&signed("Nakama_0.1.1_x64-setup.exe"), "0.1.1"), Ok(()));
        assert_eq!(verify_signed_file_version(&signed("Nakama_0.1.1_x64_en-US.msi"), "0.1.1"), Ok(()));
    }

    #[test]
    fn an_older_signed_setup_announced_as_newer_is_refused() {
        let refused = verify_signed_file_version(&signed("Nakama_0.1.0_x64-setup.exe"), "0.1.1");
        assert_eq!(refused, Err(VERSION_REFUSED.to_string()));
        // The refusal is a plain sentence for the notice: nothing ran, so this version keeps running.
        assert!(VERSION_REFUSED.contains("Nothing was installed"));
    }

    #[test]
    fn a_version_never_matches_a_longer_or_shorter_one() {
        assert!(verify_signed_file_version(&signed("Nakama_0.1.10_x64-setup.exe"), "0.1.1").is_err());
        assert!(verify_signed_file_version(&signed("Nakama_0.1.1_x64-setup.exe"), "0.1.10").is_err());
        assert!(verify_signed_file_version(&signed("Nakama_10.1.1_x64-setup.exe"), "0.1.1").is_err());
        assert!(verify_signed_file_version(&signed("Nakama_0.1.1.exe"), "0.1.1").is_err());
        assert!(!names_version("Nakama_0.1.1_x64-setup.exe", ""));
    }

    #[test]
    fn a_signature_without_a_signed_file_name_is_refused() {
        let no_file = signature_with("signature from tauri secret key", "timestamp:1797009342");
        assert_eq!(verify_signed_file_version(&no_file, "0.1.1"), Err(VERSION_REFUSED.to_string()));
        // The untrusted comment is not covered by the signature, so a name there does not count.
        let untrusted_only = signature_with("file:Nakama_0.1.1_x64-setup.exe", "timestamp:1797009342");
        assert_eq!(verify_signed_file_version(&untrusted_only, "0.1.1"), Err(VERSION_REFUSED.to_string()));
        assert_eq!(verify_signed_file_version("not base64!", "0.1.1"), Err(VERSION_REFUSED.to_string()));
        assert_eq!(verify_signed_file_version("", "0.1.1"), Err(VERSION_REFUSED.to_string()));
    }

    #[test]
    fn a_pre_release_matches_only_its_own_exact_version() {
        let candidate = signed("Nakama_0.1.1-rc.1_x64-setup.exe");
        assert_eq!(verify_signed_file_version(&candidate, "0.1.1-rc.1"), Ok(()));
        // A candidate's setup never passes for the final release, nor the final's for a candidate.
        assert!(verify_signed_file_version(&candidate, "0.1.1").is_err());
        assert!(verify_signed_file_version(&signed("Nakama_0.1.1_x64-setup.exe"), "0.1.1-rc.1").is_err());
        assert!(verify_signed_file_version(&candidate, "0.1.1-rc.2").is_err());
    }

    #[test]
    fn standard_base64_decodes_with_and_without_padding() {
        assert_eq!(decode_base64("TWFu").as_deref(), Some(&b"Man"[..]));
        assert_eq!(decode_base64("TWE=").as_deref(), Some(&b"Ma"[..]));
        assert_eq!(decode_base64("TQ==").as_deref(), Some(&b"M"[..]));
        assert_eq!(decode_base64("TQ=a"), None);
        assert_eq!(decode_base64("TW-u"), None);
        let bytes = b"any bytes at all\t\n\xff";
        assert_eq!(decode_base64(&encode_base64(bytes)).as_deref(), Some(&bytes[..]));
    }

    #[test]
    fn any_other_failure_says_the_app_keeps_running() {
        let line = plain_error(&UpdateError::UnsupportedOs);
        assert!(line.starts_with("The update did not go through"));
        assert!(line.contains("keeps running on this version"));
    }
}

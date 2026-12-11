//! The talk box: a small focusable window, `nakama-talk`, above the desktop
//! companion, where the user types a sentence to the Brain and flips a few quick switches.
//!
//! The security design (option a): the window NEVER holds the panel token. The shell makes every write itself,
//! one fixed command per action, with the token it already carries for its own calls (`daemon_http`). No command takes
//! a method, a path, a header or a JSON body from the page; the shell picks the persona; every command checks the
//! calling window's label itself as well as the capability file. The window opens only from the presenter's own
//! command (`presenter_talk`, presenter.rs), never from the daemon, the chat or a reply.
//!
//! Placement: the presenter page names the companion's crown in its CSS pixels; the box sits above it on the
//! presenter's monitor in physical pixels, clamped to the work area, and flips below or to the side when there is no
//! room above. Focus: the box takes the keyboard while open and gives it back, on close, to the window that was in
//! front when it opened.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use crate::cursor_watch::CursorArea;
use crate::desktop_feed::Rect;
use crate::presenter::PresenterState;
use crate::{daemon_endpoint, daemon_http, win32, window};

pub const TALK_LABEL: &str = "nakama-talk";
const TALK_ROUTE: &str = "presenter/talk";
const TALK_TITLE: &str = "Talk to your companion";
/// Told to the page each time the box opens, so it reads its switches afresh and takes the keyboard.
pub const OPENED_EVENT: &str = "talk-opened";
/// The longest sentence the box sends: the security layer's own cap (`security/layer/contract.ts`).
pub const SEND_MAX_CHARS: usize = 4000;
/// The Brain answers when its turn is over, so the send waits far longer than the shell's other calls (1.5 s).
pub const SEND_TIMEOUT: Duration = Duration::from_secs(120);
/// Turning a persona on waits for the others to stop and for its CLI to start, far longer than a settings write.
pub const PERSONA_SWITCH_TIMEOUT: Duration = Duration::from_secs(60);
const CONVERSE_PATH: &str = "/api/avatar/converse";
/// contracts/src/voice.ts `MIC_WANTED_ROUTE`: the same bit as the tray's "Mic on".
const MIC_PATH: &str = "/api/voice/mic";
const SETTINGS_PATH: &str = "/api/settings";
const PERSONAS_PATH: &str = "/api/personas";
/// contracts/src/onboarding.ts `OPEN_BRAIN_SETTINGS_EVENT`: the main page routes itself to Settings › Brain.
const OPEN_BRAIN_EVENT: &str = "open-brain-settings";
/// The bubble, in CSS pixels: the window is sized to it and nothing more.
const BOX_SIZE: (f64, f64) = (380.0, 330.0);
/// The gap between the crown and the bubble's edge, in CSS pixels.
const ANCHOR_GAP: f64 = 12.0;
const LONGEST_PERSONA_ID: usize = 80;

// ── The gate ────────────────────────────────────────────────────────────────────────────────────────────────────

/// Every talk command checks its caller here, as well as through `capabilities/talk-box.json`.
pub fn require_talk(label: &str) -> Result<(), String> {
    if label == TALK_LABEL { Ok(()) } else { Err("Only the talk box may ask this".into()) }
}

/// A persona id the shell will put in a request line: a strict slug, so nothing can end the line or climb a path.
pub fn is_persona_slug(id: &str) -> bool {
    let mut bytes = id.bytes();
    matches!(bytes.next(), Some(b) if b.is_ascii_alphanumeric())
        && id.len() <= LONGEST_PERSONA_ID
        && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

// ── What the page may name: closed lists ────────────────────────────────────────────────────────────────────────

/// The quick switches. A name outside this list is refused before any request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Toggle {
    /// The companion persona on or off: the same On the app's Personas switch writes.
    Persona,
    Mic,
    Wake,
    Voice,
    QuietHours,
}

impl Toggle {
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "persona" => Some(Self::Persona),
            "mic" => Some(Self::Mic),
            "wake" => Some(Self::Wake),
            "voice" => Some(Self::Voice),
            "quiet-hours" => Some(Self::QuietHours),
            _ => None,
        }
    }
}

/// Where the box's buttons can send the user: the app, or the app's Brain settings (the no-brain line's fix).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenTarget {
    Nakama,
    BrainSettings,
}

impl OpenTarget {
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "nakama" => Some(Self::Nakama),
            "brain-settings" => Some(Self::BrainSettings),
            _ => None,
        }
    }
}

// ── The bodies the shell writes ─────────────────────────────────────────────────────────────────────────────────

/// The send's whole body: the sentence and the typed label, built by serde (no text reaches the head).
pub fn converse_body(text: &str) -> String {
    json!({ "text": text, "typed": true }).to_string()
}

/// The persona's On: `enabled` alone. The daemon's update route turns the others off first when it is true (one
/// persona on at a time) and stops this one when it is false; every other stored field is left as it is.
pub fn persona_power_body(on: bool) -> String {
    json!({ "enabled": on }).to_string()
}

pub fn mic_body(on: bool) -> String {
    json!({ "on": on }).to_string()
}

/// Quiet hours: the daemon merges `quietHours` key by key (settings/companionPrefs.ts), so `enabled` alone is safe.
pub fn quiet_hours_patch(on: bool) -> String {
    json!({ "companion": { "quietHours": { "enabled": on } } }).to_string()
}

/// Wake by name: `conversation.wake` REPLACES the stored object whole (settings/store.ts), so the patch carries the
/// stored object with only `on` changed, keeping `words`, `general` and `heardAs`. An unreadable settings answer is
/// refused rather than written blind.
pub fn wake_patch(settings_body: &str, on: bool) -> Result<String, String> {
    let snapshot: Value = serde_json::from_str(settings_body).map_err(|_| "the settings could not be read")?;
    let settings = snapshot.get("settings").filter(|s| s.is_object()).ok_or("the settings could not be read")?;
    let mut wake = match settings.get("conversation").and_then(|c| c.get("wake")) {
        None | Some(Value::Null) => json!({}),
        Some(wake @ Value::Object(_)) => wake.clone(),
        Some(_) => return Err("the stored wake settings are not an object".into()),
    };
    wake["on"] = Value::Bool(on);
    Ok(json!({ "conversation": { "wake": wake } }).to_string())
}

/// The companion persona, picked by the shell from the open persona list: the one with the avatar on, else the first
/// (the page's `companionPersona`). An id that is not a strict slug is never used.
pub fn pick_persona(personas_body: &str) -> Option<String> {
    let list: Value = serde_json::from_str(personas_body).ok()?;
    let personas = list.as_array()?;
    let chosen = personas
        .iter()
        .find(|p| p.pointer("/avatar/enabled") == Some(&Value::Bool(true)))
        .or_else(|| personas.first())?;
    let id = chosen.get("id")?.as_str()?;
    is_persona_slug(id).then(|| id.to_string())
}

/// Its voice: `avatar` is REPLACED whole by the persona update, so the patch is the persona's whole stored `avatar`
/// with only `voice.enabled` flipped.
pub fn voice_patch(personas_body: &str, id: &str, on: bool) -> Result<String, String> {
    let list: Value = serde_json::from_str(personas_body).map_err(|_| "the personas could not be read")?;
    let persona = list
        .as_array()
        .and_then(|all| all.iter().find(|p| p.get("id").and_then(Value::as_str) == Some(id)))
        .ok_or("the companion persona is gone")?;
    let mut avatar = match persona.get("avatar") {
        Some(a @ Value::Object(_)) => a.clone(),
        _ => return Err("the companion has no avatar settings".into()),
    };
    match avatar.get_mut("voice") {
        Some(Value::Object(voice)) => {
            voice.insert("enabled".into(), Value::Bool(on));
        }
        _ => return Err("the companion has no voice settings".into()),
    }
    Ok(json!({ "avatar": avatar }).to_string())
}

// ── What the page is told ───────────────────────────────────────────────────────────────────────────────────────

/// A send's end, in the box's words. Only the reply's own text comes through, never the daemon's raw answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum SendOutcome {
    Reply { text: String },
    /// The persona chose silence.
    Silent,
    /// 409 `self_speech`: the companion is speaking. The box keeps the text.
    Busy,
    /// 202: held for the user's review.
    Held,
    /// 403: the safety layer set it aside.
    Dropped,
    /// 503: no Brain to answer.
    NoBrain,
    /// 502 `persona_off`: no persona is on. The companion said so and how to turn it on.
    PersonaOff,
    /// 502 `loading`: the persona was just switched on and its seats are still checking in. Nothing was said.
    Waking,
    /// An attached daemon: this launch holds no token, so it cannot send.
    NoToken,
    /// A sentence is already on its way.
    InFlight,
    TooLong,
    Empty,
    Failed,
}

pub fn send_outcome(status: u16, body: &str) -> SendOutcome {
    match status {
        200 => {
            let answer: Value = serde_json::from_str(body).unwrap_or(Value::Null);
            match answer.get("reply").and_then(Value::as_str).map(str::trim) {
                Some(text) if !text.is_empty() => SendOutcome::Reply { text: text.to_string() },
                _ => SendOutcome::Silent,
            }
        }
        202 => SendOutcome::Held,
        403 => SendOutcome::Dropped,
        409 => SendOutcome::Busy,
        503 => SendOutcome::NoBrain,
        502 => match refusal_reason(body) {
            Some(PERSONA_OFF_REASON) => SendOutcome::PersonaOff,
            Some(LOADING_REASON) => SendOutcome::Waking,
            _ => SendOutcome::Failed,
        },
        _ => SendOutcome::Failed,
    }
}

/// The converse route's closed refusal words (`avatar/conversation.ts` PERSONA_OFF_REASON, STILL_LOADING_REASON).
const PERSONA_OFF_REASON: &str = "persona_off";
const LOADING_REASON: &str = "loading";

/// A refused turn's `reason`, only when it is one of the closed words: no other text of the answer is read.
fn refusal_reason(body: &str) -> Option<&'static str> {
    let answer: Value = serde_json::from_str(body).ok()?;
    match answer.get("reason").and_then(Value::as_str)? {
        PERSONA_OFF_REASON => Some(PERSONA_OFF_REASON),
        LOADING_REASON => Some(LOADING_REASON),
        _ => None,
    }
}

/// A switch's end: its new state, or why it did not change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum ToggleOutcome {
    Done { on: bool },
    NoToken,
    /// The mic was asked on with no voice engine installed (the daemon's 409).
    VoiceNotInstalled,
    Failed,
}

// ── The send ────────────────────────────────────────────────────────────────────────────────────────────────────

/// One sentence in flight at a time, for the whole app.
#[derive(Default, Clone)]
pub struct SendGate(Arc<AtomicBool>);

struct Flight(Arc<AtomicBool>);

impl SendGate {
    fn take(&self) -> Option<Flight> {
        self.0.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire).ok().map(|_| Flight(self.0.clone()))
    }
}

impl Drop for Flight {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

/// The send, with its transport handed in: checks, then exactly one call, never a retry.
pub fn send_with(gate: &SendGate, text: &str, holds_token: bool, call: impl FnOnce(&str) -> Result<(u16, String), String>) -> SendOutcome {
    let text = text.trim();
    if text.is_empty() {
        return SendOutcome::Empty;
    }
    if text.chars().count() > SEND_MAX_CHARS {
        return SendOutcome::TooLong;
    }
    if !holds_token {
        return SendOutcome::NoToken;
    }
    let Some(_flight) = gate.take() else { return SendOutcome::InFlight };
    match call(&converse_body(text)) {
        Ok((status, body)) => send_outcome(status, &body),
        Err(_) => SendOutcome::Failed,
    }
}

fn daemon() -> Result<String, String> {
    daemon_endpoint::url()
}

fn send_now(gate: &SendGate, text: &str) -> SendOutcome {
    let Ok(url) = daemon() else { return SendOutcome::Failed };
    send_with(gate, text, daemon_http::holds_panel_token(), |body| {
        daemon_http::request_long(&url, "POST", CONVERSE_PATH, Some(body), SEND_TIMEOUT)
    })
}

/// The one typed send. The talk box and the presenter's quick menu both use it: one body, one gate, one token.
pub(crate) fn send_sentence(gate: &SendGate, text: &str) -> SendOutcome {
    send_now(gate, text)
}

// ── The switches ────────────────────────────────────────────────────────────────────────────────────────────────

fn get_ok(url: &str, path: &str) -> Result<String, String> {
    match daemon_http::request(url, "GET", path, None)? {
        (200, body) => Ok(body),
        (status, _) => Err(format!("GET {path} answered {status}")),
    }
}

fn written(result: Result<(u16, String), String>, on: bool) -> ToggleOutcome {
    match result {
        Ok((200, _)) => ToggleOutcome::Done { on },
        _ => ToggleOutcome::Failed,
    }
}

fn toggle_now(toggle: Toggle, on: bool) -> ToggleOutcome {
    if !daemon_http::holds_panel_token() {
        return ToggleOutcome::NoToken;
    }
    let Ok(url) = daemon() else { return ToggleOutcome::Failed };
    match toggle {
        Toggle::Persona => match get_ok(&url, PERSONAS_PATH).and_then(|body| pick_persona(&body).ok_or_else(|| "no companion persona".to_string())) {
            Ok(id) => written(
                daemon_http::request_long(&url, "PUT", &format!("{PERSONAS_PATH}/{id}"), Some(&persona_power_body(on)), PERSONA_SWITCH_TIMEOUT),
                on,
            ),
            Err(_) => ToggleOutcome::Failed,
        },
        Toggle::Mic => match daemon_http::request(&url, "PUT", MIC_PATH, Some(&mic_body(on))) {
            Ok((409, _)) => ToggleOutcome::VoiceNotInstalled,
            other => written(other, on),
        },
        Toggle::QuietHours => written(daemon_http::request(&url, "PUT", SETTINGS_PATH, Some(&quiet_hours_patch(on))), on),
        Toggle::Wake => match get_ok(&url, SETTINGS_PATH).and_then(|body| wake_patch(&body, on)) {
            Ok(patch) => written(daemon_http::request(&url, "PUT", SETTINGS_PATH, Some(&patch)), on),
            Err(_) => ToggleOutcome::Failed,
        },
        Toggle::Voice => {
            let patch = get_ok(&url, PERSONAS_PATH).and_then(|body| {
                let id = pick_persona(&body).ok_or("no companion persona")?;
                Ok((voice_patch(&body, &id, on)?, id))
            });
            match patch {
                Ok((patch, id)) => written(daemon_http::request(&url, "PUT", &format!("{PERSONAS_PATH}/{id}"), Some(&patch)), on),
                Err(_) => ToggleOutcome::Failed,
            }
        }
    }
}

// ── Placement ───────────────────────────────────────────────────────────────────────────────────────────────────

/// The presenter page's CSS point → a physical screen point (the inverse of `cursor_watch::to_page`).
pub fn anchor_to_physical(anchor: (f64, f64), area: &CursorArea) -> (i32, i32) {
    (area.work.left + (anchor.0 * area.scale).round() as i32, area.work.top + (anchor.1 * area.scale).round() as i32)
}

/// The box's top-left, physical pixels: above the crown and centred on it; below when there is no room above; to the
/// side (right, else left) when neither fits; then clamped to the work area.
pub fn place_box(anchor: (i32, i32), size: (i32, i32), work: Rect, gap: i32) -> (i32, i32) {
    let ((ax, ay), (w, h)) = (anchor, size);
    let fits = |y: i32| y >= work.top && y + h <= work.bottom;
    let centred = ax - w / 2;
    let (x, y) = if fits(ay - gap - h) {
        (centred, ay - gap - h)
    } else if fits(ay + gap) {
        (centred, ay + gap)
    } else if ax + gap + w <= work.right {
        (ax + gap, ay - h / 2)
    } else {
        (ax - gap - w, ay - h / 2)
    };
    (x.clamp(work.left, (work.right - w).max(work.left)), y.clamp(work.top, (work.bottom - h).max(work.top)))
}

fn physical(value: f64, scale: f64) -> i32 {
    (value * scale).round() as i32
}

// ── The window ──────────────────────────────────────────────────────────────────────────────────────────────────

/// The window that had the keyboard when the box opened: given it back on close.
#[derive(Default)]
pub struct TalkState(Mutex<Option<isize>>);

fn presenter_area<R: Runtime>(app: &AppHandle<R>) -> Option<CursorArea> {
    app.state::<PresenterState>().cursor_area()
}

fn place<R: Runtime>(window: &WebviewWindow<R>, anchor: (f64, f64), area: &CursorArea) {
    let size = (physical(BOX_SIZE.0, area.scale), physical(BOX_SIZE.1, area.scale));
    let (x, y) = place_box(anchor_to_physical(anchor, area), size, area.work, physical(ANCHOR_GAP, area.scale));
    let _ = window.set_position(PhysicalPosition::new(x, y));
    let _ = window.set_size(PhysicalSize::new(size.0 as u32, size.1 as u32));
}

fn build<R: Runtime>(app: &AppHandle<R>) -> Result<WebviewWindow<R>, String> {
    let talk = WebviewWindowBuilder::new(app, TALK_LABEL, WebviewUrl::App(TALK_ROUTE.into()))
        .title(TALK_TITLE)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focusable(true)
        .visible(false)
        .build()
        .map_err(|e| format!("The talk box could not open: {e}"))?;
    // Alt+F4 and the like hide it like Escape does; the presenter's controller destroys it. A click anywhere outside
    // the box (another app, the desktop) takes the keyboard from it, and that hides it too.
    let handle = app.clone();
    talk.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            close(&handle);
        }
        WindowEvent::Focused(false) => blur(&handle),
        _ => {}
    });
    Ok(talk)
}

/// Shown above the crown with the keyboard; created on the first open, reused after. Only `toggle` calls this.
fn open<R: Runtime>(app: &AppHandle<R>, anchor: (f64, f64)) -> Result<(), String> {
    let area = presenter_area(app).ok_or("The companion is resting")?;
    let talk = match app.get_webview_window(TALK_LABEL) {
        Some(existing) => existing,
        None => build(app)?,
    };
    if let Ok(mut before) = app.state::<TalkState>().0.lock() {
        *before = win32::foreground();
    }
    place(&talk, anchor, &area);
    talk.show().map_err(|e| e.to_string())?;
    let _ = talk.set_focus();
    let _ = app.emit_to(TALK_LABEL, OPENED_EVENT, ());
    Ok(())
}

/// Hidden, and the keyboard goes back to the window that had it at open. The window is taken before the hide, so the
/// blur the hide causes finds nothing to drop.
pub fn close<R: Runtime>(app: &AppHandle<R>) {
    let before = app.state::<TalkState>().0.lock().ok().and_then(|mut b| b.take());
    if let Some(talk) = app.get_webview_window(TALK_LABEL) {
        let _ = talk.hide();
    }
    if let Some(hwnd) = before {
        focus::give_back(hwnd);
    }
}

/// The box lost the keyboard to a click outside it: hidden, and the keyboard stays where the click put it (the window
/// saved at open is dropped, never given focus back over the user's click). A focus move inside the box (its own page
/// taking the keyboard) leaves the box in front, and is not a click outside.
fn blur<R: Runtime>(app: &AppHandle<R>) {
    let Some(talk) = app.get_webview_window(TALK_LABEL) else { return };
    if !is_open(app) || still_in_front(&talk) {
        return;
    }
    if let Ok(mut before) = app.state::<TalkState>().0.lock() {
        *before = None;
    }
    let _ = talk.hide();
}

/// Whether the box is still the foreground window.
fn still_in_front<R: Runtime>(talk: &WebviewWindow<R>) -> bool {
    #[cfg(windows)]
    if let (Ok(own), Some(front)) = (talk.hwnd(), win32::foreground()) {
        return own.0 as isize == front;
    }
    let _ = talk;
    false
}

fn is_open<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.get_webview_window(TALK_LABEL).and_then(|w| w.is_visible().ok()).unwrap_or(false)
}

/// The presenter's click: opens the box at the crown, or closes it. Returns whether it is open now.
pub fn toggle<R: Runtime>(app: &AppHandle<R>, anchor: (f64, f64)) -> Result<bool, String> {
    if is_open(app) {
        close(app);
        Ok(false)
    } else {
        open(app, anchor).map(|()| true)
    }
}

/// The crown moved while the box is open: the box follows. A closed box stays closed.
pub fn follow<R: Runtime>(app: &AppHandle<R>, anchor: (f64, f64)) {
    if !is_open(app) {
        return;
    }
    if let (Some(talk), Some(area)) = (app.get_webview_window(TALK_LABEL), presenter_area(app)) {
        place(&talk, anchor, &area);
    }
}

/// The presenter is gone: so is the box.
pub fn destroy<R: Runtime>(app: &AppHandle<R>) {
    if let Some(talk) = app.get_webview_window(TALK_LABEL) {
        let _ = talk.destroy();
    }
    if let Ok(mut before) = app.state::<TalkState>().0.lock() {
        *before = None;
    }
}

#[cfg(windows)]
mod focus {
    #[link(name = "user32")]
    extern "system" {
        fn IsWindow(hwnd: isize) -> i32;
        fn SetForegroundWindow(hwnd: isize) -> i32;
    }

    pub fn give_back(hwnd: isize) {
        // SAFETY: both take a window handle by value; a stale handle is refused by IsWindow first.
        unsafe {
            if IsWindow(hwnd) != 0 {
                SetForegroundWindow(hwnd);
            }
        }
    }
}

#[cfg(not(windows))]
mod focus {
    pub fn give_back(_hwnd: isize) {}
}

// ── The commands (the talk page's only writes) ──────────────────────────────────────────────────────────────────

/// One sentence to the Brain. Blocking work runs off the async runtime's workers.
#[tauri::command]
pub async fn talk_send<R: Runtime>(window: WebviewWindow<R>, gate: tauri::State<'_, SendGate>, text: String) -> Result<SendOutcome, String> {
    require_talk(window.label())?;
    let gate = gate.inner().clone();
    tauri::async_runtime::spawn_blocking(move || send_now(&gate, &text)).await.map_err(|e| e.to_string())
}

/// One quick switch, by its closed name.
#[tauri::command]
pub async fn talk_toggle<R: Runtime>(window: WebviewWindow<R>, name: String, on: bool) -> Result<ToggleOutcome, String> {
    require_talk(window.label())?;
    let toggle = Toggle::parse(&name).ok_or("Unknown switch")?;
    tauri::async_runtime::spawn_blocking(move || toggle_now(toggle, on)).await.map_err(|e| e.to_string())
}

/// Open Nakama, or its Brain settings; the box closes.
#[tauri::command]
pub async fn talk_open<R: Runtime>(app: AppHandle<R>, window: WebviewWindow<R>, target: String) -> Result<(), String> {
    require_talk(window.label())?;
    let target = OpenTarget::parse(&target).ok_or("Unknown place")?;
    close(&app);
    window::focus_main(&app);
    if target == OpenTarget::BrainSettings {
        app.emit_to(window::MAIN_LABEL, OPEN_BRAIN_EVENT, ()).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Escape: hide the box and give the keyboard back.
#[tauri::command]
pub async fn talk_close<R: Runtime>(app: AppHandle<R>, window: WebviewWindow<R>) -> Result<(), String> {
    require_talk(window.label())?;
    close(&app);
    Ok(())
}

/// Whether this launch can send at all (false on an attached daemon). A yes or no, never the token.
#[tauri::command]
pub async fn talk_can_send<R: Runtime>(window: WebviewWindow<R>) -> Result<bool, String> {
    require_talk(window.label())?;
    Ok(daemon_http::holds_panel_token())
}

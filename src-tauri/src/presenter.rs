//! The desktop presenter window: transparent, borderless, always on top, out of the taskbar,
//! covering one monitor's work area, click-through except where the companion is drawn. It
//! exists only while the daemon's `desktop-presenter` module runs (the desktop profile).
//!
//! One background thread does all of it on slow ticks: the plan from the daemon every
//! GATE_TICKS feed ticks, and while the window is open the window feed every FEED_TICK, sent to
//! the page only when it changed; when the foreground app goes fullscreen (and Settings → Sleep
//! when fullscreen is on) the window hides and the page is told to rest. A second, lighter thread
//! watches the cursor for the click-through while the window is open and awake (cursor_watch.rs).

use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::cursor_watch::{CursorArea, CursorWatch, CURSOR_EVENT, CURSOR_TICK};
use crate::desktop_feed::{self, FeedSnapshot, Rect};
use crate::displays::display_id;
use crate::presenter_plan::{self, Desired};
use crate::foreground_kind::{self, ForegroundKind};
use crate::{daemon_endpoint, daemon_http, talk_box, win32};

pub const PRESENTER_LABEL: &str = "presenter";
const PRESENTER_ROUTE: &str = "presenter/desktop";
const PRESENTER_TITLE: &str = "Nakama companion";
/// The feed tick: one EnumWindows pass (well under a millisecond) per second.
pub const FEED_TICK: Duration = Duration::from_millis(1000);
/// The plan (two loopback GETs) every third feed tick.
const GATE_TICKS: u32 = 3;
/// The OS idle count goes to the daemon every this many feed ticks (about once a minute).
pub const ACTIVITY_TICKS: u32 = 60;
const ACTIVITY_PATH: &str = "/api/wellbeing/activity";
pub const FEED_EVENT: &str = "desktop-feed";
pub const REST_EVENT: &str = "presenter-rest";

/// The last feed and rest state, for the page to read on load (events sent before it listened
/// are not replayed).
#[derive(Default)]
pub struct PresenterState(Mutex<Shared>);

#[derive(Default)]
struct Shared {
    snapshot: Option<FeedSnapshot>,
    resting: bool,
    /// Where the cursor watch looks: set while the window is open and awake, None otherwise.
    cursor_area: Option<CursorArea>,
    /// The page's last click-through answer (None: none yet; the window opens click-through). Put back after a wake.
    click_through: Option<bool>,
}

impl PresenterState {
    /// Where the window is, while it is open and awake: the talk box is placed from it.
    pub fn cursor_area(&self) -> Option<CursorArea> {
        self.0.lock().ok().and_then(|s| s.cursor_area)
    }
}

struct Placement {
    monitor: Rect,
    work: Rect,
    scale: f64,
}

fn fetch_plan() -> Desired {
    let get = |path: &str| {
        daemon_endpoint::url()
            .and_then(|url| daemon_http::request(&url, "GET", path, None))
            .ok()
            .filter(|(status, _)| *status == 200)
            .map(|(_, body)| body)
            .unwrap_or_default()
    };
    presenter_plan::desired(&get("/api/profile"), &get("/api/settings"))
}

fn placement<R: Runtime>(app: &AppHandle<R>, saved: Option<&str>) -> Option<Placement> {
    let monitors = app.available_monitors().ok()?;
    let primary = app.primary_monitor().ok().flatten();
    let ids: Vec<(String, bool)> = monitors
        .iter()
        .map(|m| {
            let id = display_id(m.name().map(String::as_str), m.position().x, m.position().y);
            let is_primary = primary.as_ref().is_some_and(|p| p.name() == m.name() && p.position() == m.position());
            (id, is_primary)
        })
        .collect();
    let m = &monitors[presenter_plan::pick_monitor(saved, &ids)?];
    let (pos, size, wa, scale) = (m.position(), m.size(), m.work_area(), m.scale_factor());
    Some(Placement {
        monitor: Rect { left: pos.x, top: pos.y, right: pos.x + size.width as i32, bottom: pos.y + size.height as i32 },
        work: Rect {
            left: wa.position.x,
            top: wa.position.y,
            right: wa.position.x + wa.size.width as i32,
            bottom: wa.position.y + wa.size.height as i32,
        },
        scale,
    })
}

fn place<R: Runtime>(window: &WebviewWindow<R>, work: Rect) {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        if win32::place_overlay(hwnd.0 as isize, work.left, work.top, work.width(), work.height()) {
            return;
        }
    }
    let _ = window.set_position(PhysicalPosition::new(work.left, work.top));
    let _ = window.set_size(PhysicalSize::new(work.width() as u32, work.height() as u32));
}

fn open<R: Runtime>(app: &AppHandle<R>, work: Rect) -> Option<WebviewWindow<R>> {
    let window = WebviewWindowBuilder::new(app, PRESENTER_LABEL, WebviewUrl::App(PRESENTER_ROUTE.into()))
        .title(PRESENTER_TITLE)
        .transparent(true)
        .background_color(Color(0, 0, 0, 0))
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focusable(false)
        .visible(false)
        .build()
        .map_err(|e| eprintln!("[nakama] presenter window failed: {e}"))
        .ok()?;
    place(&window, work);
    // Click-through until the page finds the companion under the cursor.
    let _ = window.set_ignore_cursor_events(true);
    let _ = window.show();
    Some(window)
}

/// Starts the presenter's thread. It never blocks the app; a daemon that is down means closed.
pub fn start<R: Runtime>(app: AppHandle<R>) {
    start_cursor_watch(app.clone());
    thread::spawn(move || {
        let mut tick: u32 = 0;
        let mut plan = Desired { open: false, held: false, monitor: None, sleep_when_fullscreen: true };
        let mut placed: Option<Rect> = None;
        let mut last: Option<FeedSnapshot> = None;
        loop {
            if tick % GATE_TICKS == 0 {
                plan = fetch_plan();
            }
            tick = tick.wrapping_add(1);
            let window = app.get_webview_window(PRESENTER_LABEL);
            let target = if plan.open { placement(&app, plan.monitor.as_deref()) } else { None };
            match (window, target) {
                (Some(w), None) => {
                    // destroy, not close: no close-to-tray for this window. The talk box goes with it.
                    talk_box::destroy(&app);
                    let _ = w.destroy();
                    placed = None;
                    last = None;
                    if let Ok(mut s) = app.state::<PresenterState>().0.lock() {
                        s.cursor_area = None;
                        s.click_through = None;
                    };
                }
                (None, Some(p)) => {
                    if open(&app, p.work).is_some() {
                        placed = Some(p.work);
                    }
                }
                (Some(w), Some(p)) => {
                    if placed != Some(p.work) {
                        place(&w, p.work);
                        placed = Some(p.work);
                    }
                    let snapshot = desktop_feed::shape(&win32::windows(), p.monitor, p.work, win32::foreground());
                    let resting = desktop_feed::should_rest(&snapshot, plan.sleep_when_fullscreen);
                    let state = app.state::<PresenterState>();
                    let was_resting = state.0.lock().map(|s| s.resting).unwrap_or(false);
                    if last.as_ref() != Some(&snapshot) {
                        let _ = app.emit_to(PRESENTER_LABEL, FEED_EVENT, &snapshot);
                        last = Some(snapshot.clone());
                    }
                    if resting != was_resting {
                        if resting {
                            talk_box::close(&app);
                            let _ = w.hide();
                            let _ = app.emit_to(PRESENTER_LABEL, REST_EVENT, true);
                        } else {
                            let _ = app.emit_to(PRESENTER_LABEL, REST_EVENT, false);
                            let _ = w.show();
                            // tao's show() rewrote the extended style from its own flags: the page's last answer goes back on.
                            let through = state.0.lock().ok().and_then(|s| s.click_through);
                            if let Some(t) = through {
                                let _ = apply_click_through(&w, t);
                            }
                        }
                    }
                    if let Ok(mut s) = state.0.lock() {
                        s.snapshot = Some(snapshot);
                        s.resting = resting;
                        s.cursor_area = (!resting).then_some(CursorArea { work: p.work, scale: p.scale });
                    };
                }
                (None, None) => {}
            }
            // Presence and the stretch reminder, on every profile while the shell runs: the daemon
            // decides what to do with it; the shell only reports the idle count and the kind.
            if tick % ACTIVITY_TICKS == 0 {
                report_activity();
            }
            // Held for the first run (the window is closed): read the plan every HELD_TICK in place of
            // this tick's sleep, so the window opens the moment the hold lifts, not at the next gate.
            if plan.held {
                plan = presenter_plan::while_held(fetch_plan, thread::sleep, FEED_TICK);
            } else {
                thread::sleep(FEED_TICK);
            }
        }
    });
}

/// The click-through's cursor watch: a GetCursorPos read every CURSOR_TICK while the window is open
/// and awake, sent to the page only when it moved (no IPC while the cursor is still); a slow idle
/// check otherwise. A window that reopens or wakes is sent the cursor afresh.
fn start_cursor_watch<R: Runtime>(app: AppHandle<R>) {
    thread::spawn(move || {
        let mut watch = CursorWatch::default();
        loop {
            let area = app.state::<PresenterState>().0.lock().ok().and_then(|s| s.cursor_area);
            let Some(area) = area else {
                watch.reset();
                thread::sleep(FEED_TICK);
                continue;
            };
            if let Some(cursor) = watch.sample(win32::cursor(), &area) {
                let _ = app.emit_to(PRESENTER_LABEL, CURSOR_EVENT, cursor);
            }
            thread::sleep(CURSOR_TICK);
        }
    });
}

/// The activity report: the idle count, and the foreground app's coarse kind when known (never a
/// title or a path: those stay in the shell).
pub fn activity_body(idle_ms: u64, kind: Option<ForegroundKind>) -> String {
    match kind {
        Some(k) => serde_json::json!({ "idleMs": idle_ms, "foreground": k.as_str() }).to_string(),
        None => serde_json::json!({ "idleMs": idle_ms }).to_string(),
    }
}

fn report_activity() {
    let Some(idle) = win32::idle_ms() else { return };
    let kind = win32::foreground_image().map(|path| foreground_kind::classify(&path));
    let _ = daemon_endpoint::url().and_then(|url| daemon_http::request(&url, "POST", ACTIVITY_PATH, Some(&activity_body(idle, kind))));
}

/// The page's first read: the latest feed and whether it is resting.
#[tauri::command]
pub fn presenter_snapshot(state: tauri::State<'_, PresenterState>) -> (Option<FeedSnapshot>, bool) {
    state.0.lock().map(|s| (s.snapshot.clone(), s.resting)).unwrap_or((None, false))
}

/// The cursor in the presenter page's CSS pixels, or None when it is outside the window: the page's
/// one read on load (moves sent before it listened are not replayed; after that it hears moves).
#[tauri::command]
pub fn presenter_cursor<R: Runtime>(window: WebviewWindow<R>) -> Option<(f64, f64)> {
    let cursor = window.cursor_position().ok()?;
    let origin = window.inner_position().ok()?;
    let size = window.inner_size().ok()?;
    let scale = window.scale_factor().ok()?;
    let (x, y) = (cursor.x - origin.x as f64, cursor.y - origin.y as f64);
    let inside = x >= 0.0 && y >= 0.0 && x < size.width as f64 && y < size.height as f64;
    inside.then(|| (x / scale, y / scale))
}

/// Clicks pass through (true) everywhere except over the companion (false). The answer is kept so a wake can put it
/// back: tao rewrites the window's extended style from its own flags on `show()`, and the native toggle is not one.
#[tauri::command]
pub fn presenter_click_through<R: Runtime>(window: WebviewWindow<R>, state: tauri::State<'_, PresenterState>, through: bool) -> Result<(), String> {
    if let Ok(mut s) = state.0.lock() {
        s.click_through = Some(through);
    }
    apply_click_through(&window, through)
}

/// Native first (flips only WS_EX_TRANSPARENT, so DWM never switches redirection modes), Tauri's helper otherwise.
fn apply_click_through<R: Runtime>(window: &WebviewWindow<R>, through: bool) -> Result<(), String> {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        if win32::set_click_through(hwnd.0 as isize, through) {
            return Ok(());
        }
    }
    window.set_ignore_cursor_events(through).map_err(|e| e.to_string())
}

/// The presenter's own gate on its talk commands: the label from Tauri, never an argument.
pub fn require_presenter(label: &str) -> Result<(), String> {
    if label == PRESENTER_LABEL { Ok(()) } else { Err("Only the companion window may open the talk box".into()) }
}

/// A click on the companion: opens the talk box above its crown (`x`, `y` in this page's CSS pixels), or closes it.
/// The ONE way the box opens (security test 19). Async: a window is created here (WebView2's sync-creation deadlock).
#[tauri::command]
pub async fn presenter_talk<R: Runtime>(app: AppHandle<R>, window: WebviewWindow<R>, x: f64, y: f64) -> Result<bool, String> {
    require_presenter(window.label())?;
    talk_box::toggle(&app, (x, y))
}

/// The crown moved while the box is open: the box follows it (a closed box stays closed).
#[tauri::command]
pub fn presenter_talk_anchor<R: Runtime>(app: AppHandle<R>, window: WebviewWindow<R>, x: f64, y: f64) -> Result<(), String> {
    require_presenter(window.label())?;
    talk_box::follow(&app, (x, y));
    Ok(())
}

/// One sentence from the quick menu. The same typed send as the talk box, and only the companion window may ask.
/// The page names the sentence; the shell builds the body and holds the token.
#[tauri::command]
pub async fn presenter_menu_send<R: Runtime>(
    window: WebviewWindow<R>,
    gate: tauri::State<'_, talk_box::SendGate>,
    text: String,
) -> Result<talk_box::SendOutcome, String> {
    require_presenter(window.label())?;
    let gate = gate.inner().clone();
    tauri::async_runtime::spawn_blocking(move || talk_box::send_sentence(&gate, &text)).await.map_err(|e| e.to_string())
}

/// Whether this launch can send at all. A yes or no, never the token. The same check as the talk box.
#[tauri::command]
pub async fn presenter_menu_can_send<R: Runtime>(window: WebviewWindow<R>) -> Result<bool, String> {
    require_presenter(window.label())?;
    Ok(daemon_http::holds_panel_token())
}

#[cfg(test)]
mod measure {
    use crate::{desktop_feed, win32};
    use std::time::Instant;

    /// The cursor watch's cost per sample: the read plus the compare (run with --ignored --nocapture).
    #[test]
    #[ignore]
    fn cursor_sample_cost() {
        use crate::cursor_watch::{CursorArea, CursorWatch};
        const RUNS: u32 = 100_000;
        let area = CursorArea { work: desktop_feed::Rect { left: 0, top: 0, right: 2560, bottom: 1392 }, scale: 1.0 };
        let mut watch = CursorWatch::default();
        let mut sent = 0;
        let started = Instant::now();
        for _ in 0..RUNS {
            if watch.sample(win32::cursor(), &area).is_some() {
                sent += 1;
            }
        }
        let per = started.elapsed() / RUNS;
        println!("cursor sample: {per:?} per sample over {RUNS} runs ({sent} sent, the cursor was still)");
    }

    /// The feed tick's own cost on this machine's real windows (run with --ignored --nocapture).
    #[test]
    #[ignore]
    fn feed_tick_cost() {
        const RUNS: u32 = 500;
        let monitor = desktop_feed::Rect { left: 0, top: 0, right: 2560, bottom: 1440 };
        let work = desktop_feed::Rect { left: 0, top: 0, right: 2560, bottom: 1392 };
        let raw = win32::windows();
        let started = Instant::now();
        let mut kept = 0;
        for _ in 0..RUNS {
            let s = desktop_feed::shape(&win32::windows(), monitor, work, win32::foreground());
            kept = s.windows.len();
        }
        let per_tick = started.elapsed() / RUNS;
        println!("feed tick: {per_tick:?} per tick over {RUNS} runs ({} top-level windows enumerated, {kept} kept on the monitor)", raw.len());
    }
}

#[cfg(test)]
mod activity_tests {
    use super::{activity_body, ACTIVITY_TICKS, FEED_TICK};
    use crate::foreground_kind::ForegroundKind;

    #[test]
    fn reports_the_idle_count_about_once_a_minute() {
        assert_eq!(FEED_TICK.as_millis() as u32 * ACTIVITY_TICKS, 60_000);
    }

    #[test]
    fn the_report_is_the_idle_count_and_the_kind_and_nothing_else() {
        assert_eq!(activity_body(4200, None), r#"{"idleMs":4200}"#);
        assert_eq!(activity_body(4200, Some(ForegroundKind::Browser)), r#"{"foreground":"browser","idleMs":4200}"#);
    }
}

#[cfg(test)]
mod menu_send {
    const PRESENTER_RS: &str = include_str!("presenter.rs");

    fn body_of<'a>(source: &'a str, signature: &str) -> &'a str {
        let start = source.find(signature).unwrap_or_else(|| panic!("no {signature}"));
        let rest = &source[start..];
        let end = rest[1..].find("\n}\n").map(|i| i + 3).unwrap_or(rest.len());
        &rest[..end]
    }

    #[test]
    fn the_menu_send_is_the_talk_box_send_and_checks_the_presenter_first() {
        let send = body_of(PRESENTER_RS, "pub async fn presenter_menu_send<");
        let gate = send.find("require_presenter(window.label())?;").unwrap();
        let work = send.find("spawn_blocking").unwrap();
        assert!(gate < work, "the menu send works before it checks its caller");
        assert!(send.contains("talk_box::send_sentence("));
        assert!(!send.contains("request(") && !send.contains("CONVERSE_PATH"), "the menu does not build its own call");
        let can = body_of(PRESENTER_RS, "pub async fn presenter_menu_can_send<");
        let can_gate = can.find("require_presenter(window.label())?;").unwrap();
        let token = can.find("holds_panel_token()").unwrap();
        assert!(can_gate < token);
        assert!(!can.contains("return") || can.find("return").unwrap() > can_gate);
    }
}

//! The bundled desk window. Geometry is physical pixels, matching the monitor registry.
use serde::{Deserialize, Serialize};
use std::{fs, path::Path, sync::{Arc, Condvar, Mutex}, time::{Duration, Instant}};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use crate::displays::{display_id, Display};

pub const CHAT_WIDGET_LABEL: &str = "nakama-chat";
const CHAT_WIDGET_ROUTE: &str = "overlay/chat/desk";
const GEOMETRY_FILE: &str = "chat-widget.json";
const DEFAULT_WIDTH: u32 = 480;
const DEFAULT_HEIGHT: u32 = 640;
const MIN_WIDTH: u32 = 280;
const MIN_HEIGHT: u32 = 240;
static OPEN_LOCK: Mutex<()> = Mutex::new(());
const GEOMETRY_SAVE_DEBOUNCE: Duration = Duration::from_millis(250);

#[derive(Default)]
struct PendingGeometry {
    latest: Option<Geometry>,
    due: Option<Instant>,
    revision: u64,
    running: bool,
    closed: bool,
}

struct GeometrySaver {
    pending: Mutex<PendingGeometry>,
    wake: Condvar,
    writing: Mutex<()>,
    write: Box<dyn Fn(Geometry) -> Result<(), String> + Send + Sync>,
}

impl GeometrySaver {
    fn new(write: impl Fn(Geometry) -> Result<(), String> + Send + Sync + 'static) -> Arc<Self> {
        Arc::new(Self {
            pending: Mutex::new(PendingGeometry::default()), wake: Condvar::new(),
            writing: Mutex::new(()), write: Box::new(write),
        })
    }

    fn changed(self: &Arc<Self>, geometry: Geometry) {
        let Ok(mut pending) = self.pending.lock() else { return; };
        if pending.closed { return; }
        pending.latest = Some(geometry);
        pending.due = Some(Instant::now() + GEOMETRY_SAVE_DEBOUNCE);
        pending.revision = pending.revision.wrapping_add(1);
        let start = !pending.running;
        pending.running = true;
        self.wake.notify_one();
        drop(pending);
        if start {
            let saver = Arc::clone(self);
            // Tauri's blocking pool supplies the cancellable wait and disk work without a new
            // dependency or an idle polling thread. Further events reset this one task's deadline.
            tauri::async_runtime::spawn_blocking(move || saver.run());
        }
    }

    fn run(&self) {
        loop {
            let (geometry, revision) = {
                let Ok(mut pending) = self.pending.lock() else { return; };
                loop {
                    if pending.closed || pending.due.is_none() {
                        pending.running = false;
                        return;
                    }
                    let remaining = pending.due.unwrap().saturating_duration_since(Instant::now());
                    if remaining.is_zero() {
                        pending.due = None;
                        break (pending.latest.unwrap(), pending.revision);
                    }
                    let Ok((next, _)) = self.wake.wait_timeout(pending, remaining) else { return; };
                    pending = next;
                }
            };
            // Never hold the event-state mutex over filesystem I/O. Close serializes here too,
            // so an already-started save cannot overwrite the final close with an old rectangle.
            let Ok(_writing) = self.writing.lock() else { return; };
            let current = self.pending.lock().map(|s| !s.closed && s.revision == revision).unwrap_or(false);
            if current { self.persist(geometry); }
        }
    }

    fn close(&self, geometry: Option<Geometry>) {
        let latest = {
            let Ok(mut pending) = self.pending.lock() else { return; };
            pending.closed = true;
            pending.due = None;
            pending.latest = geometry.or(pending.latest);
            self.wake.notify_one();
            pending.latest
        };
        if let Some(latest) = latest {
            let Ok(_writing) = self.writing.lock() else { return; };
            self.persist(latest);
        }
    }

    fn persist(&self, geometry: Geometry) {
        if let Err(error) = (self.write)(geometry) {
            eprintln!("[nakama] chat widget geometry was not saved: {error}");
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
struct Geometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

fn clamp_geometry(saved: Option<Geometry>, monitors: &[Display]) -> Result<Geometry, String> {
    let live: Vec<&Display> = monitors.iter().filter(|m| m.width > 0 && m.height > 0).collect();
    let primary = live.iter().copied().find(|m| m.primary).or_else(|| live.first().copied())
        .ok_or("No display is available for Nakama Chat")?;
    let saved = saved.filter(|g| g.width > 0 && g.height > 0);
    // Largest overlap preserves a secondary display; a disconnected display falls back to primary.
    let overlap = |m: &&Display| -> i64 {
        saved.map_or(0, |g| {
            let width = (i64::from(g.x) + i64::from(g.width)).min(i64::from(m.x) + i64::from(m.width))
                - i64::from(g.x).max(i64::from(m.x));
            let height = (i64::from(g.y) + i64::from(g.height)).min(i64::from(m.y) + i64::from(m.height))
                - i64::from(g.y).max(i64::from(m.y));
            width.max(0) * height.max(0)
        })
    };
    let monitor = live.iter().copied().filter(|m| overlap(m) > 0).max_by_key(overlap).unwrap_or(primary);
    let scale = if monitor.scale.is_finite() && monitor.scale > 0.0 { monitor.scale } else { 1.0 };
    let physical = |logical: u32| (f64::from(logical) * scale).round().max(1.0) as u32;
    let width = saved.map_or(physical(DEFAULT_WIDTH), |g| g.width)
        .clamp(physical(MIN_WIDTH).min(monitor.width), monitor.width);
    let height = saved.map_or(physical(DEFAULT_HEIGHT), |g| g.height)
        .clamp(physical(MIN_HEIGHT).min(monitor.height), monitor.height);
    let clamp_position = |value: i32, start: i32, extent: u32, size: u32| {
        i64::from(value).clamp(i64::from(start), i64::from(start) + i64::from(extent - size)) as i32
    };
    Ok(Geometry {
        x: clamp_position(saved.map_or(monitor.x, |g| g.x), monitor.x, monitor.width, width),
        y: clamp_position(saved.map_or(monitor.y, |g| g.y), monitor.y, monitor.height, height),
        width, height,
    })
}

fn read_geometry(path: &Path) -> Option<Geometry> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

fn write_geometry(path: &Path, geometry: Geometry) -> Result<(), String> {
    let parent = path.parent().ok_or("Missing widget config directory")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let temporary = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec(&geometry).map_err(|e| e.to_string())?;
    fs::write(&temporary, bytes).map_err(|e| e.to_string())?;
    fs::rename(&temporary, path).map_err(|e| e.to_string())
}

fn snapshot<R: Runtime>(window: &WebviewWindow<R>) -> Option<Geometry> {
    if window.is_minimized().ok()? || window.is_maximized().ok()? { return None; }
    let position = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    (size.width > 0 && size.height > 0).then_some(Geometry {
        x: position.x, y: position.y, width: size.width, height: size.height,
    })
}

fn place<R: Runtime>(window: &WebviewWindow<R>, geometry: Geometry) -> Result<(), String> {
    window.set_position(PhysicalPosition::new(geometry.x, geometry.y)).map_err(|e| e.to_string())?;
    window.set_size(PhysicalSize::new(geometry.width, geometry.height)).map_err(|e| e.to_string())
}

fn live_displays<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<Display>, String> {
    let primary = app.primary_monitor().map_err(|e| e.to_string())?;
    Ok(app.available_monitors().map_err(|e| e.to_string())?.iter().map(|m| {
        let work = m.work_area();
        Display {
            id: display_id(m.name().map(String::as_str), m.position().x, m.position().y),
            name: m.name().cloned().unwrap_or_default(),
            x: work.position.x, y: work.position.y, width: work.size.width, height: work.size.height,
            scale: m.scale_factor(),
            primary: primary.as_ref().is_some_and(|p| p.position() == m.position() && p.name() == m.name()),
        }
    }).collect())
}

/// Async avoids WebView2's synchronous-command creation deadlock. The lock serializes double clicks.
#[tauri::command]
pub async fn open_chat_widget<R: Runtime>(app: AppHandle<R>, window: WebviewWindow<R>) -> Result<(), String> {
    if window.label() != crate::window::MAIN_LABEL { return Err("Open Nakama Chat from the main window".into()); }
    let _open = OPEN_LOCK.lock().map_err(|e| e.to_string())?;
    let monitors = live_displays(&app)?;
    if let Some(existing) = app.get_webview_window(CHAT_WIDGET_LABEL) {
        existing.unminimize().map_err(|e| e.to_string())?;
        if let Some(current) = snapshot(&existing) { place(&existing, clamp_geometry(Some(current), &monitors)?)?; }
        existing.show().map_err(|e| e.to_string())?;
        return existing.set_focus().map_err(|e| e.to_string());
    }
    let path = app.path().app_config_dir().map_err(|e| e.to_string())?.join(GEOMETRY_FILE);
    let geometry = clamp_geometry(read_geometry(&path), &monitors)?;
    let widget = WebviewWindowBuilder::new(&app, CHAT_WIDGET_LABEL, WebviewUrl::App(CHAT_WIDGET_ROUTE.into()))
        .min_inner_size(f64::from(MIN_WIDTH), f64::from(MIN_HEIGHT))
        .title("Nakama Chat").decorations(false).resizable(true).visible(false).build()
        .map_err(|e| format!("Cannot open Nakama Chat: {e}"))?;
    if let Err(error) = place(&widget, geometry) {
        let _ = widget.destroy();
        return Err(error);
    }
    let saver = GeometrySaver::new(move |geometry| write_geometry(&path, geometry));
    // Move/resize debounce off the event thread; close flushes immediately. app.exit() emits no
    // CloseRequested: Quit within the debounce can lose the last move (accepted lifecycle tradeoff).
    widget.on_window_event(move |event| {
        if !matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::CloseRequested { .. }) { return; }
        let current = app.get_webview_window(CHAT_WIDGET_LABEL).and_then(|w| snapshot(&w));
        if matches!(event, WindowEvent::CloseRequested { .. }) {
            saver.close(current);
        } else if let Some(current) = current {
            saver.changed(current);
        }
    });
    widget.show().map_err(|e| e.to_string())?;
    widget.set_focus().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(x: i32, y: i32, width: u32, height: u32, primary: bool) -> Display {
        Display { id: format!("{x},{y}"), name: String::new(), x, y, width, height, scale: 1.0, primary }
    }

    #[test]
    fn removed_monitor_and_oversized_window_are_fully_recoverable() {
        let saved = Geometry { x: 3000, y: -200, width: 2000, height: 1500 };
        let actual = clamp_geometry(Some(saved), &[monitor(0, 0, 1280, 720, true)]).unwrap();
        assert_eq!(actual, Geometry { x: 0, y: 0, width: 1280, height: 720 });
    }

    #[test]
    fn keeps_a_window_on_a_negative_coordinate_monitor() {
        let saved = Geometry { x: -1100, y: 100, width: 400, height: 500 };
        let monitors = [monitor(0, 0, 1920, 1080, true), monitor(-1280, 0, 1280, 1024, false)];
        assert_eq!(clamp_geometry(Some(saved), &monitors).unwrap(), saved);
    }

    #[test]
    fn missing_monitors_are_an_error_instead_of_an_invisible_window() {
        assert!(clamp_geometry(None, &[]).is_err());
    }

    #[test]
    fn default_and_bad_sizes_fit_small_scaled_displays() {
        let mut small = monitor(100, 100, 320, 240, true);
        small.scale = 2.0;
        let actual = clamp_geometry(None, &[small]).unwrap();
        assert_eq!(actual, Geometry { x: 100, y: 100, width: 320, height: 240 });
        let invalid = Geometry { x: i32::MAX, y: i32::MIN, width: 0, height: 0 };
        let actual = clamp_geometry(Some(invalid), &[monitor(0, 0, 1920, 1080, true)]).unwrap();
        assert!(actual.width > 0 && actual.height > 0);
        assert!(actual.x >= 0 && actual.y >= 0);
    }

    #[test]
    fn saves_and_replaces_geometry_and_recovers_from_a_corrupt_file() {
        let root = std::env::temp_dir().join(format!("nakama-chat-geometry-{}", std::process::id()));
        let path = root.join(GEOMETRY_FILE);
        assert_eq!(read_geometry(&path), None);
        let first = Geometry { x: -1000, y: 50, width: 400, height: 600 };
        write_geometry(&path, first).unwrap();
        assert_eq!(read_geometry(&path), Some(first));
        let second = Geometry { x: 10, ..first };
        write_geometry(&path, second).unwrap();
        assert_eq!(read_geometry(&path), Some(second));
        fs::write(&path, b"broken").unwrap();
        assert_eq!(read_geometry(&path), None);
        fs::remove_file(path).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn widget_capabilities_are_local_and_limited_to_its_own_window() {
        let capability: serde_json::Value = serde_json::from_str(include_str!("../capabilities/chat-widget.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!([CHAT_WIDGET_LABEL]));
        assert!(capability.get("remote").is_none());
        assert_eq!(capability["permissions"], serde_json::json!([
            "core:window:allow-start-dragging", "core:window:allow-internal-toggle-maximize",
            "core:window:allow-close", "allow-daemon-url", "allow-sign-moderation", "allow-panel-token"
        ]));
    }

    #[test]
    fn the_shell_close_hook_leaves_non_main_windows_alone_and_quit_exits_the_app() {
        // Source contract only: OS window/tray behavior still requires the packaged build walk.
        let shell = include_str!("lib.rs");
        let hook = shell.split(".on_window_event(").nth(1).unwrap().split(".on_page_load(").next().unwrap();
        assert!(hook.contains("if window.label() != window::MAIN_LABEL {\n                return;"));
        assert!(hook.contains("api.prevent_close()"));
        assert!(hook.contains("window.hide()"));
        let exit = include_str!("app_exit.rs");
        assert!(exit.contains("stop_owned(app);"));
        assert!(exit.contains("app.exit(0)"));
    }

    #[test]
    fn drag_burst_saves_only_latest_geometry_off_the_event_thread() {
        let (send, receive) = std::sync::mpsc::channel();
        let saver = GeometrySaver::new(move |g| { send.send((g, std::thread::current().id())).unwrap(); Ok(()) });
        let first = Geometry { x: 1, y: 2, width: 400, height: 600 };
        let latest = Geometry { x: 99, ..first };
        saver.changed(first);
        assert!(receive.try_recv().is_err(), "drag must not write synchronously");
        std::thread::sleep(GEOMETRY_SAVE_DEBOUNCE / 2);
        saver.changed(latest);
        assert!(receive.recv_timeout(GEOMETRY_SAVE_DEBOUNCE * 3 / 4).is_err(), "another move restarts the debounce");
        let (saved, thread) = receive.recv_timeout(std::time::Duration::from_secs(3)).unwrap();
        assert_eq!(saved, latest);
        assert_ne!(thread, std::thread::current().id());
        assert!(receive.try_recv().is_err());
    }

    #[test]
    fn close_flushes_the_pending_geometry_even_when_minimized() {
        let (send, receive) = std::sync::mpsc::channel();
        let saver = GeometrySaver::new(move |g| { send.send(g).unwrap(); Ok(()) });
        let first = Geometry { x: 1, y: 2, width: 400, height: 600 };
        let latest = Geometry { x: 99, ..first };
        saver.changed(first);
        saver.changed(latest);
        saver.close(None);
        assert_eq!(receive.try_recv().unwrap(), latest);
        saver.changed(first); // late events must not overwrite the final close
        assert!(receive.recv_timeout(std::time::Duration::from_millis(600)).is_err());
    }

    #[test]
    fn a_slow_disk_write_does_not_hold_up_later_move_events() {
        let (entered, started) = std::sync::mpsc::channel();
        let (release, continue_write) = std::sync::mpsc::channel();
        let (send, saved) = std::sync::mpsc::channel();
        let continue_write = Mutex::new(continue_write);
        let saver = GeometrySaver::new(move |g| {
            if g.x == 1 {
                entered.send(()).unwrap();
                continue_write.lock().unwrap().recv_timeout(Duration::from_secs(3)).unwrap();
            }
            send.send(g).unwrap();
            Ok(())
        });
        let first = Geometry { x: 1, y: 2, width: 400, height: 600 };
        let latest = Geometry { x: 99, ..first };
        saver.changed(first);
        started.recv_timeout(Duration::from_secs(3)).unwrap();
        let next = Arc::clone(&saver);
        let (notify, changed) = std::sync::mpsc::channel();
        let event = std::thread::spawn(move || { next.changed(latest); notify.send(()).unwrap(); });
        let responsive = changed.recv_timeout(Duration::from_millis(500));
        release.send(()).unwrap();
        event.join().unwrap();
        assert!(responsive.is_ok(), "move callback waited on filesystem work");
        assert_eq!(saved.recv_timeout(Duration::from_secs(3)).unwrap(), first);
        assert_eq!(saved.recv_timeout(Duration::from_secs(3)).unwrap(), latest);
    }

    #[test]
    fn placement_moves_before_sizing_and_the_builder_enforces_a_minimum() {
        // Pins the API order; a mixed-DPI OS transition still needs native verification.
        let source = include_str!("chat_widget.rs");
        let place = source.split("fn place<").nth(1).unwrap().split("fn live_displays").next().unwrap();
        assert!(place.find(".set_position(").unwrap() < place.find(".set_size(").unwrap());
        let open = source.split("pub async fn open_chat_widget").nth(1).unwrap().split("#[cfg(test)]").next().unwrap();
        assert!(open.contains(".min_inner_size(f64::from(MIN_WIDTH), f64::from(MIN_HEIGHT))"));
    }
}

#[cfg(test)]
mod capability_tests {
    use serde_json::{json, Value};

    #[test]
    fn every_window_has_exactly_its_used_commands() {
        let cases = [
            (include_str!("../capabilities/default.json"), "main", json!([
                "core:default", "core:window:allow-hide", "opener:allow-open-url", "opener:allow-default-urls", "dialog:allow-open",
                "allow-daemon-url", "allow-daemon-owner", "allow-list-monitors", "allow-open-stage-preview", "allow-open-chat-widget",
                "allow-sign-moderation", "allow-panel-token", "allow-start-with-windows-get", "allow-start-with-windows-set",
                "allow-update-check", "allow-update-install"
            ])),
            (include_str!("../capabilities/presenter.json"), "presenter", json!([
                "core:default", "allow-daemon-url", "allow-presenter-snapshot", "allow-presenter-cursor", "allow-presenter-click-through",
                "allow-presenter-talk", "allow-presenter-talk-anchor", "allow-presenter-menu-send", "allow-presenter-menu-can-send"
            ])),
            // The talk box: no panel token, no signature, no core:default (the talk box's security design, option a).
            (include_str!("../capabilities/talk-box.json"), "nakama-talk", json!([
                "core:event:allow-listen", "core:event:allow-unlisten", "allow-daemon-url", "allow-talk-send", "allow-talk-toggle",
                "allow-talk-open", "allow-talk-close", "allow-talk-can-send"
            ])),
            (include_str!("../capabilities/stage-preview.json"), "stage-preview", json!([
                "core:default", "allow-daemon-url", "allow-list-monitors"
            ])),
            (include_str!("../capabilities/chat-widget.json"), "nakama-chat", json!([
                "core:window:allow-start-dragging", "core:window:allow-internal-toggle-maximize", "core:window:allow-close", "allow-daemon-url",
                "allow-sign-moderation", "allow-panel-token"
            ])),
        ];
        for (source, label, permissions) in cases {
            let capability: Value = serde_json::from_str(source).unwrap();
            assert_eq!(capability["windows"], json!([label]));
            assert_eq!(capability["permissions"], permissions, "{label}");
            assert!(capability.get("remote").is_none());
        }
    }

    #[test]
    fn the_app_manifest_covers_all_twenty_three_registered_handlers() {
        let build = include_str!("../build.rs");
        assert!(build.contains(".app_manifest("), "local app commands must enter Tauri's ACL");
        let list = build.split(".commands(&[").nth(1).unwrap().split("])").next().unwrap();
        let commands: Vec<_> = list.split('"').skip(1).step_by(2).collect();
        assert_eq!(commands, ["daemon_url", "daemon_owner", "sign_moderation", "panel_token", "list_monitors", "presenter_snapshot",
            "presenter_cursor", "presenter_click_through", "presenter_talk", "presenter_talk_anchor", "presenter_menu_send",
            "presenter_menu_can_send", "open_stage_preview", "open_chat_widget", "start_with_windows_get", "start_with_windows_set",
            "talk_send", "talk_toggle", "talk_open", "talk_close", "talk_can_send", "update_check", "update_install"]);
        let handlers = include_str!("lib.rs").split("tauri::generate_handler![").nth(1).unwrap().split(']').next().unwrap();
        let registered: Vec<_> = handlers.split(',').map(str::trim).filter(|s| !s.is_empty())
            .map(|s| s.rsplit("::").next().unwrap()).collect();
        assert_eq!(commands, registered);
    }

    #[test]
    fn the_compiled_manifest_has_explicit_command_permissions_and_no_default_grant() {
        let manifests: Value = serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/acl-manifests.json"))).unwrap();
        let app = &manifests["__app-acl__"];
        assert!(app.is_object(), "the compiled app must have an ACL manifest");
        assert!(app["default_permission"].is_null());
        assert!(app["permission_sets"].as_object().unwrap().is_empty());
        let permissions = app["permissions"].as_object().unwrap();
        assert_eq!(permissions.len(), 46); // one allow and deny per command, no wildcard
        for command in ["daemon_url", "daemon_owner", "sign_moderation", "panel_token", "list_monitors", "presenter_snapshot",
            "presenter_cursor", "presenter_click_through", "presenter_talk", "presenter_talk_anchor", "presenter_menu_send",
            "presenter_menu_can_send", "open_stage_preview", "open_chat_widget", "start_with_windows_get", "start_with_windows_set",
            "talk_send", "talk_toggle", "talk_open", "talk_close", "talk_can_send", "update_check", "update_install"] {
            let allow = format!("allow-{}", command.replace('_', "-"));
            assert_eq!(permissions[&allow]["commands"]["allow"], json!([command]));
        }
    }
}

mod app_exit;
mod app_update;
mod chat_widget;
mod cursor_watch;
mod daemon_endpoint;
mod daemon_http;
mod daemon_ownership;
mod desktop_feed;
mod displays;
mod foreground_kind;
mod load_steps;
mod moderation_signer;
mod panel_token;
mod presenter;
mod presenter_plan;
mod process_job;
mod sidecar;
mod splash;
mod stage_preview;
mod start_with_windows;
mod talk_box;
mod tray;
mod win32;
mod window;

#[cfg(test)]
#[path = "csp_tests.rs"]
mod csp_tests;

#[cfg(test)]
#[path = "app_update_tests.rs"]
mod app_update_tests;

#[cfg(test)]
#[path = "installer_tests.rs"]
mod installer_tests;

#[cfg(test)]
#[path = "opener_tests.rs"]
mod opener_tests;

#[cfg(test)]
#[path = "panel_token_tests.rs"]
mod panel_token_tests;

#[cfg(test)]
#[path = "talk_box_tests.rs"]
mod talk_box_tests;

use std::time::Instant;
use tauri::{webview::PageLoadEvent, AppHandle, Manager, RunEvent, WindowEvent};

/// Returns the daemon's HTTP base URL — used by the frontend to construct
/// `/api/*` fetches and `ws://.../api/pty/*` WebSockets in production.
///
/// In dev (`pnpm tauri dev`) the frontend hits Vite's same-origin proxy and
/// this command is effectively unused. In a built MSI, `window.location.host`
/// becomes `tauri.localhost` and same-origin URLs go nowhere — the frontend
/// must resolve the real daemon address via this command instead.
///
/// Resolution order:
///   1. `NAKAMA_DAEMON_URL` env var (full URL, e.g. http://127.0.0.1:9999)
///   2. `NAKAMA_DAEMON_PORT` env var (port only, host = 127.0.0.1)
///   3. Saved settings port, then the default loopback port
#[tauri::command]
fn daemon_url() -> Result<String, String> {
    daemon_endpoint::url()
}

/// Who runs the daemon this window talks to: "owned" (this app spawned it and stops it on quit),
/// "attached" (it was already running; quit leaves it, and Settings offers to stop it) or "none".
#[tauri::command]
fn daemon_owner(ownership: tauri::State<'_, daemon_ownership::DaemonOwnership>) -> &'static str {
    ownership.mode().as_str()
}

/// The daemon's start, on its own thread: attach or spawn and wait until healthy, then what follows the daemon (the
/// tray's wording, the desktop presenter) on the main thread, then every page is told (splash.rs). A failure is told to the page
/// in plain words instead of ending the app.
fn start_daemon(app: AppHandle, steps: load_steps::ShellSteps, setup_start: Instant) {
    let gate = app.state::<splash::StartGate>().inner().clone();
    if let Err(error) = sidecar::spawn_if_bundled(&app) {
        eprintln!("[nakama] the daemon did not start: {error}");
        gate.fail(error);
        splash::tell(&app);
        return;
    }
    let main = app.clone();
    let _ = app.run_on_main_thread(move || {
        tray::show_mode(&main, main.state::<daemon_ownership::DaemonOwnership>().mode());
        // The desktop companion window follows the daemon's desktop-presenter module.
        presenter::start(main.clone());
    });
    steps.record("shell.setup", setup_start);
    steps.mark_setup_done();
    // The daemon is healthy (or attached): the steps go now, the page's with them if it has landed.
    steps.mark_daemon_up();
    steps.post_pending();
    gate.ready();
    splash::tell(&app);
}

pub fn run() {
    // The load timeline (LT1): the shell's steps are timed from here and posted to the daemon.
    let steps = load_steps::ShellSteps::start();
    tauri::Builder::default()
        .manage(steps)
        .manage(daemon_ownership::DaemonOwnership::default())
        .manage(app_exit::TrayPresent::default())
        .manage(presenter::PresenterState::default())
        .manage(talk_box::TalkState::default())
        .manage(talk_box::SendGate::default())
        .manage(splash::StartGate::default())
        .manage(app_update::PendingUpdate::default())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::focus_main(app);
        }))
        // Links (streamer.bot, help) open in the user's own browser; only the main window may ask.
        .plugin(tauri_plugin_opener::init())
        // The knowledge folder's Browse… (Settings → Knowledge folder): the folder picker only.
        .plugin(tauri_plugin_dialog::init())
        // In-app updates (app_update.rs): the main window checks after the start and installs on a click.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            daemon_url,
            daemon_owner,
            moderation_signer::sign_moderation,
            panel_token::panel_token,
            displays::list_monitors,
            presenter::presenter_snapshot,
            presenter::presenter_cursor,
            presenter::presenter_click_through,
            presenter::presenter_talk,
            presenter::presenter_talk_anchor,
            presenter::presenter_menu_send,
            presenter::presenter_menu_can_send,
            stage_preview::open_stage_preview,
            chat_widget::open_chat_widget,
            start_with_windows::start_with_windows_get,
            start_with_windows::start_with_windows_set,
            talk_box::talk_send,
            talk_box::talk_toggle,
            talk_box::talk_open,
            talk_box::talk_close,
            talk_box::talk_can_send,
            app_update::update_check,
            app_update::update_install
        ])
        .on_window_event(|window, event| {
            // Close to tray: the window hides and the companion keeps running; the tray's
            // "Quit Nakama" quits. Without a tray, closing quits as before (an attached daemon
            // and OBS stay alive either way).
            // Only the main window: the presenter window is opened and destroyed by its controller.
            if window.label() != window::MAIN_LABEL {
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<app_exit::TrayPresent>().get() {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    app_exit::quit(window.app_handle());
                }
            }
        })
        .on_page_load(|webview, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            // Every page learns how the start stands (splash.rs); the start's settling tells it again.
            let _ = webview.eval(&webview.app_handle().state::<splash::StartGate>().script());
            // The main window's first finished page ends the shell's start.
            if webview.label() != window::MAIN_LABEL {
                return;
            }
            let steps = webview.app_handle().state::<load_steps::ShellSteps>();
            if !steps.first_page() {
                return;
            }
            steps.record("webview.load", steps.setup_done().unwrap_or_else(|| steps.origin()));
            steps.record("shell.ready", steps.origin());
            steps.post_pending();
        })
        .setup(|app| {
            let steps = app.state::<load_steps::ShellSteps>().inner().clone();
            let setup_start = Instant::now();
            steps.record("shell.start", steps.origin());
            window::ensure_main(app)?;
            let tray_start = Instant::now();
            // The tray is a convenience (open, profile switch): it never blocks the app starting.
            match tray::install(app) {
                Ok(()) => app.state::<app_exit::TrayPresent>().set(),
                Err(err) => eprintln!("[nakama] tray unavailable: {err}"),
            }
            steps.record("shell.tray", tray_start);
            // The daemon starts off the main thread, so the window paints its logo meanwhile (splash.rs); the page
            // mounts the app when the shell tells it ready.
            let handle = app.handle().clone();
            std::thread::spawn(move || start_daemon(handle, steps, setup_start));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Nakama")
        // Every way out (the tray quit, the last window, a log-off) stops what the app owns; a
        // crash is covered by the daemon's job object instead.
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app_exit::stop_owned(app);
            }
        });
}

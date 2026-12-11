use tauri::{AppHandle, Manager, Runtime};

pub const MAIN_LABEL: &str = "main";

pub fn ensure_main<R: Runtime>(app: &tauri::App<R>) -> tauri::Result<()> {
    if app.get_webview_window(MAIN_LABEL).is_some() {
        return Ok(());
    }
    // tauri.conf.json declares the main window; this just guards future code paths
    // where we might programmatically (re)create it.
    Ok(())
}

pub fn focus_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window(MAIN_LABEL) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

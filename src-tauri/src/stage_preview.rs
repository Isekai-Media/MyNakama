//! The Companion Studio's "Pop out": the OBS preview in its own plain window (a handy second-monitor view). The
//! window loads the app's own `/companions/preview` page, which shows the overlay at the stage's pixels scaled to
//! fit, letterboxed, never stretched. One window: a second Pop out brings the open one forward.
use tauri::{AppHandle, LogicalSize, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};

pub const STAGE_PREVIEW_LABEL: &str = "stage-preview";
const STAGE_PREVIEW_ROUTE: &str = "companions/preview";
const STAGE_PREVIEW_TITLE: &str = "Nakama — OBS preview";
/** The window's inner size is kept between these (logical pixels); a bad request falls back to 960 × 540. */
const MIN_SIDE: f64 = 160.0;
const MAX_SIDE: f64 = 7680.0;
const FALLBACK: (f64, f64) = (960.0, 540.0);

/// The size asked for, inside sane bounds; anything not a finite positive number gives the fallback.
pub fn window_size(width: f64, height: f64) -> (f64, f64) {
    if !width.is_finite() || !height.is_finite() || width <= 0.0 || height <= 0.0 {
        return FALLBACK;
    }
    (width.clamp(MIN_SIDE, MAX_SIDE), height.clamp(MIN_SIDE, MAX_SIDE))
}

/// Async avoids WebView2's synchronous-command window creation deadlock on Windows.
#[tauri::command]
pub async fn open_stage_preview<R: Runtime>(app: AppHandle<R>, width: f64, height: f64) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(STAGE_PREVIEW_LABEL) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        return Ok(());
    }
    let (w, h) = window_size(width, height);
    WebviewWindowBuilder::new(&app, STAGE_PREVIEW_LABEL, WebviewUrl::App(STAGE_PREVIEW_ROUTE.into()))
        .title(STAGE_PREVIEW_TITLE)
        .inner_size(w, h)
        .min_inner_size(MIN_SIDE, MIN_SIDE)
        .resizable(true)
        .build()
        .map(|window| {
            let _ = window.set_size(LogicalSize::new(w, h));
        })
        .map_err(|e| format!("Cannot open the preview window: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_creation_uses_an_async_command_and_reuses_the_open_preview() {
        // Pin the command before the tests so this assertion cannot match itself.
        let source = include_str!("stage_preview.rs").split("#[cfg(test)]").next().unwrap();
        assert!(source.contains("#[tauri::command]\npub async fn open_stage_preview"),
            "WebView2 window creation must not run in a synchronous command");
        let reuse = source.split("if let Some(window)").nth(1).unwrap()
            .split("let (w, h)").next().unwrap();
        for call in ["app.get_webview_window(STAGE_PREVIEW_LABEL)", "window.show()",
            "window.unminimize()", "window.set_focus()", "return Ok(());"] {
            assert!(reuse.contains(call), "repeat Pop out must reuse the window: {call}");
        }
    }

    #[test]
    fn keeps_the_asked_size_within_bounds() {
        assert_eq!(window_size(960.0, 540.0), (960.0, 540.0));
        assert_eq!(window_size(40.0, 9000.0), (MIN_SIDE, MAX_SIDE));
    }

    #[test]
    fn a_bad_request_falls_back_to_960_by_540() {
        assert_eq!(window_size(f64::NAN, 540.0), FALLBACK);
        assert_eq!(window_size(960.0, 0.0), FALLBACK);
        assert_eq!(window_size(-1.0, f64::INFINITY), FALLBACK);
    }
}

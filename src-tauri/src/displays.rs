use serde::Serialize;
use tauri::{Runtime, WebviewWindow};

/// One display, as Settings → Monitor lists it. `id` is the stable key the daemon stores.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Display {
    pub id: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub scale: f64,
    pub primary: bool,
}

/// The stable id: the OS device name (Windows `\\.\DISPLAY2`) survives restarts and layout
/// changes; a display without one falls back to its position.
pub fn display_id(name: Option<&str>, x: i32, y: i32) -> String {
    match name {
        Some(n) if !n.trim().is_empty() => n.to_string(),
        _ => format!("display@{x},{y}"),
    }
}

/// Settings → Monitor: the real displays, the main one marked.
#[tauri::command]
pub fn list_monitors<R: Runtime>(window: WebviewWindow<R>) -> Result<Vec<Display>, String> {
    let primary = window
        .primary_monitor()
        .map_err(|e| e.to_string())?
        .map(|m| (m.name().cloned(), *m.position()));
    let monitors = window.available_monitors().map_err(|e| e.to_string())?;
    Ok(monitors
        .iter()
        .map(|m| {
            let pos = *m.position();
            let size = *m.size();
            let name = m.name().cloned();
            Display {
                id: display_id(name.as_deref(), pos.x, pos.y),
                name: name.clone().unwrap_or_default(),
                width: size.width,
                height: size.height,
                x: pos.x,
                y: pos.y,
                scale: m.scale_factor(),
                primary: primary
                    .as_ref()
                    .is_some_and(|(pn, pp)| *pn == name && *pp == pos),
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::display_id;

    #[test]
    fn the_device_name_is_the_stable_id() {
        assert_eq!(display_id(Some(r"\\.\DISPLAY2"), 1920, 0), r"\\.\DISPLAY2");
    }

    #[test]
    fn a_nameless_display_falls_back_to_its_position() {
        assert_eq!(display_id(None, -1280, 0), "display@-1280,0");
        assert_eq!(display_id(Some("  "), 0, 0), "display@0,0");
    }
}

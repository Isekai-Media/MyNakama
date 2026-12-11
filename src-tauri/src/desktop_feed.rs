//! The window feed for the engine's desktop presenter (docs/engine/contracts/SURFACE.md § desktop;
//! the engine's `DesktopFeed` in packages/ui/src/avatar/stage/desktopPresenter.ts): the covered
//! monitor, its work area, and the visible top-level windows on it, in that monitor's pixels, top
//! of the z-order first. Pure shaping here; the OS read lives in `win32.rs`.

use serde::Serialize;

/// A rectangle in screen (virtual-desktop) physical pixels, right/bottom exclusive.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn width(&self) -> i32 {
        self.right - self.left
    }
    pub fn height(&self) -> i32 {
        self.bottom - self.top
    }
}

/// One top-level window as the OS reports it, in z-order (topmost first).
#[derive(Clone, Debug, PartialEq)]
pub struct RawWindow {
    pub id: isize,
    pub rect: Rect,
    pub visible: bool,
    /// Hidden by the shell (another virtual desktop, a suspended app).
    pub cloaked: bool,
    pub minimized: bool,
    pub zoomed: bool,
    /// A tool window (palettes, tooltips): never a ledge.
    pub tool: bool,
    pub titled: bool,
    /// Nakama's own windows.
    pub own: bool,
    /// The desktop and the taskbar (Progman, WorkerW, Shell_TrayWnd…).
    pub shell: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenSize {
    pub width_px: i32,
    pub height_px: i32,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Area {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// A window as the engine's `DesktopWindow` shapes it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct FeedWindow {
    pub id: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    /// 0 = topmost.
    pub z: u32,
    pub maximised: bool,
    pub fullscreen: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedSnapshot {
    pub screen: ScreenSize,
    pub work_area: Area,
    pub windows: Vec<FeedWindow>,
    /// The foreground app fills this monitor (the presenter steps aside when asked to).
    pub foreground_fullscreen: bool,
}

/// The window covers the whole monitor (a borderless game, a fullscreen video).
fn fills(rect: Rect, monitor: Rect) -> bool {
    rect.left <= monitor.left && rect.top <= monitor.top && rect.right >= monitor.right && rect.bottom >= monitor.bottom
}

fn clip(rect: Rect, monitor: Rect) -> Option<Rect> {
    let c = Rect {
        left: rect.left.max(monitor.left),
        top: rect.top.max(monitor.top),
        right: rect.right.min(monitor.right),
        bottom: rect.bottom.min(monitor.bottom),
    };
    (c.width() > 0 && c.height() > 0).then_some(c)
}

/// Shown, real and someone else's (shared by the ledge list and the fullscreen check).
fn present(w: &RawWindow) -> bool {
    w.visible && !w.cloaked && !w.minimized && !w.own && !w.shell
}

/// The engine's feed for one monitor: windows that could hold a ledge (titled, not tools),
/// clipped to the monitor, in its pixels, z from the OS order among those kept.
pub fn shape(raw: &[RawWindow], monitor: Rect, work: Rect, foreground: Option<isize>) -> FeedSnapshot {
    let windows = raw
        .iter()
        .filter(|w| present(w) && !w.tool && w.titled)
        .filter_map(|w| clip(w.rect, monitor).map(|c| (w, c)))
        .enumerate()
        .map(|(z, (w, c))| FeedWindow {
            id: w.id.to_string(),
            x: c.left - monitor.left,
            y: c.top - monitor.top,
            width: c.width(),
            height: c.height(),
            z: z as u32,
            maximised: w.zoomed,
            fullscreen: fills(w.rect, monitor),
        })
        .collect();
    let foreground_fullscreen = foreground
        .and_then(|id| raw.iter().find(|w| w.id == id))
        .is_some_and(|w| present(w) && fills(w.rect, monitor));
    FeedSnapshot {
        screen: ScreenSize { width_px: monitor.width(), height_px: monitor.height() },
        work_area: Area { x: work.left - monitor.left, y: work.top - monitor.top, width: work.width(), height: work.height() },
        windows,
        foreground_fullscreen,
    }
}

/// Settings → Sleep when fullscreen: rest while the foreground app fills the monitor.
pub fn should_rest(snapshot: &FeedSnapshot, sleep_when_fullscreen: bool) -> bool {
    sleep_when_fullscreen && snapshot.foreground_fullscreen
}

#[cfg(test)]
mod tests {
    use super::*;

    const MON: Rect = Rect { left: 1920, top: 0, right: 4480, bottom: 1440 };
    const WORK: Rect = Rect { left: 1920, top: 0, right: 4480, bottom: 1392 };

    fn win(id: isize, rect: Rect) -> RawWindow {
        RawWindow { id, rect, visible: true, cloaked: false, minimized: false, zoomed: false, tool: false, titled: true, own: false, shell: false }
    }
    fn r(l: i32, t: i32, rr: i32, b: i32) -> Rect {
        Rect { left: l, top: t, right: rr, bottom: b }
    }

    #[test]
    fn screen_and_work_area_are_in_the_monitors_own_pixels() {
        let s = shape(&[], MON, WORK, None);
        assert_eq!(s.screen, ScreenSize { width_px: 2560, height_px: 1440 });
        assert_eq!(s.work_area, Area { x: 0, y: 0, width: 2560, height: 1392 });
    }

    #[test]
    fn keeps_only_real_visible_windows() {
        let mut hidden = win(2, r(2000, 100, 2400, 500));
        hidden.visible = false;
        let mut cloaked = win(3, r(2000, 100, 2400, 500));
        cloaked.cloaked = true;
        let mut minimized = win(4, r(2000, 100, 2400, 500));
        minimized.minimized = true;
        let mut tool = win(5, r(2000, 100, 2400, 500));
        tool.tool = true;
        let mut untitled = win(6, r(2000, 100, 2400, 500));
        untitled.titled = false;
        let mut own = win(7, r(2000, 100, 2400, 500));
        own.own = true;
        let mut shell = win(8, r(1920, 0, 4480, 1440));
        shell.shell = true;
        let raw = vec![win(1, r(2000, 100, 2400, 500)), hidden, cloaked, minimized, tool, untitled, own, shell];
        let ids: Vec<String> = shape(&raw, MON, WORK, None).windows.into_iter().map(|w| w.id).collect();
        assert_eq!(ids, vec!["1".to_string()]);
    }

    #[test]
    fn rects_are_monitor_local_clipped_and_z_follows_the_os_order() {
        let raw = vec![
            win(10, r(2020, 200, 2520, 700)),
            win(11, r(100, 100, 900, 900)),   // on another monitor: dropped
            win(12, r(1800, -50, 2200, 300)), // straddles the left edge and the top
        ];
        let s = shape(&raw, MON, WORK, None);
        assert_eq!(
            s.windows,
            vec![
                FeedWindow { id: "10".into(), x: 100, y: 200, width: 500, height: 500, z: 0, maximised: false, fullscreen: false },
                FeedWindow { id: "12".into(), x: 0, y: 0, width: 280, height: 300, z: 1, maximised: false, fullscreen: false },
            ]
        );
    }

    #[test]
    fn flags_maximised_and_fullscreen() {
        let mut max = win(20, r(1912, -8, 4488, 1400));
        max.zoomed = true;
        let full = win(21, MON);
        let s = shape(&[max, full], MON, WORK, None);
        assert!(s.windows[0].maximised && !s.windows[0].fullscreen);
        assert!(s.windows[1].fullscreen && !s.windows[1].maximised);
    }

    #[test]
    fn the_foreground_app_filling_this_monitor_is_fullscreen() {
        let full = win(30, MON);
        assert!(shape(&[full.clone()], MON, WORK, Some(30)).foreground_fullscreen);
        // Not in the foreground, or a window that does not fill it: no.
        assert!(!shape(&[full], MON, WORK, Some(99)).foreground_fullscreen);
        assert!(!shape(&[win(31, r(2000, 0, 3000, 1000))], MON, WORK, Some(31)).foreground_fullscreen);
    }

    #[test]
    fn the_desktop_itself_is_never_a_fullscreen_app() {
        let mut desktop = win(40, MON);
        desktop.shell = true;
        assert!(!shape(&[desktop], MON, WORK, Some(40)).foreground_fullscreen);
    }

    #[test]
    fn a_fullscreen_game_without_a_title_still_counts() {
        let mut game = win(50, MON);
        game.titled = false;
        let s = shape(&[game], MON, WORK, Some(50));
        assert!(s.foreground_fullscreen);
        assert!(s.windows.is_empty()); // untitled: not a ledge
    }

    #[test]
    fn fullscreen_on_another_monitor_does_not_count() {
        let other = win(60, r(0, 0, 1920, 1080));
        assert!(!shape(&[other], MON, WORK, Some(60)).foreground_fullscreen);
    }

    #[test]
    fn rests_only_when_asked_to_and_fullscreen() {
        let full = shape(&[win(70, MON)], MON, WORK, Some(70));
        let calm = shape(&[], MON, WORK, None);
        assert!(should_rest(&full, true));
        assert!(!should_rest(&full, false));
        assert!(!should_rest(&calm, true));
    }
}

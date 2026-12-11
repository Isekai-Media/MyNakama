//! The OS read behind the window feed: top-level windows in z-order and the foreground window.
//! Raw user32/dwmapi calls (no new crate). One EnumWindows pass per feed tick, and the cursor's
//! position for the presenter's click-through (a plain read, no hook); nothing is hooked
//! or injected. Off Windows it returns nothing, so the feed is empty.

use crate::desktop_feed::RawWindow;

#[cfg(windows)]
mod ffi {
    pub type Hwnd = isize;
    pub type Bool = i32;

    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    pub struct WinRect {
        pub left: i32,
        pub top: i32,
        pub right: i32,
        pub bottom: i32,
    }

    pub type EnumProc = extern "system" fn(Hwnd, isize) -> Bool;

    #[repr(C)]
    #[derive(Default)]
    pub struct Point {
        pub x: i32,
        pub y: i32,
    }

    #[repr(C)]
    pub struct LastInputInfo {
        pub cb_size: u32,
        pub dw_time: u32,
    }

    #[link(name = "user32")]
    extern "system" {
        pub fn EnumWindows(callback: EnumProc, lparam: isize) -> Bool;
        pub fn IsWindowVisible(hwnd: Hwnd) -> Bool;
        pub fn IsIconic(hwnd: Hwnd) -> Bool;
        pub fn IsZoomed(hwnd: Hwnd) -> Bool;
        pub fn GetWindowRect(hwnd: Hwnd, rect: *mut WinRect) -> Bool;
        pub fn GetWindowLongPtrW(hwnd: Hwnd, index: i32) -> isize;
        pub fn SetWindowLongPtrW(hwnd: Hwnd, index: i32, new_long: isize) -> isize;
        pub fn SetWindowPos(hwnd: Hwnd, insert_after: Hwnd, x: i32, y: i32, cx: i32, cy: i32, flags: u32) -> Bool;
        pub fn GetWindowTextLengthW(hwnd: Hwnd) -> i32;
        pub fn GetClassNameW(hwnd: Hwnd, name: *mut u16, max: i32) -> i32;
        pub fn GetWindowThreadProcessId(hwnd: Hwnd, pid: *mut u32) -> u32;
        pub fn GetForegroundWindow() -> Hwnd;
        pub fn GetLastInputInfo(info: *mut LastInputInfo) -> Bool;
        pub fn GetTickCount() -> u32;
        pub fn GetCursorPos(point: *mut Point) -> Bool;
    }

    #[link(name = "kernel32")]
    extern "system" {
        pub fn OpenProcess(access: u32, inherit: Bool, pid: u32) -> isize;
        pub fn QueryFullProcessImageNameW(process: isize, flags: u32, name: *mut u16, size: *mut u32) -> Bool;
        pub fn CloseHandle(handle: isize) -> Bool;
    }

    #[link(name = "dwmapi")]
    extern "system" {
        pub fn DwmGetWindowAttribute(hwnd: Hwnd, attribute: u32, value: *mut core::ffi::c_void, size: u32) -> i32;
    }
}

#[cfg(windows)]
mod read {
    use super::ffi::*;
    use crate::desktop_feed::{RawWindow, Rect};

    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TRANSPARENT: isize = 0x0000_0020;
    const WS_EX_TOOLWINDOW: isize = 0x80;
    const WS_EX_LAYERED: isize = 0x0008_0000;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;
    const DWMWA_CLOAKED: u32 = 14;
    const CLASS_NAME_MAX: usize = 64;
    /// The desktop and the taskbars: never a window the companion stands on or steps aside for.
    const SHELL_CLASSES: [&str; 4] = ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"];

    extern "system" fn collect(hwnd: Hwnd, lparam: isize) -> Bool {
        // SAFETY: lparam is the &mut Vec passed by `top_level`, alive for the whole EnumWindows call.
        let out = unsafe { &mut *(lparam as *mut Vec<Hwnd>) };
        out.push(hwnd);
        1
    }

    fn top_level() -> Vec<Hwnd> {
        let mut out: Vec<Hwnd> = Vec::with_capacity(256);
        // SAFETY: the callback only pushes into `out`, which outlives the call.
        unsafe { EnumWindows(collect, &mut out as *mut Vec<Hwnd> as isize) };
        out
    }

    fn class_name(hwnd: Hwnd) -> String {
        let mut buf = [0u16; CLASS_NAME_MAX];
        // SAFETY: the buffer length is passed; the OS writes at most that many units.
        let n = unsafe { GetClassNameW(hwnd, buf.as_mut_ptr(), CLASS_NAME_MAX as i32) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    /// The visible frame (DWM's extended bounds, without the invisible resize border), or the
    /// window rect when DWM cannot say.
    fn frame(hwnd: Hwnd) -> Rect {
        let mut r = WinRect::default();
        // SAFETY: r is a valid RECT-sized buffer for the duration of each call.
        let ok = unsafe {
            DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &mut r as *mut WinRect as *mut _, std::mem::size_of::<WinRect>() as u32)
        } == 0;
        if !ok {
            unsafe { GetWindowRect(hwnd, &mut r) };
        }
        Rect { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }

    fn cloaked(hwnd: Hwnd) -> bool {
        let mut value: u32 = 0;
        // SAFETY: value is a u32 buffer of the size passed.
        let ok = unsafe {
            DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut value as *mut u32 as *mut _, std::mem::size_of::<u32>() as u32)
        } == 0;
        ok && value != 0
    }

    pub fn windows(own_pid: u32) -> Vec<RawWindow> {
        top_level()
            .into_iter()
            .map(|hwnd| {
                // SAFETY: plain queries on a window handle the OS just enumerated; a handle that
                // closed meanwhile simply answers false/0.
                unsafe {
                    if IsWindowVisible(hwnd) == 0 {
                        return RawWindow {
                            id: hwnd,
                            rect: Rect { left: 0, top: 0, right: 0, bottom: 0 },
                            visible: false,
                            cloaked: false,
                            minimized: false,
                            zoomed: false,
                            tool: false,
                            titled: false,
                            own: false,
                            shell: false,
                        };
                    }
                    let mut pid = 0u32;
                    GetWindowThreadProcessId(hwnd, &mut pid);
                    let own = pid == own_pid;
                    let minimized = IsIconic(hwnd) != 0;
                    let cloaked = !own && !minimized && cloaked(hwnd);
                    let active = !own && !minimized && !cloaked;
                    RawWindow {
                        id: hwnd,
                        rect: if active { frame(hwnd) } else { Rect { left: 0, top: 0, right: 0, bottom: 0 } },
                        visible: true,
                        cloaked,
                        minimized,
                        zoomed: active && IsZoomed(hwnd) != 0,
                        tool: active && (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOOLWINDOW != 0),
                        titled: active && GetWindowTextLengthW(hwnd) > 0,
                        own,
                        shell: active && SHELL_CLASSES.contains(&class_name(hwnd).as_str()),
                    }
                }
            })
            .collect()
    }

    /// Atomically move and resize an overlay window in a single SetWindowPos call (avoids
    /// intermediate geometry frames between separate position and size calls).
    pub fn place_overlay(hwnd: Hwnd, left: i32, top: i32, width: i32, height: i32) -> bool {
        // SAFETY: plain SetWindowPos on our own window handle with no z-order or activation change.
        unsafe { SetWindowPos(hwnd, 0, left, top, width, height, SWP_NOZORDER | SWP_NOACTIVATE) != 0 }
    }

    /// Flip ONLY WS_EX_TRANSPARENT when WS_EX_LAYERED is already active on the overlay window.
    /// Avoiding WS_EX_LAYERED removal prevents DWM from switching redirection modes (which flashes
    /// transparent WebView2 overlays when hovering over/off the companion). Returns false if
    /// WS_EX_LAYERED is not set so the caller can fall back to Tauri's own helper.
    pub fn set_click_through(hwnd: Hwnd, through: bool) -> bool {
        // SAFETY: reads and updates only the WS_EX_TRANSPARENT bit on our own window handle.
        unsafe {
            let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            if style & WS_EX_LAYERED == 0 {
                return false;
            }
            let next = if through { style | WS_EX_TRANSPARENT } else { style & !WS_EX_TRANSPARENT };
            if next != style {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
            }
            true
        }
    }

    /// Milliseconds since the last keyboard or mouse input anywhere on this session (a count only).
    pub fn idle_ms() -> Option<u64> {
        let mut info = LastInputInfo { cb_size: std::mem::size_of::<LastInputInfo>() as u32, dw_time: 0 };
        // SAFETY: info is a correctly sized LASTINPUTINFO; the tick counter wraps, hence wrapping_sub.
        let ok = unsafe { GetLastInputInfo(&mut info) } != 0;
        ok.then(|| u64::from(unsafe { GetTickCount() }.wrapping_sub(info.dw_time)))
    }

    /// The cursor in physical screen pixels (the process is per-monitor DPI aware).
    pub fn cursor() -> Option<(i32, i32)> {
        let mut p = Point::default();
        // SAFETY: p is a correctly laid out POINT; 0 means the read failed (e.g. a secure desktop).
        let ok = unsafe { GetCursorPos(&mut p) } != 0;
        ok.then_some((p.x, p.y))
    }

    pub fn foreground() -> Option<Hwnd> {
        // SAFETY: no arguments; 0 means none.
        let h = unsafe { GetForegroundWindow() };
        (h != 0).then_some(h)
    }

    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const IMAGE_PATH_MAX: usize = 1024;

    /// The foreground process's image path, for classifying its kind here in the shell (the path
    /// itself is never sent anywhere). Read-only, the least process right there is.
    pub fn foreground_image() -> Option<String> {
        let hwnd = foreground()?;
        let mut pid = 0u32;
        // SAFETY: a plain query on a live (or just-closed, then 0) window handle.
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        if pid == 0 {
            return None;
        }
        // SAFETY: the handle is checked, used for one query, and always closed.
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process == 0 {
                return None;
            }
            let mut buf = [0u16; IMAGE_PATH_MAX];
            let mut len = IMAGE_PATH_MAX as u32;
            let ok = QueryFullProcessImageNameW(process, 0, buf.as_mut_ptr(), &mut len) != 0;
            CloseHandle(process);
            ok.then(|| String::from_utf16_lossy(&buf[..len as usize]))
        }
    }
}

/// Every top-level window, topmost first.
pub fn windows() -> Vec<RawWindow> {
    #[cfg(windows)]
    return read::windows(std::process::id());
    #[cfg(not(windows))]
    return Vec::new();
}

/// Milliseconds since the last keyboard or mouse input (the stretch reminder's only input).
pub fn idle_ms() -> Option<u64> {
    #[cfg(windows)]
    return read::idle_ms();
    #[cfg(not(windows))]
    return None;
}

/// The cursor in physical screen pixels (the presenter's click-through watch).
pub fn cursor() -> Option<(i32, i32)> {
    #[cfg(windows)]
    return read::cursor();
    #[cfg(not(windows))]
    return None;
}

pub fn foreground() -> Option<isize> {
    #[cfg(windows)]
    return read::foreground();
    #[cfg(not(windows))]
    return None;
}

/// The foreground app's image path (classified in the shell; never sent).
pub fn foreground_image() -> Option<String> {
    #[cfg(windows)]
    return read::foreground_image();
    #[cfg(not(windows))]
    return None;
}

/// Atomically position and size an overlay window in one Win32 call; returns false off Windows.
pub fn place_overlay(hwnd: isize, left: i32, top: i32, width: i32, height: i32) -> bool {
    #[cfg(windows)]
    return read::place_overlay(hwnd, left, top, width, height);
    #[cfg(not(windows))]
    {
        let _ = (hwnd, left, top, width, height);
        false
    }
}

/// Toggle WS_EX_TRANSPARENT without removing WS_EX_LAYERED; returns false to fall back to Tauri.
pub fn set_click_through(hwnd: isize, through: bool) -> bool {
    #[cfg(windows)]
    return read::set_click_through(hwnd, through);
    #[cfg(not(windows))]
    {
        let _ = (hwnd, through);
        false
    }
}


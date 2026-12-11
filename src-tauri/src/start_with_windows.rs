//! Start with Windows (Settings → General → About and privacy): one per-user Run value that the user turns on
//! and off, never written on its own. Raw advapi32 calls (no new crate), the `win32.rs` pattern, behind the
//! `RunKey` trait so every test runs against an in-memory key and never the real HKCU.
//! A developer build never opens the real key: it would register `target\debug`, so it refuses and says why.
//! On a Windows start Nakama opens as on a normal launch. The uninstaller removes the value (nsis/hooks.nsh).

use serde::Serialize;
use std::path::Path;

/// The per-user Run key under HKCU (no admin, matching the per-user installer).
pub const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// The value Nakama owns in it; the uninstaller deletes the same name.
pub const VALUE_NAME: &str = "Nakama";
/// What the row says when this build may not register.
pub const DEV_BUILD: &str = "A developer build never adds itself to Windows start. The installed app can.";
#[cfg(not(windows))]
pub const NOT_WINDOWS: &str = "Starting with the computer is only on Windows.";

/// One registry key's values, the seam the tests fake.
pub trait RunKey {
    fn get(&self, name: &str) -> Option<String>;
    fn set(&self, name: &str, data: &str) -> Result<(), String>;
    /// Deleting a value that is not there is not an error.
    fn delete(&self, name: &str) -> Result<(), String>;
}

/// What the Settings row shows: on or off, and whether this build may change it (with the reason when not).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartState {
    pub on: bool,
    pub allowed: bool,
    pub reason: Option<String>,
}

/// The line Windows runs at sign-in: the installed exe, quoted (its folder may hold spaces).
pub fn run_line(exe: &Path) -> String {
    format!("\"{}\"", exe.display())
}

/// Read the state. No key (a dev build, or not Windows) reads as off and not changeable.
pub fn read(key: Option<&dyn RunKey>, refusal: &str) -> StartState {
    match key {
        Some(k) => StartState { on: k.get(VALUE_NAME).is_some(), allowed: true, reason: None },
        None => StartState { on: false, allowed: false, reason: Some(refusal.to_string()) },
    }
}

/// The user's choice: on writes the Run value, off removes it. With no key, nothing is touched.
pub fn apply(key: Option<&dyn RunKey>, refusal: &str, on: bool, exe: &Path) -> Result<StartState, String> {
    let Some(k) = key else { return Err(refusal.to_string()) };
    if on {
        k.set(VALUE_NAME, &run_line(exe))?;
    } else {
        k.delete(VALUE_NAME)?;
    }
    Ok(read(Some(k), refusal))
}

/// The real key, only in a release build on Windows; otherwise none, and why.
fn live() -> (Option<Box<dyn RunKey>>, &'static str) {
    if cfg!(debug_assertions) {
        return (None, DEV_BUILD);
    }
    #[cfg(windows)]
    {
        (Some(Box::new(os::HkcuRun)), DEV_BUILD)
    }
    #[cfg(not(windows))]
    {
        (None, NOT_WINDOWS)
    }
}

#[tauri::command]
pub fn start_with_windows_get() -> StartState {
    let (key, refusal) = live();
    read(key.as_deref(), refusal)
}

#[tauri::command]
pub fn start_with_windows_set(on: bool) -> Result<StartState, String> {
    let (key, refusal) = live();
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    apply(key.as_deref(), refusal, on, &exe)
}

#[cfg(windows)]
mod os {
    use super::{RunKey, RUN_KEY};
    use std::ffi::c_void;
    use std::ptr::null_mut;

    type Hkey = isize;
    const HKEY_CURRENT_USER: Hkey = 0x8000_0001u32 as i32 as isize;
    const REG_SZ: u32 = 1;
    const RRF_RT_REG_SZ: u32 = 0x0000_0002;
    const ERROR_SUCCESS: i32 = 0;
    const ERROR_FILE_NOT_FOUND: i32 = 2;

    #[link(name = "advapi32")]
    extern "system" {
        fn RegGetValueW(key: Hkey, sub: *const u16, value: *const u16, flags: u32, kind: *mut u32, data: *mut c_void, size: *mut u32) -> i32;
        fn RegSetKeyValueW(key: Hkey, sub: *const u16, value: *const u16, kind: u32, data: *const c_void, size: u32) -> i32;
        fn RegDeleteKeyValueW(key: Hkey, sub: *const u16, value: *const u16) -> i32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// HKCU\Software\Microsoft\Windows\CurrentVersion\Run.
    pub struct HkcuRun;

    impl RunKey for HkcuRun {
        fn get(&self, name: &str) -> Option<String> {
            let (sub, value) = (wide(RUN_KEY), wide(name));
            let mut size = 0u32;
            // SAFETY: valid NUL-terminated strings; a null buffer asks for the size only.
            let status = unsafe { RegGetValueW(HKEY_CURRENT_USER, sub.as_ptr(), value.as_ptr(), RRF_RT_REG_SZ, null_mut(), null_mut(), &mut size) };
            if status != ERROR_SUCCESS {
                return None;
            }
            let mut buf = vec![0u16; (size as usize).div_ceil(2)];
            let mut bytes = (buf.len() * 2) as u32;
            // SAFETY: the buffer holds `bytes` bytes.
            let status = unsafe { RegGetValueW(HKEY_CURRENT_USER, sub.as_ptr(), value.as_ptr(), RRF_RT_REG_SZ, null_mut(), buf.as_mut_ptr().cast(), &mut bytes) };
            if status != ERROR_SUCCESS {
                return None;
            }
            let text = String::from_utf16_lossy(&buf);
            Some(text.trim_end_matches('\0').to_string())
        }

        fn set(&self, name: &str, data: &str) -> Result<(), String> {
            let (sub, value, data) = (wide(RUN_KEY), wide(name), wide(data));
            // SAFETY: valid strings; `data` is REG_SZ with its NUL, its size in bytes.
            let status = unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, sub.as_ptr(), value.as_ptr(), REG_SZ, data.as_ptr().cast(), (data.len() * 2) as u32) };
            if status == ERROR_SUCCESS { Ok(()) } else { Err(format!("Windows would not add Nakama to start (error {status}).")) }
        }

        fn delete(&self, name: &str) -> Result<(), String> {
            let (sub, value) = (wide(RUN_KEY), wide(name));
            // SAFETY: valid NUL-terminated strings.
            let status = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, sub.as_ptr(), value.as_ptr()) };
            match status {
                ERROR_SUCCESS | ERROR_FILE_NOT_FOUND => Ok(()),
                _ => Err(format!("Windows would not take Nakama off start (error {status}).")),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::path::PathBuf;

    /// The in-memory Run key every test uses; the real HKCU is never opened.
    #[derive(Default)]
    struct FakeKey(RefCell<HashMap<String, String>>);

    impl RunKey for FakeKey {
        fn get(&self, name: &str) -> Option<String> {
            self.0.borrow().get(name).cloned()
        }
        fn set(&self, name: &str, data: &str) -> Result<(), String> {
            self.0.borrow_mut().insert(name.into(), data.into());
            Ok(())
        }
        fn delete(&self, name: &str) -> Result<(), String> {
            self.0.borrow_mut().remove(name);
            Ok(())
        }
    }

    fn exe() -> PathBuf {
        PathBuf::from(r"C:\Users\someone\AppData\Local\Nakama\nakama.exe")
    }

    #[test]
    fn turning_it_on_registers_nakama_and_turning_it_off_removes_it() {
        let key = FakeKey::default();
        assert_eq!(read(Some(&key), DEV_BUILD), StartState { on: false, allowed: true, reason: None }, "off until the user turns it on");
        let on = apply(Some(&key), DEV_BUILD, true, &exe()).unwrap();
        assert!(on.on);
        assert_eq!(key.get(VALUE_NAME).as_deref(), Some(r#""C:\Users\someone\AppData\Local\Nakama\nakama.exe""#));
        assert_eq!(key.0.borrow().len(), 1, "one value, nothing else");
        let off = apply(Some(&key), DEV_BUILD, false, &exe()).unwrap();
        assert!(!off.on);
        assert!(key.0.borrow().is_empty());
        // Off again is quiet, and on twice keeps one value.
        assert!(apply(Some(&key), DEV_BUILD, false, &exe()).is_ok());
        apply(Some(&key), DEV_BUILD, true, &exe()).unwrap();
        apply(Some(&key), DEV_BUILD, true, &exe()).unwrap();
        assert_eq!(key.0.borrow().len(), 1);
    }

    #[test]
    fn turning_it_off_leaves_other_programs_start_entries_alone() {
        let key = FakeKey::default();
        key.set("OneDrive", "\"C:\\OneDrive.exe\" /background").unwrap();
        apply(Some(&key), DEV_BUILD, true, &exe()).unwrap();
        apply(Some(&key), DEV_BUILD, false, &exe()).unwrap();
        assert_eq!(key.get("OneDrive").as_deref(), Some("\"C:\\OneDrive.exe\" /background"));
    }

    #[test]
    fn a_dev_build_never_opens_the_real_key_and_says_why() {
        // cargo test is a debug build: the commands get no key at all, so a test can never reach HKCU.
        assert!(cfg!(debug_assertions));
        let (key, refusal) = live();
        assert!(key.is_none());
        assert_eq!(refusal, DEV_BUILD, "the dev refusal comes before the OS check");
        assert_eq!(start_with_windows_get(), StartState { on: false, allowed: false, reason: Some(refusal.to_string()) });
        assert_eq!(start_with_windows_set(true), Err(refusal.to_string()));
        assert_eq!(start_with_windows_set(false), Err(refusal.to_string()));
    }

    #[test]
    fn the_raw_calls_live_only_in_the_os_module() {
        let source = include_str!("start_with_windows.rs");
        let before_tests = source.split("#[cfg(test)]").next().unwrap();
        let os = before_tests.split("mod os {").nth(1).unwrap();
        for call in ["RegSetKeyValueW(", "RegDeleteKeyValueW(", "RegGetValueW("] {
            assert_eq!(before_tests.matches(call).count(), os.matches(call).count(), "{call}");
        }
        assert!(before_tests.contains("if cfg!(debug_assertions) {\n        return (None, DEV_BUILD);"), "the dev refusal comes first");
    }
}

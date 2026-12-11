use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::{env, fs, io};

/// tauri.conf.json's `bundle.resources`: a folder relative to this crate, and the folder it becomes beside the app.
/// scripts/build/build-installer.test.mjs checks the two lists agree.
const RESOURCE_DIRS: &[(&str, &str)] = &[("../build/desktop/", "daemon/")];

fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "daemon_url",
            "daemon_owner",
            "sign_moderation",
            "panel_token",
            "list_monitors",
            "presenter_snapshot",
            "presenter_cursor",
            "presenter_click_through",
            "presenter_talk",
            "presenter_talk_anchor",
            "presenter_menu_send",
            "presenter_menu_can_send",
            "open_stage_preview",
            "open_chat_widget",
            "start_with_windows_get",
            "start_with_windows_set",
            "talk_send",
            "talk_toggle",
            "talk_open",
            "talk_close",
            "talk_can_send",
            "update_check",
            "update_install",
        ]),
    ))
    .expect("failed to build Nakama app permissions");
    copy_resources_beside_app().expect("failed to copy the bundle resources beside the app");
}

/// tauri-build copies the resources to the folder three levels above OUT_DIR. That is the profile folder
/// (where the app is built) only in cargo's legacy build-dir layout, `<profile>/build/<pkg>-<hash>/out`.
/// In the current layout, `<profile>/build/<pkg>/<hash>/out`, its copy lands in `<profile>/build`, so the
/// resources are copied to the profile folder here: the parent of the nearest `build` folder above OUT_DIR.
fn copy_resources_beside_app() -> io::Result<()> {
    let out_dir =
        PathBuf::from(env::var_os("OUT_DIR").expect("cargo sets OUT_DIR for build scripts"));
    let Some(profile) = profile_dir(&out_dir) else {
        return Ok(());
    };
    if out_dir.ancestors().nth(3) == Some(profile) {
        return Ok(());
    }
    for (source, dest) in RESOURCE_DIRS {
        copy_dir(Path::new(source), &profile.join(dest))?;
    }
    Ok(())
}

fn profile_dir(out_dir: &Path) -> Option<&Path> {
    out_dir
        .ancestors()
        .find(|dir| dir.file_name() == Some(OsStr::new("build")))
        .and_then(Path::parent)
}

fn copy_dir(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

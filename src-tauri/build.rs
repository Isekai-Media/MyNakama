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
        ]),
    ))
    .expect("failed to build Nakama app permissions");
}

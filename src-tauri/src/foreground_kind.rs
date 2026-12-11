//! The foreground app's coarse kind, for the companion's presence: game, browser, editor, video or
//! other. Classified here from the foreground process's image path, which never leaves the shell:
//! only the kind is posted (never a window title, never the path). The tables are data, so a new
//! app is one line.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ForegroundKind {
    Game,
    Browser,
    Editor,
    Video,
    Other,
}

impl ForegroundKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ForegroundKind::Game => "game",
            ForegroundKind::Browser => "browser",
            ForegroundKind::Editor => "editor",
            ForegroundKind::Video => "video",
            ForegroundKind::Other => "other",
        }
    }
}

/// Folders the game stores install into: anything run from one is a game.
const GAME_FOLDERS: &[&str] = &[
    "\\steamapps\\common\\",
    "\\epic games\\",
    "\\riot games\\",
    "\\gog galaxy\\games\\",
    "\\gog games\\",
    "\\xboxgames\\",
    "\\ubisoft game launcher\\games\\",
    "\\ea games\\",
];

const BROWSERS: &[&str] = &[
    "chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe", "opera_gx.exe", "vivaldi.exe", "arc.exe",
    "librewolf.exe", "waterfox.exe", "zen.exe",
];

/// Where work gets written: code and text editors, terminals and office apps.
const EDITORS: &[&str] = &[
    "code.exe", "cursor.exe", "windsurf.exe", "devenv.exe", "idea64.exe", "pycharm64.exe", "webstorm64.exe", "rider64.exe",
    "clion64.exe", "goland64.exe", "phpstorm64.exe", "rustrover64.exe", "sublime_text.exe", "notepad++.exe", "notepad.exe",
    "zed.exe", "obsidian.exe", "windowsterminal.exe", "wt.exe", "winword.exe", "excel.exe", "powerpnt.exe",
];

const VIDEO_PLAYERS: &[&str] = &[
    "vlc.exe", "mpv.exe", "mpc-hc.exe", "mpc-hc64.exe", "mpc-be64.exe", "potplayer.exe", "potplayermini64.exe",
    "wmplayer.exe", "video.ui.exe", "plex.exe", "kodi.exe",
];

/// The kind of the app whose image path this is (any slash style, any case).
pub fn classify(image_path: &str) -> ForegroundKind {
    let path = image_path.to_ascii_lowercase().replace('/', "\\");
    if GAME_FOLDERS.iter().any(|folder| path.contains(folder)) {
        return ForegroundKind::Game;
    }
    let exe = path.rsplit('\\').next().unwrap_or("");
    if BROWSERS.contains(&exe) {
        ForegroundKind::Browser
    } else if EDITORS.contains(&exe) {
        ForegroundKind::Editor
    } else if VIDEO_PLAYERS.contains(&exe) {
        ForegroundKind::Video
    } else {
        ForegroundKind::Other
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn games_by_their_store_folder() {
        assert_eq!(classify(r"D:\SteamLibrary\steamapps\common\Hades II\Hades2.exe"), ForegroundKind::Game);
        assert_eq!(classify(r"C:\Program Files\Epic Games\Fortnite\FortniteClient-Win64-Shipping.exe"), ForegroundKind::Game);
        assert_eq!(classify("C:/XboxGames/Starfield/Content/Starfield.exe"), ForegroundKind::Game);
        // The store's own client is not a game.
        assert_eq!(classify(r"C:\Program Files (x86)\Steam\steam.exe"), ForegroundKind::Other);
    }

    #[test]
    fn browsers_editors_and_players_by_their_exe() {
        assert_eq!(classify(r"C:\Program Files\Google\Chrome\Application\chrome.exe"), ForegroundKind::Browser);
        assert_eq!(classify(r"C:\Users\x\AppData\Local\Programs\Microsoft VS Code\Code.exe"), ForegroundKind::Editor);
        assert_eq!(classify(r"C:\Program Files\VideoLAN\VLC\vlc.exe"), ForegroundKind::Video);
        assert_eq!(classify(r"C:\Program Files\obs-studio\bin\64bit\obs64.exe"), ForegroundKind::Other);
        assert_eq!(classify(""), ForegroundKind::Other);
    }

    #[test]
    fn the_kind_is_one_coarse_word() {
        let all = [ForegroundKind::Game, ForegroundKind::Browser, ForegroundKind::Editor, ForegroundKind::Video, ForegroundKind::Other];
        assert_eq!(all.map(|k| k.as_str()), ["game", "browser", "editor", "video", "other"]);
    }
}

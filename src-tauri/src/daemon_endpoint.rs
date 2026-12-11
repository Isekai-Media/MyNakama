use std::{fs, path::PathBuf};

pub const DEFAULT_DAEMON_PORT: u16 = 3737;
pub const LOOPBACK_HOST: &str = "127.0.0.1";

pub fn data_dir() -> Result<PathBuf, String> {
    if let Some(path) = std::env::var_os("NAKAMA_DATA_DIR") {
        return Ok(PathBuf::from(path));
    }
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(|home| PathBuf::from(home).join(".nakama"))
        .ok_or_else(|| "Cannot resolve the Nakama data directory".into())
}

pub fn configured_port() -> Result<u16, String> {
    match fs::read(data_dir()?.join("settings.json")) {
        Ok(bytes) => {
            let settings: serde_json::Value =
                serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
            let port = settings
                .get("port")
                .and_then(|v| v.as_u64())
                .unwrap_or(DEFAULT_DAEMON_PORT as u64);
            u16::try_from(port)
                .ok()
                .filter(|p| *p > 0)
                .ok_or_else(|| "Invalid daemon port in settings".into())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(DEFAULT_DAEMON_PORT),
        Err(e) => Err(e.to_string()),
    }
}

pub fn url() -> Result<String, String> {
    if let Ok(url) = std::env::var("NAKAMA_DAEMON_URL") {
        return Ok(url);
    }
    let port = match std::env::var("NAKAMA_DAEMON_PORT") {
        Ok(value) => value.parse::<u16>().map_err(|e| e.to_string())?,
        Err(_) => configured_port()?,
    };
    Ok(format!("http://{LOOPBACK_HOST}:{port}"))
}

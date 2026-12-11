use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::OnceLock;
use std::time::Duration;

/// Short, so a hung daemon can never freeze a tray click.
const CONNECT_TIMEOUT: Duration = Duration::from_millis(500);
const IO_TIMEOUT: Duration = Duration::from_millis(1500);
/// The panel proof's header: the shell's own calls (the tray's profile, the load steps,
/// the presenter's reads and activity) are the desk's, so they carry this launch's token as the window does.
const PANEL_HEADER: &str = "x-nakama-panel";
static PANEL_TOKEN: OnceLock<String> = OnceLock::new();

/// Set once, when this launch owns a running daemon. An attached or absent daemon leaves it unset: no header.
pub fn carry_panel_token(token: String) {
    let _ = PANEL_TOKEN.set(token);
}

/// Whether this launch's own calls carry the panel proof: false for an attached or absent daemon. Says yes or no and
/// nothing more: the token itself never leaves this module except as the header.
pub fn holds_panel_token() -> bool {
    PANEL_TOKEN.get().is_some()
}

/// One loopback HTTP/1.1 request with a JSON body; returns (status, body). Raw TCP, so the shell
/// pulls in no HTTP client crate. The daemon answers with a Content-Length and closes.
pub fn request(
    daemon_url: &str,
    method: &str,
    path: &str,
    json: Option<&str>,
) -> Result<(u16, String), String> {
    send(daemon_url, method, path, json, PANEL_TOKEN.get().map(String::as_str), IO_TIMEOUT)
}

/// The same request with a longer read and write wait, for a call the daemon answers only once a turn is over (the
/// talk box's sentence: the Brain's whole answer). Still one attempt: a timeout is an error, never a second send.
pub fn request_long(
    daemon_url: &str,
    method: &str,
    path: &str,
    json: Option<&str>,
    io_timeout: Duration,
) -> Result<(u16, String), String> {
    send(daemon_url, method, path, json, PANEL_TOKEN.get().map(String::as_str), io_timeout)
}

fn send(
    daemon_url: &str,
    method: &str,
    path: &str,
    json: Option<&str>,
    panel: Option<&str>,
    io_timeout: Duration,
) -> Result<(u16, String), String> {
    let addr = host_port(daemon_url)?;
    let socket = addr
        .parse()
        .map_err(|e| format!("bad daemon address {addr}: {e}"))?;
    let mut stream = TcpStream::connect_timeout(&socket, CONNECT_TIMEOUT)
        .map_err(|e| format!("connect {addr} failed: {e}"))?;
    let _ = stream.set_read_timeout(Some(io_timeout));
    let _ = stream.set_write_timeout(Some(io_timeout));

    let body = json.unwrap_or("");
    let content_type = if json.is_some() {
        "Content-Type: application/json\r\n"
    } else {
        ""
    };
    let panel = panel.map(|token| format!("{PANEL_HEADER}: {token}\r\n")).unwrap_or_default();
    // Head and body in one write: one segment on loopback.
    let message = format!(
        "{method} {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n{content_type}{panel}Content-Length: {}\r\n\r\n{body}",
        body.len()
    );
    stream
        .write_all(message.as_bytes())
        .map_err(|e| format!("write failed: {e}"))?;

    let mut raw = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => raw.extend_from_slice(&chunk[..n]),
            Err(_) if !raw.is_empty() => break,
            Err(e) => return Err(format!("read failed: {e}")),
        }
    }
    parse_response(&String::from_utf8_lossy(&raw))
}

fn host_port(url: &str) -> Result<String, String> {
    let stripped = url
        .strip_prefix("http://")
        .ok_or_else(|| format!("daemon url must be http://: {url}"))?;
    let host_port = stripped.split('/').next().unwrap_or(stripped);
    if host_port.contains(':') {
        Ok(host_port.to_string())
    } else {
        Err(format!("daemon url has no port: {url}"))
    }
}

fn parse_response(raw: &str) -> Result<(u16, String), String> {
    let (head, body) = raw
        .split_once("\r\n\r\n")
        .ok_or_else(|| "incomplete HTTP response".to_string())?;
    let status = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or_else(|| "no HTTP status line".to_string())?;
    Ok((status, body.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread;

    #[test]
    fn sends_the_json_body_and_returns_status_and_body() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            // Read until the whole request (head + the announced body) is in.
            let expected = "{\"profile\":\"desktop\"}";
            let mut seen = String::new();
            let mut buf = [0u8; 1024];
            while !seen.ends_with(expected) {
                let n = socket.read(&mut buf).unwrap();
                if n == 0 {
                    break;
                }
                seen.push_str(&String::from_utf8_lossy(&buf[..n]));
            }
            let reply = "{\"profile\":\"desktop\"}";
            write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{reply}",
                reply.len()
            )
            .unwrap();
            seen
        });
        let (status, body) =
            request(&url, "PUT", "/api/profile", Some("{\"profile\":\"desktop\"}")).unwrap();
        let seen = server.join().unwrap();
        assert_eq!(status, 200);
        assert_eq!(body, "{\"profile\":\"desktop\"}");
        assert!(seen.starts_with("PUT /api/profile HTTP/1.1\r\n"));
        assert!(seen.contains("Content-Type: application/json\r\n"));
        assert!(seen.ends_with("\r\n\r\n{\"profile\":\"desktop\"}"));
    }

    /// One request's head, as a loopback server saw it.
    fn head_sent(panel: Option<&str>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut seen = String::new();
            let mut buf = [0u8; 1024];
            while !seen.contains("\r\n\r\n") {
                let n = socket.read(&mut buf).unwrap();
                if n == 0 {
                    break;
                }
                seen.push_str(&String::from_utf8_lossy(&buf[..n]));
            }
            write!(socket, "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n").unwrap();
            seen
        });
        send(&url, "GET", "/api/profile", None, panel, IO_TIMEOUT).unwrap();
        server.join().unwrap()
    }

    #[test]
    fn the_panel_token_rides_only_when_this_launch_holds_one() {
        let token = "8a46b965333ed0d6edbc071c73c4821e9040d9238a570bfd42b12c754d472710";
        let with = head_sent(Some(token));
        assert!(with.contains(&format!("\r\nx-nakama-panel: {token}\r\n")), "{with}");
        let without = head_sent(None);
        assert!(!without.to_ascii_lowercase().contains("x-nakama-panel"), "{without}");
    }

    #[test]
    fn refuses_a_url_without_a_port_or_scheme() {
        assert!(host_port("http://127.0.0.1").is_err());
        assert!(host_port("https://127.0.0.1:3737").is_err());
        assert_eq!(host_port("http://127.0.0.1:3737/x").unwrap(), "127.0.0.1:3737");
    }

    #[test]
    fn parses_the_status_line() {
        assert_eq!(
            parse_response("HTTP/1.1 400 Bad Request\r\nX: y\r\n\r\n{}").unwrap(),
            (400, "{}".to_string())
        );
        assert!(parse_response("garbage").is_err());
    }
}

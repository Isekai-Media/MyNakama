use super::*;
use std::{
    io::{Read, Write},
    path::PathBuf,
    process::Stdio,
};

#[test]
fn moderation_signer_rust_proof_reaches_real_gate_and_tamper_is_refused() {
    let script = r#"
        import { createInterface } from 'node:readline';
        import { spawnSync } from 'node:child_process';
        import { takeModerationSecret } from './src/security/moderation/secret.ts';
        import { createModerationGate } from './src/security/moderation/gate.ts';
        const secret = takeModerationSecret(process.env);
        const timer = setTimeout(() => process.exit(2), 5000);
        const child = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(Object.hasOwn(process.env,"NAKAMA_MODERATION_SECRET")))'], {encoding:'utf8',timeout:2000});
        let calls = 0;
        const gate = createModerationGate({secret, execute: async () => { calls++; return {ok:true}; }, log: () => {}});
        createInterface({input:process.stdin}).once('line', async line => {
            const call = JSON.parse(line);
            const tampered = await gate.handle({...call,request:{...call.request,targetName:'spambot8'}});
            const accepted = await gate.handle(call);
            const replay = await gate.handle(call);
            process.stdout.write(JSON.stringify({accepted:accepted.ok,tampered:tampered.reason,replay:replay.reason,calls,childClean:child.status===0&&child.stdout==='false'}));
            clearTimeout(timer); process.exit(0);
        });
    "#;
    let signer = ModerationSigner::new().unwrap();
    let mut command = Command::new("node");
    command
        .current_dir(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../packages/daemon"))
        // The daemon's source imports the contracts package, which is read from its source under this condition.
        .args(["--conditions", "nakama-source", "--import", "tsx", "--input-type=module", "-e", script])
        .env("NODE_ENV", "production")
        .env("NAKAMA_LOG_FILE", "off")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    signer.handoff(&mut command);
    let mut child = command.spawn().unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut output = child.stdout.take().unwrap();
    let ownership = DaemonOwnership::default();
    ownership.take(child).unwrap();
    let request = json!({"action":"timeout","platform":"twitch","targetId":"1001","targetName":"spambot9","durationSec":600,"reason":"quote \" slash \\ newline\n emoji 🐉 café"});
    let signed = signer.sign_for("main", &ownership, &request).unwrap();
    writeln!(input, "{}", json!({"request":request,"proof":signed})).unwrap();
    let mut result = String::new();
    output.read_to_string(&mut result).unwrap();
    ownership.close("").unwrap();
    assert!(
        result
            == r#"{"accepted":true,"tampered":"bad_signature","replay":"replayed","calls":1,"childClean":true}"#,
        "cross-language gate/child-environment proof failed (output suppressed)"
    );
}

/// Explicit scratch boot only, after daemon tsc has emitted dist. No native window or platform action.
#[test]
#[ignore = "requires a free scratch port 3746 and the isolated daemon build"]
fn moderation_signer_real_daemon_boot() {
    use std::{
        fs,
        net::{TcpListener, TcpStream},
        thread,
        time::{Duration, Instant},
    };
    const PORT: u16 = 3746;
    let port_check = TcpListener::bind(("127.0.0.1", PORT))
        .expect("scratch port is occupied; do not touch its owner");
    drop(port_check);
    let dir = std::env::temp_dir()
        .join("nakama-m2c")
        .join(format!("boot-{}", std::process::id()));
    let data = dir.join("data");
    let library = dir.join("library");
    for path in [&data, &library] {
        fs::create_dir_all(path).unwrap();
    }
    // Only fixture settings, never user settings. No credentials; null profile starts no connector.
    fs::write(
        data.join("settings.json"),
        serde_json::to_vec(&json!({
            "host":"127.0.0.1", "port":PORT, "profile":null,
            "streamerBot":{"url":"ws://127.0.0.1:1/","password":""}
        }))
        .unwrap(),
    )
    .unwrap();
    let script = r#"
        import { createInterface } from 'node:readline';
        import { readdirSync, readFileSync } from 'node:fs';
        import { join } from 'node:path';
        import { spawnSync } from 'node:child_process';
        import { WebSocket } from 'ws';
        const secretNeedle = process.env.NAKAMA_MODERATION_SECRET;
        const output = [];
        const write = process.stdout.write.bind(process.stdout);
        process.stdout.write = (...args) => { output.push(String(args[0])); return write(...args); };
        const timeout = setTimeout(() => process.exit(3), 30000);
        await import('./dist/index.js');
        createInterface({input:process.stdin}).once('line', async line => {
          try {
            const base = 'http://127.0.0.1:3746';
            const { panel, ...call } = JSON.parse(line);
            // The window's proof (server/panelProof.ts): the token on every write, and a one-use ticket for the full feed.
            const proof = { 'x-nakama-panel': panel };
            const { ticket } = await (await fetch(base + '/api/panel/ticket', {method:'POST',headers:{'content-type':'application/json',...proof},body:JSON.stringify({path:'/ws'})})).json();
            const frames = [];
            const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws?ticket=' + encodeURIComponent(ticket));
            await new Promise((resolve,reject) => { ws.once('error',reject); ws.on('message',data => { frames.push(String(data)); resolve(); }); });
            const post = async payload => {
              const response = await fetch(base + '/api/moderation/action', {method:'POST',headers:{'content-type':'application/json',...proof},body:JSON.stringify(payload)});
              return {status:response.status,body:await response.json()};
            };
            const unsigned = await post({request:call.request});
            const tampered = await post({...call,request:{...call.request,targetName:'spambot8'}});
            const signed = await post(call);
            const status = await (await fetch(base + '/api/moderation/status')).json();
            const child = spawnSync(process.execPath,['-e','process.stdout.write(String(Object.hasOwn(process.env,"NAKAMA_MODERATION_SECRET")))'],{encoding:'utf8',timeout:2000});
            const dir = join(process.env.NAKAMA_DATA_DIR,'logs','moderation');
            const audit = readdirSync(dir).flatMap(name => readFileSync(join(dir,name),'utf8').trim().split('\n').filter(Boolean)).map(JSON.parse);
            const files = path => readdirSync(path,{withFileTypes:true}).flatMap(entry => entry.isDirectory() ? files(join(path,entry.name)) : [readFileSync(join(path,entry.name))]);
            const surfaces = [...files(process.env.NAKAMA_DATA_DIR),Buffer.from(output.join('')),Buffer.from(JSON.stringify([unsigned,tampered,signed,status,frames]))];
            const leaks = surfaces.reduce((n,bytes) => n + Number(bytes.includes(secretNeedle)),0);
            const result = {unsigned,tampered,signed,status,auditLines:audit.length,auditFailed:audit[0]?.actor==='shell-signed'&&audit[0]?.result==='failed',childClean:child.status===0&&child.stdout==='false',secretMatches:leaks};
            ws.terminate();
            process.stdout.write('\nM2B_RESULT '+JSON.stringify(result)+'\n');
            await fetch(base+'/api/shutdown',{method:'POST',headers:proof});
          } catch { process.stdout.write('\nM2B_RUNTIME_FAILED\n'); process.exit(2); }
        });
    "#;
    let signer = ModerationSigner::new().unwrap();
    let mut command = Command::new("node");
    command
        .current_dir(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../packages/daemon"))
        .args(["--input-type=module", "-e", script])
        .env("NODE_ENV", "production")
        .env("NAKAMA_LOG_FILE", "off")
        .env("NAKAMA_DATA_DIR", &data)
        .env("NAKAMA_LIBRARY", &library)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    signer.handoff(&mut command);
    let mut child = command.spawn().unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut output = child.stdout.take().unwrap();
    let mut errors = child.stderr.take().unwrap();
    let ownership = DaemonOwnership::default();
    ownership.take(child).unwrap();
    let deadline = Instant::now() + Duration::from_secs(20);
    let mut ready = false;
    while Instant::now() < deadline && ownership.running() {
        if let Ok(mut stream) =
            TcpStream::connect_timeout(&([127, 0, 0, 1], PORT).into(), Duration::from_millis(200))
        {
            stream
                .set_read_timeout(Some(Duration::from_millis(200)))
                .unwrap();
            let _ = stream.write_all(format!("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\nConnection: close\r\n\r\n").as_bytes());
            let mut response = String::new();
            let _ = stream.read_to_string(&mut response);
            if response.starts_with("HTTP/1.1 200 ") {
                ready = true;
                break;
            }
        }
        thread::sleep(Duration::from_millis(100));
    }
    if ready {
        let request = json!({"action":"ban","platform":"twitch","targetId":"1001","targetName":"spambot9","confirmed":true});
        let signed = signer.sign_with_confirmation("main", &ownership, &request, |_| true).unwrap();
        // The panel token the shell hands its window: derived from this launch's secret, never the secret itself.
        let panel = signer.panel_token("main", &ownership).unwrap();
        writeln!(input, "{}", json!({"request":request,"proof":signed,"panel":panel})).unwrap();
    } else {
        ownership.close("").unwrap();
    }
    let mut stdout = String::new();
    let mut stderr = String::new();
    output.read_to_string(&mut stdout).unwrap();
    errors.read_to_string(&mut stderr).unwrap();
    ownership.close("").unwrap();
    // Never print logs or a random key, even on failure. Keep only counts and the target-free result.
    let needle = hex(&signer.secret);
    let matches = stdout.matches(&needle).count() + stderr.matches(&needle).count();
    assert_eq!(matches, 0, "secret occurrences in daemon stdout/stderr");
    fs::write(dir.join("stdout.log"), &stdout).unwrap();
    fs::write(dir.join("stderr.log"), &stderr).unwrap();
    assert!(
        ready,
        "scratch daemon did not become healthy; sanitized logs retained under scratch"
    );
    let result: Value = stdout
        .lines()
        .find_map(|line| line.strip_prefix("M2B_RESULT "))
        .and_then(|line| serde_json::from_str(line).ok())
        .expect("scratch daemon proof failed; sanitized logs retained under scratch");
    assert_eq!(result["unsigned"]["status"], 403);
    assert_eq!(result["unsigned"]["body"]["reason"], "no_proof");
    assert_eq!(result["tampered"]["body"]["reason"], "bad_signature");
    assert_eq!(result["signed"]["status"], 502);
    assert_eq!(result["signed"]["body"]["reason"], "failed");
    assert_eq!(result["auditLines"], 1);
    assert_eq!(result["auditFailed"], true);
    assert_eq!(result["childClean"], true);
    assert_eq!(result["secretMatches"], 0);
    assert_eq!(result["status"]["enabled"], true);
    assert_eq!(result["status"]["auditDown"], false);
    assert_eq!(result["status"]["known"], false);
    assert_eq!(result["status"]["available"], json!({}));
    println!("M2B scratch: unsigned 403/no_proof; altered 403/bad_signature; signed 502/failed; audit 1; secret matches 0; child env clean");
}

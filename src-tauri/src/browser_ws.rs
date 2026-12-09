//! Local WebSocket server for AnotherKeepass's own browser extension.
//!
//! Native messaging needs a registry entry per browser, which the Microsoft Store package may
//! not write and which companies often block by policy. The own extension connects straight to
//! `ws://127.0.0.1:<port>` instead and speaks the same KeePassXC-Browser protocol as the pipe
//! (`browser::handle`): encrypted after `change-public-keys`, paired through `associate` with a
//! confirmation in the app. Web pages can reach localhost too, so only browser-extension origins
//! get past the handshake (a page cannot set `Origin`), and the association dialog shows which
//! extension asks.

use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};

use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{broadcast, mpsc},
};
use tokio_tungstenite::tungstenite::{
    Message,
    handshake::server::{ErrorResponse, Request, Response},
    http::StatusCode,
    protocol::WebSocketConfig,
};

use crate::browser::{self, Host, Session};

/// The extension tries these in order; the first free one is ours.
pub const PORTS: [u16; 3] = [47811, 47812, 47813];
const MAX_MESSAGE: usize = 4 * 1024 * 1024;

static STARTED: AtomicBool = AtomicBool::new(false);

/// Start once. Errors only if every port is taken.
pub fn start(host: Arc<dyn Host>, notes: broadcast::Sender<String>) -> Result<(), String> {
    if STARTED.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let listener = bind().map_err(|e| {
        STARTED.store(false, Ordering::SeqCst);
        format!("browser-ws:{e}")
    })?;
    if let Ok(a) = listener.local_addr() {
        log::info!("browser extension socket on {a}");
    }
    tauri::async_runtime::spawn(async move {
        match TcpListener::from_std(listener) {
            Ok(l) => accept_loop(l, host, notes).await,
            Err(e) => log::error!("browser-ws: {e}"),
        }
    });
    Ok(())
}

fn bind() -> std::io::Result<std::net::TcpListener> {
    let mut last = None;
    for port in PORTS {
        // loopback only: nothing on the network can connect, and no firewall prompt
        match std::net::TcpListener::bind(("127.0.0.1", port)) {
            Ok(l) => {
                l.set_nonblocking(true)?;
                return Ok(l);
            }
            Err(e) => last = Some(e),
        }
    }
    Err(last.unwrap_or_else(|| std::io::Error::other("no port")))
}

async fn accept_loop(listener: TcpListener, host: Arc<dyn Host>, notes: broadcast::Sender<String>) {
    loop {
        let conn = match listener.accept().await {
            Ok((conn, _)) => conn,
            Err(e) => {
                // e.g. out of handles: wait instead of spinning
                log::warn!("browser-ws accept: {e}");
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                continue;
            }
        };
        let p = host.prefs();
        if !(p.enabled && p.own_extension) {
            continue; // switched off: close at once, like nobody listening
        }
        tokio::spawn(serve(conn, host.clone(), notes.subscribe()));
    }
}

/// `chrome-extension://<id>` (Chrome, Edge, Brave, …) or `moz-extension://<uuid>` (Firefox).
/// Web pages always send their own origin, so they never match.
pub fn origin_allowed(origin: &str) -> bool {
    ["chrome-extension://", "moz-extension://"].iter().any(|scheme| {
        origin
            .strip_prefix(scheme)
            .is_some_and(|id| !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
    })
}

/// One connection = one extension session; one text frame = one protocol message.
async fn serve(conn: TcpStream, host: Arc<dyn Host>, mut notes: broadcast::Receiver<String>) {
    let mut origin = None;
    #[allow(clippy::result_large_err)] // the signature is tungstenite's handshake callback
    let check = |req: &Request, resp: Response| -> Result<Response, ErrorResponse> {
        match req.headers().get("origin").and_then(|v| v.to_str().ok()) {
            Some(o) if origin_allowed(o) => {
                origin = Some(o.to_string());
                Ok(resp)
            }
            _ => {
                let mut r = ErrorResponse::new(None);
                *r.status_mut() = StatusCode::FORBIDDEN;
                Err(r)
            }
        }
    };
    let config = WebSocketConfig::default().max_message_size(Some(MAX_MESSAGE)).max_frame_size(Some(MAX_MESSAGE));
    let Ok(ws) = tokio_tungstenite::accept_hdr_async_with_config(conn, check, Some(config)).await else { return };
    let (mut sink, mut stream) = ws.split();

    // Requests run one after another (a dialog may keep one waiting for minutes); pings and
    // lock notes must still get through meanwhile, so requests go to a worker task.
    let (req_tx, mut req_rx) = mpsc::unbounded_channel::<Value>();
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<String>();
    let session = Arc::new(Mutex::new({
        let mut s = Session::default();
        s.origin = origin;
        s
    }));
    let worker_host = host.clone();
    let worker = tokio::spawn(async move {
        while let Some(req) = req_rx.recv().await {
            let (h, s) = (worker_host.clone(), session.clone());
            let reply = tokio::task::spawn_blocking(move || {
                let mut s = s.lock().unwrap_or_else(|p| p.into_inner());
                browser::handle(&*h, &mut s, &req)
            })
            .await
            .unwrap_or_else(|_| json!({ "error": "internal" }));
            if out_tx.send(reply.to_string()).is_err() {
                return;
            }
        }
    });

    loop {
        let out = tokio::select! {
            msg = stream.next() => match msg {
                Some(Ok(Message::Text(t))) => {
                    let Ok(req) = serde_json::from_str::<Value>(t.as_str()) else { continue };
                    let p = host.prefs();
                    if !(p.enabled && p.own_extension) {
                        break;
                    }
                    // keeps the extension's MV3 service worker alive; not part of the protocol
                    if req["action"] == "ping" {
                        json!({ "action": "pong" }).to_string()
                    } else {
                        if req_tx.send(req).is_err() { break; }
                        continue;
                    }
                }
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                Some(Ok(_)) => continue, // binary frames ignored; ping/pong answered by tungstenite
            },
            reply = out_rx.recv() => match reply { Some(r) => r, None => break },
            note = notes.recv() => match note { Ok(n) => n, Err(broadcast::error::RecvError::Lagged(_)) => continue, Err(_) => break },
        };
        if sink.send(Message::text(out)).await.is_err() {
            break;
        }
    }
    worker.abort();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::browser::{
        BrowserPrefs,
        tests::{TestHost, test_vault},
    };
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;

    #[test]
    fn only_extension_origins() {
        assert!(origin_allowed("chrome-extension://oboonakemofpalcgghocfoadofidjkkk"));
        assert!(origin_allowed("moz-extension://3f1c2b9e-1d2a-4c5b-9e8f-0a1b2c3d4e5f"));
        for bad in [
            "https://example.com",
            "http://127.0.0.1:47811",
            "null",
            "",
            "chrome-extension://",
            "chrome-extension://abc/../x",
            "moz-extension://a b",
            "file://",
        ] {
            assert!(!origin_allowed(bad), "{bad}");
        }
    }

    async fn connect(port: u16, origin: Option<&str>) -> Result<tokio_tungstenite::WebSocketStream<TcpStream>, String> {
        let mut req = format!("ws://127.0.0.1:{port}/").into_client_request().unwrap();
        if let Some(o) = origin {
            req.headers_mut().insert("origin", o.parse().unwrap());
        }
        let tcp = TcpStream::connect(("127.0.0.1", port)).await.map_err(|e| e.to_string())?;
        tokio_tungstenite::client_async(req, tcp).await.map(|(ws, _)| ws).map_err(|e| e.to_string())
    }

    async fn ask(ws: &mut tokio_tungstenite::WebSocketStream<TcpStream>, msg: Value) -> Value {
        ws.send(Message::text(msg.to_string())).await.unwrap();
        loop {
            if let Some(Ok(Message::Text(t))) = ws.next().await {
                return serde_json::from_str(t.as_str()).unwrap();
            }
        }
    }

    /// Real socket: web origins are refused, an extension gets keys, pings and lock notes.
    #[test]
    fn websocket_end_to_end() {
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        rt.block_on(async {
            let (vaults, _) = test_vault();
            let host: Arc<dyn Host> = Arc::new(TestHost {
                vaults,
                prefs: BrowserPrefs { enabled: true, own_extension: true, ..Default::default() },
                answer_access: true,
            });
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let port = listener.local_addr().unwrap().port();
            let notes = broadcast::channel(16).0;
            tokio::spawn(accept_loop(listener, host, notes.clone()));

            assert!(connect(port, Some("https://evil.example")).await.is_err(), "web page refused");
            assert!(connect(port, None).await.is_err(), "no origin refused");

            let mut ws = connect(port, Some("moz-extension://3f1c2b9e-1d2a-4c5b-9e8f-0a1b2c3d4e5f")).await.unwrap();
            assert_eq!(ask(&mut ws, json!({ "action": "ping" })).await["action"], "pong");

            use base64::{Engine, engine::general_purpose::STANDARD as B64};
            let client = crypto_box::SecretKey::generate(&mut crypto_box::aead::OsRng);
            let nonce = [7u8; 24];
            let r = ask(
                &mut ws,
                json!({
                    "action": "change-public-keys",
                    "publicKey": B64.encode(client.public_key().as_bytes()),
                    "nonce": B64.encode(nonce),
                    "clientID": "ws-test",
                }),
            )
            .await;
            assert_eq!(r["success"], "true", "{r}");
            assert_eq!(r["nonce"], B64.encode(browser::increment(&nonce)));
            assert!(r["publicKey"].as_str().is_some_and(|k| B64.decode(k).is_ok_and(|k| k.len() == 32)));

            // encrypted calls over the socket: pairing, then an action only the own extension may use
            use crypto_box::aead::{Aead, AeadCore};
            let host_pk = crypto_box::PublicKey::from_slice(&B64.decode(r["publicKey"].as_str().unwrap()).unwrap()).unwrap();
            let cbox = crypto_box::SalsaBox::new(&host_pk, &client);
            let mut call = async |action: &str, payload: Value| {
                let n = crypto_box::SalsaBox::generate_nonce(&mut crypto_box::aead::OsRng);
                let mut p = payload;
                p["action"] = json!(action);
                let ct = cbox.encrypt(&n, p.to_string().as_bytes()).unwrap();
                let r = ask(&mut ws, json!({ "action": action, "message": B64.encode(ct), "nonce": B64.encode(n), "clientID": "ws-test" }))
                    .await;
                match r["message"].as_str() {
                    Some(m) => {
                        let rn = B64.decode(r["nonce"].as_str().unwrap()).unwrap();
                        serde_json::from_slice::<Value>(&cbox.decrypt(rn.as_slice().into(), B64.decode(m).unwrap().as_slice()).unwrap())
                            .unwrap()
                    }
                    None => r,
                }
            };
            let id_key = B64.encode([9u8; 32]);
            let a = call("associate", json!({ "key": B64.encode(client.public_key().as_bytes()), "idKey": id_key })).await;
            assert_eq!(a["success"], "true", "{a}");
            let keys = json!([{ "id": a["id"], "key": id_key }]);
            let cards = call("akp-get-cards", json!({ "keys": keys })).await;
            assert_eq!(cards["success"], "true", "the socket's extension origin survives the key exchange: {cards}");

            notes.send(json!({ "action": "database-locked" }).to_string()).unwrap();
            let mut note = None;
            while let Some(Ok(m)) = ws.next().await {
                if let Message::Text(t) = m {
                    note = Some(t.to_string());
                    break;
                }
            }
            assert!(note.unwrap().contains("database-locked"));
        });
    }
}

//! Loopback development host. Uses the VPS store, setup, controller and notifier.
//! The privileged Linux build and application runners are deliberately absent.
#[path = "../src/logs.rs"]
mod logs;
#[allow(dead_code)]
#[path = "../src/metrics.rs"]
mod metrics;
#[allow(dead_code, unused_imports)]
#[path = "../src/notify/mod.rs"]
mod notify;
#[allow(dead_code)]
#[path = "../src/setup.rs"]
mod setup;
#[allow(dead_code)]
#[path = "../src/turns.rs"]
mod turns;
use anyhow::Result;

async fn build_settings(ctx: &Ctx, body: &Value) -> Result<Value> {
    use turns::{Server, WISH_KEY, Wish};
    let wish = if body["op"] == "builds_at_once" {
        let at_once = match body.get("at_once") {
            Some(Value::Null) => None,
            Some(v) => Some(
                v.as_u64()
                    .filter(|n| (1..=orbit_common::boxes::BUILD_SLOTS.len() as u64).contains(n))
                    .ok_or_else(|| anyhow::anyhow!("invalid build limit"))? as u16,
            ),
            None => anyhow::bail!("missing build limit"),
        };
        let wish = Wish { at_once };
        ctx.store
            .put_bytes(WISH_KEY, serde_json::to_vec(&wish)?, "application/json")
            .await?;
        wish
    } else {
        ctx.store
            .get_value::<Wish>(WISH_KEY)
            .await?
            .unwrap_or_default()
    };
    // SAFETY: these sysconf keys only read system-wide counters.
    let (pages, size) = unsafe {
        (
            libc::sysconf(libc::_SC_PHYS_PAGES),
            libc::sysconf(libc::_SC_PAGESIZE),
        )
    };
    anyhow::ensure!(pages > 0 && size > 0);
    let host = Server {
        processors: std::thread::available_parallelism()?.get() as u16,
        memory_mb: ((pages as u64 * size as u64) >> 20) as u32,
    };
    Ok(
        json!({"at_once":wish.at_once,"most":host.most(),"processors":host.processors,"memory_gb":host.memory_gb(),"build_memory_mb":host.memory_mb/2,"running":[],"waiting":0}),
    )
}

fn port(name: &str, default: u16) -> Result<u16> {
    Ok(env::var(name)
        .ok()
        .map(|n| n.parse::<u16>())
        .transpose()?
        .unwrap_or(default))
}

async fn listen(addr: std::net::SocketAddr) -> Result<tokio::net::TcpListener> {
    anyhow::ensure!(addr.ip().is_loopback());
    Ok(tokio::net::TcpListener::bind(addr).await?)
}

use orbit_cli::deploy::Ctx;
use orbit_local::{Access, Part, Store, serve};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::{env, sync::Arc};
struct Services(
    &'static Ctx,
    Arc<notify::Notify>,
    std::sync::Weak<Store>,
    PathBuf,
);

fn log_bytes(dir: &Path) -> u64 {
    use std::os::unix::fs::MetadataExt;
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let meta = entry.metadata().ok()?;
            Some(if meta.is_dir() {
                log_bytes(&entry.path())
            } else {
                meta.blocks() * 512
            })
        })
        .sum()
}

// No worker volumes or PostgreSQL daemon are created by the development host.
fn local_report(op: &str, store: &Store, dir: &Path) -> Result<Value> {
    let (objects, _) = store.sizes()?;
    if op == "doctor" {
        let (total, free) =
            metrics::room(dir).ok_or_else(|| anyhow::anyhow!("disk unavailable"))?;
        let low = free < total * 0.05;
        return Ok(
            json!({"at":orbit_cli::state::now_secs(),"version":orbit_cli::install::download::version(),"found":[
              {"level":"ok","name":"Services","said":"Local store readable"},
              {"level":if low {"note"}else{"ok"},"name":"Disk","said":format!("{:.1}% free",free*100./total)}
            ]}),
        );
    }
    let mut projects = std::collections::HashMap::<String, u64>::new();
    let (mut files, mut shared) = (0u64, 0u64);
    for (key, bytes) in objects {
        let mut parts = key.split('/');
        match (parts.next(), parts.next()) {
            (Some("files"), _) => files += bytes,
            (Some("packages" | "sources" | "uploads"), Some(id)) => {
                *projects.entry(id.into()).or_default() += bytes
            }
            _ => shared += bytes,
        }
    }
    let projects = projects
        .into_iter()
        .map(|(key, versions)| (key, json!({"versions":versions,"disk":0})))
        .collect::<serde_json::Map<_, _>>();
    Ok(
        json!({"projects":projects,"files":files,"shared":shared,"logs":log_bytes(&dir.join("logs")),"databases":0}),
    )
}
impl orbit_local::Functions for Services {
    fn invoke(
        &self,
        part: Part,
        function: &str,
        payload: bytes::Bytes,
    ) -> Option<orbit_local::Running> {
        let body: serde_json::Value = serde_json::from_slice(&payload).ok()?;
        if function == "orbit-server" && matches!(part, Part::Control) {
            let answer = match body["op"].as_str() {
                Some("postgres_ready") => Some(json!({"ready": true})),
                Some("postgres_make") => body["name"].as_str().map(|name| json!({"name": name})),
                Some("postgres_drop") => Some(json!({})),
                Some("postgres_stats") => Some(json!({"bytes": 0, "connections": 0, "version": "local-preview"})),
                _ => None,
            };
            if let Some(answer) = answer {
                return Some(Box::pin(async move { Ok(serde_json::to_vec(&answer).unwrap()) }));
            }
        }
        if !matches!(part, Part::Dashboard) {
            return None;
        }
        let ctx = self.0;
        let mail = self.1.clone();
        if function == "orbit-server" {
            if matches!(body["op"].as_str(), Some("builds" | "builds_at_once")) {
                return Some(Box::pin(async move {
                    let response = build_settings(ctx, &body)
                        .await
                        .unwrap_or_else(|_| json!({"error":"Build settings unavailable"}));
                    Ok(serde_json::to_vec(&response).unwrap())
                }));
            }
            let op = match body["op"].as_str() {
                Some("doctor") => "doctor",
                Some("room") => "room",
                _ => return None,
            };
            let store = self.2.upgrade()?;
            let dir = self.3.clone();
            return Some(Box::pin(async move {
                let response = tokio::task::spawn_blocking(move || local_report(op, &store, &dir))
                    .await
                    .ok()
                    .and_then(Result::ok)
                    .unwrap_or_else(|| json!({"error":"Local report unavailable"}));
                Ok(serde_json::to_vec(&response).unwrap())
            }));
        }
        let notifier = match function {
            "orbit-control" => false,
            notify::FUNCTION => true,
            _ => return None,
        };
        Some(Box::pin(async move {
            // Keep the controller and mailer's borrowed futures on one worker.
            let runtime = tokio::runtime::Handle::current();
            let value = tokio::task::spawn_blocking(move || {
                if notifier {
                    runtime.block_on(mail.answer(&body))
                } else {
                    runtime.block_on(orbit_control::handle(ctx, body, "local-console"))
                }
            })
            .await
            .unwrap_or_else(|_| json!({"ok":false,"error":"Local service unavailable"}));
            Ok(serde_json::to_vec(&value).unwrap())
        }))
    }
    fn runs_on(&self, _: &str) -> orbit_local::Ready {
        Box::pin(async { Err("Application runtimes require Linux".to_owned()) })
    }
}
#[tokio::main]
async fn main() -> Result<()> {
    let dir = std::path::PathBuf::from(env::var("ORBIT_LOCAL_DIR")?);
    let addr = ([127, 0, 0, 1], port("ORBIT_LOCAL_STORE_PORT", 3043)?).into();
    let listener = listen(addr).await?;
    let store = Store::open(&dir, &dir.join("code")).map_err(anyhow::Error::msg)?;
    let key = orbit_common::random_hex(32);
    let access = Access::new([
        (
            Part::Dashboard,
            "LOCALDASH".into(),
            env::var("ORBIT_LOCAL_KEY")?,
        ),
        (Part::Control, "LOCALCONTROL".into(), key.clone()),
    ]);
    let (_stop, signal) = tokio::sync::watch::channel(false);
    let task = tokio::spawn(serve(listener, store.clone(), Arc::new(access), signal));
    let config = aws_config::defaults(aws_config::BehaviorVersion::latest())
        .region(aws_config::Region::new("us-east-1"))
        .endpoint_url(format!("http://{addr}"))
        .credentials_provider(aws_sdk_lambda::config::Credentials::new(
            "LOCALCONTROL",
            key,
            None,
            None,
            "loopback",
        ))
        .load()
        .await;
    let ctx = Box::leak(Box::new(Ctx::connect(config, "us-east-1", None).await?));
    setup::ensure(ctx, "apps.localhost", None).await?;
    tokio::spawn(orbit_local::keep(store.clone(), setup::expiries(ctx)));
    let (log_store, mut logging) = logs::start(
        ctx,
        &dir.join("logs"),
        logs::Settings {
            listen: ([127, 0, 0, 1], port("ORBIT_LOCAL_LOG_PORT", 3044)?).into(),
            key: orbit_common::random_hex(32),
            limits: orbit_logs::Limits {
                days: 30,
                bytes: 512 << 20,
            },
        },
    )
    .await?;
    let mut sampling = tokio::spawn(metrics::start(
        log_store,
        "us-east-1",
        "local".into(),
        dir.clone(),
    ));
    let notify = notify::Notify::new(ctx, store.clone());
    anyhow::ensure!(
        store
            .functions
            .set(Box::new(Services(ctx, notify, Arc::downgrade(&store), dir)))
            .is_ok()
    );
    println!("Orbit local services ready");
    tokio::select! {
       result=task=>result?,
       result=&mut logging=>result?,
       result=&mut sampling=>result?,
    }
    Ok(())
}

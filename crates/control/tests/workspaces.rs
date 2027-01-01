//! Exercise the dashboard against the actual SQLite-backed VPS store on loopback.
use orbit_cli::deploy::Ctx;
use orbit_local::{Access, Part, Service, Store, ask, serve};
use serde_json::json;

struct Native(Arc<Ctx>);
impl orbit_local::Functions for Native {
    fn invoke(
        &self,
        part: Part,
        function: &str,
        payload: bytes::Bytes,
    ) -> Option<orbit_local::Running> {
        if !matches!(part, Part::Dashboard) || function != "orbit-control" {
            return None;
        }
        let ctx = self.0.clone();
        let body: serde_json::Value = serde_json::from_slice(&payload).ok()?;
        // This test does not allow building, publishing, reaching GitHub or invoking a runtime.
        if !matches!(
            body["action"].as_str(),
            Some("project_new" | "settings" | "env_set" | "env_remove" | "ping" | "edge_config")
        ) {
            return None;
        }
        Some(Box::pin(async move {
            let value = orbit_control::handle(&ctx, body, "local-workspace-test").await;
            Ok(serde_json::to_vec(&value).unwrap())
        }))
    }
    fn runs_on(&self, _: &str) -> orbit_local::Ready {
        Box::pin(async { Err("runtimes disabled in this test".to_owned()) })
    }
}

use std::{process::Command, sync::Arc};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires Node and web dependencies"]
async fn workspace_api() {
    let dir = std::env::temp_dir().join(format!(
        "orbit-ws-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir(&dir).unwrap();
    let store = Store::open(&dir, &dir.join("code")).unwrap();
    ask(&store, Service::DynamoDb, "CreateTable", json!({
        "TableName":"orbit-web","BillingMode":"PAY_PER_REQUEST",
        "KeySchema":[{"AttributeName":"pk","KeyType":"HASH"},{"AttributeName":"sk","KeyType":"RANGE"}],
        "AttributeDefinitions":[{"AttributeName":"pk","AttributeType":"S"},{"AttributeName":"sk","AttributeType":"S"}]
    })).await.unwrap();
    let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}", socket.local_addr().unwrap());
    let (stop, signal) = tokio::sync::watch::channel(false);
    let key = format!("ws-test-{}", std::process::id());
    let access = Access::new([
        (Part::Dashboard, "TESTDASH".into(), key.clone()),
        (
            Part::Control,
            "TESTCONTROL".into(),
            "local-control-test-only".into(),
        ),
    ]);
    let task = tokio::spawn(serve(socket, store.clone(), Arc::new(access), signal));
    let config = aws_config::defaults(aws_config::BehaviorVersion::latest())
        .region(aws_config::Region::new("us-east-1"))
        .endpoint_url(&endpoint)
        .credentials_provider(aws_sdk_lambda::config::Credentials::new(
            "TESTCONTROL",
            "local-control-test-only",
            None,
            None,
            "test",
        ))
        .load()
        .await;
    let ctx = Arc::new(Ctx::connect(config, "us-east-1", None).await.unwrap());
    assert!(store.functions.set(Box::new(Native(ctx))).is_ok());
    let status = Command::new("node")
        .current_dir("../../web")
        .arg("scripts/check-workspace-store.mjs")
        .env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap())
        .env("ORBIT_SPACES", "1")
        .env("ORBIT_CONSOLE_ORIGIN", "https://console.example.test")
        .env("ORBIT_SERVER", "1")
        .env(
            "ORBIT_TEST_HTTP",
            std::env::var_os("ORBIT_TEST_HTTP").unwrap_or_default(),
        )
        .env("ORBIT_ADMIN_EMAIL", "admin@example.test")
        .env("AWS_ENDPOINT_URL", endpoint)
        .env("AWS_ACCESS_KEY_ID", "TESTDASH")
        .env("AWS_SECRET_ACCESS_KEY", key)
        .status();
    stop.send(true).unwrap();
    task.await.unwrap();
    std::fs::remove_dir_all(dir).unwrap();
    assert!(status.unwrap().success());
}

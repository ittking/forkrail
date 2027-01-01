//! VPS release records, version selection and signed download metadata.

use std::collections::BTreeMap;
use std::time::Duration;

use anyhow::{Context, Result, bail};
use aws_config::SdkConfig;
use orbit_common::install::{DASHBOARD_PROJECT, RELEASE_KEY, UPGRADE_KEY};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::{now_ms, sign};

const STALE_MS: u64 = 3 * 60 * 1000;

/// This build's version.
pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// A version's numbers and its pre-release part (`0.2.0-test.1`), for comparing.
fn parse(version: &str) -> Option<([u64; 3], Option<&str>)> {
    let version = version.trim().trim_start_matches('v');
    let (core, pre) = match version.split_once('-') {
        Some((core, pre)) => (core, Some(pre)),
        None => (version, None),
    };
    let mut numbers = [0u64; 3];
    let mut parts = core.split('.');
    for n in &mut numbers {
        *n = parts.next()?.parse().ok()?;
    }
    if parts.next().is_some() {
        return None;
    }
    Some((numbers, pre))
}

/// Whether `a` is a version newer than `b`. A pre-release comes before its release.
pub fn newer(a: &str, b: &str) -> bool {
    match (parse(a), parse(b)) {
        (Some((x, xp)), Some((y, yp))) => match x.cmp(&y) {
            std::cmp::Ordering::Equal => match (xp, yp) {
                (None, Some(_)) => true,
                (Some(xp), Some(yp)) => pre_order(xp, yp).is_gt(),
                _ => false,
            },
            order => order.is_gt(),
        },
        _ => false,
    }
}

/// Two pre-releases' order, as semver has it: dot by dot, numbers as numbers and before words,
/// so rc.10 comes after rc.9.
fn pre_order(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let (mut x, mut y) = (a.split('.'), b.split('.'));
    loop {
        match (x.next(), y.next()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(p), Some(q)) => {
                let order = match (p.parse::<u64>(), q.parse::<u64>()) {
                    (Ok(m), Ok(n)) => m.cmp(&n),
                    (Ok(_), Err(_)) => Ordering::Less,
                    (Err(_), Ok(_)) => Ordering::Greater,
                    (Err(_), Err(_)) => p.cmp(q),
                };
                if order.is_ne() {
                    return order;
                }
            }
        }
    }
}

/// Whether `version` reads as a version: what an owner may ask for, and what goes in paths.
pub fn is_version(version: &str) -> bool {
    parse(version).is_some() && version.len() <= 40 && version.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Parts {
    pub version: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Installed {
    version: String,
    #[serde(default)]
    at_ms: u64,
    now: Parts,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    previous: Option<Parts>,
}

/// A step of a run, as the dashboard shows it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct StepView {
    pub id: String,
    pub title: String,
    /// waiting, running, done, skipped (nothing to change) or failed.
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secs: Option<u64>,
}

/// What stopped a run, for people.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Stopped {
    pub step: String,
    pub action: String,
    pub cause: String,
    pub fix: String,
    pub said: String,
}

/// An upgrade or a going back, as it goes (state/upgrade.json).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Run {
    pub id: String,
    /// upgrade or back.
    pub op: String,
    pub from: String,
    pub to: String,
    /// running, done or failed.
    pub state: String,
    /// Who asked: a dashboard login, or "terminal (<who>)".
    pub by: String,
    /// terminal or account.
    pub place: String,
    pub started_ms: u64,
    pub beat_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_ms: Option<u64>,
    pub steps: Vec<StepView>,
    #[serde(default)]
    pub lines: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub problem: Option<Stopped>,
    /// What ran when it started.
    pub before: Parts,
    /// What runs once it's done: known from the start going back, once copied upgrading.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<Parts>,
    /// Each finished (or paused) step's outputs.
    #[serde(default)]
    pub outputs: BTreeMap<String, BTreeMap<String, String>>,
    #[serde(default)]
    pub notes: Vec<String>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// Where a release is copied from.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Source {
    pub url: String,
    pub sha256: String,
}

pub enum ReleaseSource {
    Https(String),
    Bucket { bucket: String, prefix: String },
}

/// The newest run, as a deployment of the dashboard needs it: whichever release wrote it.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Moving {
    op: String,
    to: String,
    state: String,
    beat_ms: u64,
    finished_ms: Option<u64>,
}

impl Moving {
    /// Why a change of the dashboard asked for at `asked` gives way to this run, at `now`: it's
    /// going, or it went on after the asking. What's asked for after it ended doesn't.
    fn over(&self, asked: u64, now: u64) -> Option<String> {
        let back = self.op == "back";
        if self.state == "running" && now.saturating_sub(self.beat_ms) <= STALE_MS {
            let doing = if back { "going back" } else { "upgrading" };
            return Some(format!("orbit is {doing} to {} now, and its dashboard with it: try again once that's done (Settings > Updates shows it)", self.to));
        }
        let ran = match (back, self.state == "done") {
            (true, true) => "went back",
            (true, false) => "was going back",
            (false, true) => "was upgraded",
            (false, false) => "was being upgraded",
        };
        (asked < self.finished_ms.unwrap_or(self.beat_ms)).then(|| format!("orbit {ran} to {} after this was asked for, and its dashboard with it: ask again if this should still happen", self.to))
    }
}

/// Why `project`'s production may not change as someone asked at `asked` (Unix ms): it's the
/// dashboard, and orbit is being upgraded or gone back, or was since. The dashboard comes with
/// its release, so another one put live meanwhile would be left running on an engine it isn't
/// for. The upgrade's own changes (`Ctx::upgrading`) go ahead.
pub async fn dashboard_taken(ctx: &crate::deploy::Ctx, project: &str, asked: u64) -> Result<Option<String>> {
    if project != DASHBOARD_PROJECT || ctx.upgrading {
        return Ok(None);
    }
    let run = ctx.store.get_value::<Moving>(UPGRADE_KEY).await.context("reading whether orbit is being upgraded")?;
    Ok(run.and_then(|r| r.over(asked, now_ms())))
}

/// `dashboard_taken`, as a refusal.
pub async fn refuse_dashboard(ctx: &crate::deploy::Ctx, project: &str, asked: u64) -> Result<()> {
    match dashboard_taken(ctx, project, asked).await? {
        Some(why) => bail!(why),
        None => Ok(()),
    }
}

/// The newest release, as published beside each (deploy/release/publish.sh):
/// `<releases>/latest/download/orbit-latest.json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Latest {
    pub version: String,
    #[serde(default)]
    pub notes: Vec<String>,
    #[serde(default)]
    pub min_cli: String,
    /// It has the files for a server of one's own (`deploy/release/server.sh`). Older ones don't say.
    #[serde(default)]
    pub servers: bool,
    #[serde(default)]
    pub checked_ms: u64,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// Where the dashboard reads [`Latest`].
pub const LATEST_KEY: &str = "state/latest.json";

impl ReleaseSource {
    pub(crate) fn configured(bucket: &str) -> Result<Self> {
        let url = std::env::var("ORBIT_RELEASES").ok().filter(|u| !u.trim().is_empty()).unwrap_or_else(|| "https://github.com/ittking/orbit/releases".to_owned());
        let url = url.trim().trim_end_matches('/').to_owned();
        if let Some(rest) = url.strip_prefix("s3://") {
            let (b, prefix) = rest.split_once('/').unwrap_or((rest, ""));
            if b != bucket {
                bail!("test releases must be in the install's own bucket, not {b}");
            }
            return Ok(ReleaseSource::Bucket { bucket: b.to_owned(), prefix: prefix.trim_matches('/').to_owned() });
        }
        if !url.starts_with("https://") {
            bail!("releases are taken over HTTPS only, not from {url}");
        }
        Ok(ReleaseSource::Https(url))
    }

    /// The file at `path` under the releases, or None where there's none.
    async fn get(&self, config: &SdkConfig, path: &str) -> Result<Option<Vec<u8>>> {
        match self {
            ReleaseSource::Https(base) => small(&format!("{base}/{path}")).await,
            ReleaseSource::Bucket { bucket, prefix } => {
                let s3 = aws_sdk_s3::Client::new(config);
                match s3.get_object().bucket(bucket).key(format!("{prefix}/{path}")).send().await {
                    Ok(out) => Ok(Some(out.body.collect().await.map_err(|e| anyhow::anyhow!("{e}"))?.into_bytes().to_vec())),
                    Err(e) if e.as_service_error().is_some_and(|error| error.is_no_such_key()) => Ok(None),
                    Err(e) => return Err(e.into()),
                }
            }
        }
    }

    /// An address the VPS installer can download `path` from.
    async fn url(&self, config: &SdkConfig, path: &str) -> Result<String> {
        match self {
            ReleaseSource::Https(base) => Ok(format!("{base}/{path}")),
            ReleaseSource::Bucket { bucket, prefix } => {
                let s3 = aws_sdk_s3::Client::new(config);
                let presigning = aws_sdk_s3::presigning::PresigningConfig::expires_in(Duration::from_secs(3600))?;
                Ok(s3.get_object().bucket(bucket).key(format!("{prefix}/{path}")).presigned(presigning).await?.uri().to_owned())
            }
        }
    }

    /// `version`'s release file `name`, once its `.sha256` is signed with orbit's key. That
    /// calls it `named`, which says the version too.
    pub(crate) async fn signed(&self, config: &SdkConfig, version: &str, name: &str, named: &str) -> Result<Source> {
        let dir = format!("download/v{version}");
        let sha = self.get(config, &format!("{dir}/{name}.sha256")).await?.with_context(|| format!("orbit {version} isn't published (no {name}.sha256)"))?;
        let sig = self.get(config, &format!("{dir}/{name}.sha256.sig")).await?.with_context(|| format!("orbit {version} isn't signed (no {name}.sha256.sig): only signed releases are taken here"))?;
        let sha256 = sign::verify_named(named, &sha, &String::from_utf8_lossy(&sig))?;
        Ok(Source { url: self.url(config, &format!("{dir}/{name}")).await?, sha256 })
    }
}

/// A small file over HTTPS, redirects followed; None for a 404.
async fn small(url: &str) -> Result<Option<Vec<u8>>> {
    let http = crate::fetch::Http::new()?;
    let path = std::env::temp_dir().join(format!("orbit-small-{}", orbit_common::random_hex(6)));
    let got = http.download(url, &[], &path, 1 << 20).await;
    let bytes = std::fs::read(&path).ok();
    let _ = std::fs::remove_file(&path);
    match got {
        Ok(_) => Ok(bytes),
        Err(e) if e.downcast_ref::<crate::fetch::Status>().is_some_and(|s| s.0 == 404) => Ok(None),
        Err(e) => Err(e.context(format!("fetching {url}"))),
    }
}

/// The newest release there is, as published. On a server, none if it hasn't the files for one.
pub(crate) async fn newest(config: &SdkConfig, source: &ReleaseSource) -> Result<Option<Latest>> {
    let Some(body) = source.get(config, "latest/download/orbit-latest.json").await? else { return Ok(None) };
    let mut latest: Latest = serde_json::from_slice(&body).context("orbit-latest.json")?;
    if !is_version(&latest.version) {
        bail!("orbit-latest.json names no version");
    }
    if !latest.servers {
        return Ok(None);
    }
    latest.notes.truncate(20);
    latest.notes.iter_mut().for_each(|n| *n = n.chars().take(300).collect());
    latest.checked_ms = now_ms();
    Ok(Some(latest))
}

/// On a server of one's own, that this release is what runs there (its setup says so), for the
/// dashboard's Updates.
pub async fn record_server(ctx: &crate::deploy::Ctx) -> Result<()> {
    let noted = ctx.store.get_value::<Installed>(RELEASE_KEY).await?.unwrap_or_default();
    let previous = crate::server_upgrade::kept("previous").filter(|v| v != version());
    if noted.version == version() && noted.previous.as_ref().map(|p| &p.version) == previous.as_ref() {
        return Ok(());
    }
    let now = Parts { version: version().to_owned(), ..Default::default() };
    let at_ms = if noted.version == version() { noted.at_ms } else { now_ms() };
    let previous = previous.map(|version| Parts { version, ..Default::default() });
    let installed = Installed { version: now.version.clone(), at_ms, now, previous };
    ctx.store.put_bytes(RELEASE_KEY, serde_json::to_vec_pretty(&installed)?, "application/json").await
}

/// A server's own daily look for a newer release, which only its dashboard tells of.
pub async fn check_server(ctx: &crate::deploy::Ctx) -> Result<Value> {
    let source = ReleaseSource::configured(&ctx.store.bucket)?;
    let Some(latest) = newest(&ctx.config, &source).await? else { return Ok(json!({"latest": null})) };
    ctx.store.put_bytes(LATEST_KEY, serde_json::to_vec_pretty(&latest)?, "application/json").await?;
    Ok(json!({"latest": latest.version}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_sort_by_numeric_components_and_prerelease() {
        assert!(newer("1.10.0", "1.9.1"));
        assert!(newer("1.0.1", "1.0.1-rc.1"));
        assert!(newer("1.0.1-rc.10", "1.0.1-rc.9"));
        assert!(!newer("1.0.0", "1.0.0"));
        assert!(!is_version("../1.0.0"));
    }
}

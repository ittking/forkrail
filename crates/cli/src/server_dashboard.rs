//! The dashboard of a server of one's own. It comes built in the release (deploy/server/web.sh), and
//! setup.sh puts it online with `orbit own-dashboard FILE` once orbit runs: a deployment like
//! any other, which can be rolled back, and has its port from the first moment
//! (`orbit_common::ports`).

use std::path::Path;
use std::time::Instant;

use anyhow::{Context, Result, bail};
use orbit_common::install::{DASHBOARD_PROJECT, ROUTES_KEY};
use orbit_common::routes::Routes;
use serde::{Deserialize, Serialize};

use crate::build::Build;
use crate::deploy::{self, Ctx, PreviewEnv};
use crate::install::{download, steps, upgrade};
use crate::package::TempDir;
use crate::project::{self, Change};
use crate::protection;
use crate::publish::{self, Destination, Files};
use crate::state::Via;

/// Which release's dashboard was last put online here.
const BROUGHT_KEY: &str = "state/server-dashboard.json";

/// What its box may take. It's in use now and then, by a few people.
const MEMORY_MB: u32 = 512;

#[derive(Debug, Default, PartialEq, Clone, Serialize, Deserialize)]
struct Brought {
    /// Of the release's file.
    sha256: String,
    deployment: String,
    version: String,
    /// The server's domain, once the dashboard was given it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    domain: Option<String>,
}

/// Put the release's dashboard, a built one in a .tar.gz, online on the configured platform hosts. One
/// that was brought before stays as it is, also when its owner has gone back to an older one or put
/// their own in its place.
pub async fn put(mut ctx: Ctx, tarball: &Path) -> Result<()> {
    if !crate::place::on_server() {
        bail!("this is for a server of your own: its setup runs it there");
    }
    // While `orbit upgrade` runs setup.sh, nobody else's dashboard goes live (`upgrade::dashboard_taken`).
    ctx.upgrading = true;
    let ctx = &ctx;
    let base = ctx.store.settings().await?.base_domain;
    let host = format!("{DASHBOARD_PROJECT}.{base}");
    let online = ctx.store.get_value::<Routes>(ROUTES_KEY).await?.is_some_and(|r| r.hosts.contains_key(&host));
    let before = ctx.store.get_value::<Brought>(BROUGHT_KEY).await?.unwrap_or_default();
    let mut now = before.clone();
    now.sha256 = sha256_file(tarball)?;
    if !online || before.sha256 != now.sha256 {
        now.deployment = publish(ctx, tarball, !online).await?;
        download::version().clone_into(&mut now.version);
    }
    bind_hosts(ctx, &host, &base, before.domain.as_deref()).await?;
    now.domain = None;
    ctx.store.put_bytes(BROUGHT_KEY, serde_json::to_vec_pretty(&now)?, "application/json").await?;
    // Who may open a protected deployment signs in here, at the address it has now.
    let settings = ctx.store.settings().await?;
    protection::setup(ctx, Some(settings.dashboard.clone().unwrap_or_else(|| settings.url(&host))), false).await?;
    upgrade::record_server(ctx).await
}

async fn publish(ctx: &Ctx, tarball: &Path, first: bool) -> Result<String> {
    let started = Instant::now();
    let scratch = TempDir::new("dashboard")?;
    let dir = steps::unpack(tarball, scratch.path()).with_context(|| format!("unpacking {}", tarball.display()))?;
    steps::fresh_build(&dir, "orbit")?;
    let build = Build::read(&dir)?;
    if build.project != DASHBOARD_PROJECT {
        bail!("{} holds {}, not the dashboard", tarball.display(), build.project);
    }
    // Its memory is the owner's to change afterwards, its role isn't.
    let change = Change { role: Some(Some("orbit-dashboard".to_owned())), memory_mb: first.then_some(Some(MEMORY_MB)), ..Change::default() };
    project::update(ctx, DASHBOARD_PROJECT, &change, true).await?;
    let dest = Destination::read(ctx, &build.project, build.target, None).await?;
    let published = publish::publish(ctx, &dest, Files::Folder(&dir), &build, &publish::Options::default(), started).await?;
    // The release's goes live also where its project keeps new ones waiting ("Auto-assign custom domains" off).
    if !published.live {
        deploy::promote(ctx, &build.id, PreviewEnv::Refuse, None, Via::Cli).await?;
    }
    Ok(build.id)
}

/// Install-owned custom domains follow production and enter the router's normal TLS lifecycle.
async fn bind_hosts(ctx: &Ctx, production: &str, base: &str, old: Option<&str>) -> Result<()> {
    crate::edge::update_routes(ctx, |routes| {
        let mut routes = routes.unwrap_or_default();
        for host in [Some(base), old].into_iter().flatten() {
            if routes.domains.get(host).is_some_and(|d| d.project == DASHBOARD_PROJECT) {
                routes.domains.remove(host);
                routes.hosts.remove(host);
            }
        }
        routes.bind_server_hosts(production).map_err(anyhow::Error::msg)?;
        routes.validate().map_err(anyhow::Error::msg)?;
        Ok(routes)
    }).await?;
    Ok(())
}

fn sha256_file(path: &Path) -> Result<String> {
    use std::io::Read as _;
    let mut file = std::fs::File::open(path).with_context(|| format!("opening {}", path.display()))?;
    use sha2::{Digest as _, Sha256};
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = file.read(&mut buf).with_context(|| format!("reading {}", path.display()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(orbit_common::hex(&hasher.finalize()))
}

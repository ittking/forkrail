//! Node package detection and cleanup for legacy deployment cache metadata.

use std::collections::{BTreeMap, BTreeSet};

use anyhow::Result;
use serde::Deserialize;

use crate::deploy::Ctx;

const NODE_EXTENSIONS: [&str; 6] = ["mjs", "js", "cjs", "ts", "mts", "cts"];
const STATE_PREFIX: &str = "state/code-cache/";
pub const SETTING: &str = "ORBIT_CODE_CACHE";

#[derive(Deserialize)]
struct Kept {
    #[serde(default)]
    layers: BTreeMap<String, Vec<String>>,
}

pub fn node_app(runtime: &str, entry: &str) -> bool {
    runtime.starts_with("nodejs") && entry.rsplit_once('.').is_some_and(|(_, ext)| NODE_EXTENSIONS.contains(&ext))
}

/// Acknowledge old cache jobs. VPS packages carry their Node optimization in the package itself.
pub async fn take(_ctx: &Ctx, _message: &str) -> Result<Option<String>> {
    Ok(None)
}

/// On the project's deletion: every layer version of its code cache, and what kept them.
pub async fn forget(ctx: &Ctx, project: &str) -> Result<()> {
    let key = format!("{STATE_PREFIX}{project}.json");
    let Some(kept) = ctx.store.get_value::<Kept>(&key).await? else { return Ok(()) };
    for (region, versions) in kept.layers {
        for arn in versions {
            let Some((layer, version)) = arn.rsplit_once(':').and_then(|(rest, v)| Some((rest.rsplit_once(':')?.1, v.parse::<i64>().ok()?))) else { continue };
            // One that can't be deleted now is no longer kept once the record below goes: the
            // sweep finds it.
            if let Err(e) = ctx.lambda_in(&region).delete_layer_version(layer, version).await {
                crate::deploy::warn(&format!("{project}'s code cache in {region} is left for `orbit sweep`: {e:#}"));
            }
        }
    }
    ctx.store.delete(&key).await
}

/// Every code cache layer version the projects keep, by ARN: what the sweep leaves.
pub async fn kept_layers(ctx: &Ctx) -> Result<BTreeSet<String>> {
    let mut kept = BTreeSet::new();
    for key in ctx.store.list(STATE_PREFIX).await? {
        if let Some(state) = ctx.store.get_value::<Kept>(&key).await? {
            kept.extend(state.layers.into_values().flatten());
        }
    }
    Ok(kept)
}

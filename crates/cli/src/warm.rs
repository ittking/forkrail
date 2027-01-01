//! Keep the production deployment ready through the VPS router.

use orbit_common::install::ROUTES_KEY;
use orbit_common::routes::{KeepWarm, Routes};
use serde::Serialize;

use crate::deploy::Ctx;

/// How many environments the routers keep alive for `project`'s production
/// deployment: its own setting, or None for the routers' default (`ORBIT_KEEP_WARM`, 0: off).
pub async fn keep_get(ctx: &Ctx, project: &str) -> anyhow::Result<Option<KeepWarm>> {
    let routes = ctx.store.get_value::<Routes>(ROUTES_KEY).await?.unwrap_or_default();
    Ok(routes.projects.get(project).and_then(|p| p.keep_warm))
}

/// Set it: a number (0 keeps none) or `auto`, or None back to the routers' default. The project
/// must exist.
pub async fn keep_set(ctx: &Ctx, project: &str, count: Option<KeepWarm>) -> anyhow::Result<Option<KeepWarm>> {
    crate::deploy::project_record(ctx, project).await?;
    let routes = ctx
        .store
        .update::<Routes, _>(ROUTES_KEY, |routes| {
            let mut routes = routes.unwrap_or_default();
            let entry = routes.projects.entry(project.to_owned()).or_default();
            entry.keep_warm = count;
            // An entry that says nothing is left out of the table, as it was before.
            if entry.is_empty() {
                routes.projects.remove(project);
            }
            routes.validate().map_err(anyhow::Error::msg)?;
            Ok(routes)
        })
        .await?;
    Ok(routes.projects.get(project).and_then(|p| p.keep_warm))
}

/// A project's keep-warm setting as the dashboard, the CLI and the API show it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
pub struct KeepView {
    /// Its own setting: environments (0 for none), or `"auto"` (as many as it had in
    /// use at once at its busiest in the last day, at least 1). None: the routers' default.
    pub environments: Option<KeepWarm>,
    /// What applies when it has none of its own (the routers' `ORBIT_KEEP_WARM`, 0 unless
    /// the install changed it).
    pub default: u32,
    /// Whether any are kept.
    pub on: bool,
}

/// What the CLI says after a keep-warm change.
pub const KEEP_NOTE: &str = "keep-warm applies within seconds, without a redeploy: the routers keep that many environments ready for production";

/// The routers' default, as shown: an install that changes `ORBIT_KEEP_WARM` isn't known here.
/// None (the author, 2026-11-18): keep-warm is off unless a project turns it on.
pub const KEEP_DEFAULT: u32 = 0;

pub fn keep_view(environments: Option<KeepWarm>) -> KeepView {
    KeepView { environments, default: KEEP_DEFAULT, on: environments.unwrap_or(KeepWarm::Count(KEEP_DEFAULT)).on() }
}

/// A project's keep-warm setting in words.
pub fn keep_words(count: Option<KeepWarm>) -> String {
    match count {
        None => "default (off: production starts cold after a few idle minutes)".to_owned(),
        Some(KeepWarm::Count(0)) => "off (production starts cold after a few idle minutes)".to_owned(),
        Some(KeepWarm::Count(1)) => "1 environment kept ready for production".to_owned(),
        Some(KeepWarm::Count(n)) => format!("{n} environments kept ready for production"),
        Some(KeepWarm::Auto) => format!(
            "auto (per region, as many environments kept ready for production as it had in use at once at its busiest in the last day: at least 1, at most {})",
            orbit_common::routes::KEEP_WARM_MAX
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keep_warm_as_shown() {
        let view = |k| serde_json::to_value(keep_view(k)).unwrap();
        assert_eq!(view(None), serde_json::json!({"environments": null, "default": 0, "on": false}));
        assert_eq!(view(Some(KeepWarm::Count(0))), serde_json::json!({"environments": 0, "default": 0, "on": false}));
        assert_eq!(view(Some(KeepWarm::Count(1))), serde_json::json!({"environments": 1, "default": 0, "on": true}));
        assert_eq!(view(Some(KeepWarm::Auto)), serde_json::json!({"environments": "auto", "default": 0, "on": true}));
        let back: KeepView = serde_json::from_value(serde_json::json!({"environments": "auto", "default": 0, "on": true})).unwrap();
        assert_eq!(back.environments, Some(KeepWarm::Auto));
        assert!(keep_words(Some(KeepWarm::Auto)).starts_with("auto"));
        assert!(keep_words(Some(KeepWarm::Count(0))).starts_with("off"));
    }

}

//! Atomic routing updates shared by the VPS CLI and server.

use anyhow::Result;
use orbit_common::routes::Routes;

use crate::deploy::Ctx;
use crate::state::ROUTES_KEY;

/// Keep existing port assignments and reconcile them with the updated routes.
pub async fn update_routes<F>(ctx: &Ctx, mut change: F) -> Result<Routes>
where
    F: FnMut(Option<Routes>) -> Result<Routes>,
{
    ctx.store.update::<Routes, _>(ROUTES_KEY, |before| {
        let mut routes = change(before.clone())?;
        orbit_common::ports::keep(before.as_ref().unwrap_or(&Routes::default()), &mut routes, crate::retention::now());
        Ok(routes)
    }).await
}

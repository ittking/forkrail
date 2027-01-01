//! Location and identity of the published VPS release.

pub const RELEASES: &str = "https://github.com/ittking/orbit/releases/download";
pub const RELEASES_ENV: &str = "ORBIT_RELEASES_URL";

pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

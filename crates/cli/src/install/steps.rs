//! Helpers for preparing the VPS dashboard and migrating temporary objects.

/// Temporary store objects that expire. Backups omit these too.
pub const EXPIRING: [(&str, &str, i32); 3] = [
    ("orbit-optimized-images", "images/", 31),
    ("orbit-build-caches", "cache/", 7),
    ("orbit-drain-tests", "state/drain-tests/", 1),
];

/// Unpacks a .tar.gz with one top folder into `into`: that folder.
pub(crate) fn unpack(tarball: &std::path::Path, into: &std::path::Path) -> std::io::Result<std::path::PathBuf> {
    std::fs::create_dir_all(into)?;
    let file = std::fs::File::open(tarball)?;
    tar::Archive::new(flate2::read::GzDecoder::new(file)).unpack(into)?;
    let top = std::fs::read_dir(into)?.filter_map(Result::ok).find(|e| e.path().is_dir()).map(|e| e.path());
    Ok(top.unwrap_or_else(|| into.to_owned()))
}

/// A release's built dashboard is one build for every install: each publishes it as a deployment
/// of its own, with a new id (an id is only in the build's build.json), made by the installer.
pub(crate) fn fresh_build(dir: &std::path::Path, deployer: &str) -> anyhow::Result<()> {
    let path = dir.join("build.json");
    let mut build: serde_json::Value = serde_json::from_slice(&std::fs::read(&path)?)?;
    let object = build.as_object_mut().ok_or_else(|| anyhow::anyhow!("{} isn't an object", path.display()))?;
    object.insert("id".into(), orbit_common::random_hex(4).into());
    object.insert("deployer".into(), deployer.into());
    std::fs::write(&path, serde_json::to_vec_pretty(&build)?)?;
    Ok(())
}

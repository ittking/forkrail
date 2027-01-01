//! Paths for the local dashboard login.

use std::path::PathBuf;

pub fn path() -> Option<PathBuf> {
    let var = |name| std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from);
    // Windows keeps a program's settings in %APPDATA%, and has no HOME unless a shell like Git Bash
    // sets one: before HOME, so every terminal finds the same file.
    let base = var("XDG_CONFIG_HOME").or_else(|| if cfg!(windows) { var("APPDATA") } else { None }).or_else(|| var("HOME").map(|home| home.join(".config")))?;
    Some(base.join("orbit").join("config.json"))
}

/// Why there's no settings file: none of the variables [`path`] reads is set.
pub const NOWHERE: &str = if cfg!(windows) { "neither APPDATA nor HOME is set, so there's nowhere to keep orbit's settings" } else { "neither HOME nor XDG_CONFIG_HOME is set, so there's nowhere to keep orbit's settings" };

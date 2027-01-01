//! Detect the installed VPS and select the CPU for Linux deployment packages.

use std::path::Path;
use std::sync::LazyLock;

use anyhow::{Context, Result};
use aws_sdk_lambda::types::Architecture;

pub const SERVER_ENV: &str = "ORBIT_SERVER";

/// Where a server's setup leaves this program what it needs there: the store's address and
/// control's keys, for root alone (deploy/server/setup.sh).
const SERVER_FILE: &str = "/etc/orbit/cli.env";

/// On a server of one's own, as root, `orbit` works on that server's install without a login:
/// take its settings, but for those the shell has already. Nothing anywhere else.
///
/// # Safety
/// No other thread may be running, as with `std::env::set_var`.
pub unsafe fn adopt_server() {
    let Ok(settings) = std::fs::read_to_string(SERVER_FILE) else { return };
    for (name, value) in settings.lines().filter_map(|l| l.split_once('=')) {
        if std::env::var_os(name).is_none() {
            // SAFETY: the caller's.
            unsafe { std::env::set_var(name, value) };
        }
    }
}

/// Whether this process runs on the installed VPS, including its isolated builder.
pub fn on_server() -> bool {
    static SERVER: LazyLock<bool> = LazyLock::new(|| std::env::var(SERVER_ENV).is_ok_and(|v| v == "1"));
    *SERVER
}

/// The server's memory, in MB: what an app can have there at most.
pub fn memory_mb() -> u32 {
    let meminfo = std::fs::read_to_string("/proc/meminfo").unwrap_or_default();
    let kb = meminfo.lines().find_map(|l| l.strip_prefix("MemTotal:")?.split_whitespace().next()?.parse::<u64>().ok());
    kb.map_or(u32::MAX, |kb| (kb / 1024) as u32)
}

/// Whether this is a server's builder, in its box: on the system the apps' boxes have too. What it
/// builds with and hasn't got yet comes with its first run (`crates/server/src/tools.rs`).
pub fn in_servers_builder() -> bool {
    cfg!(target_os = "linux") && on_server()
        && std::env::var("AWS_LAMBDA_FUNCTION_NAME").as_deref() == Ok(orbit_common::install::BUILDER_FUNCTION)
        && std::env::var("AWS_LAMBDA_RUNTIME_API").is_ok_and(|at| at == format!("{}:{}", orbit_common::boxes::HOST_ADDRESS, orbit_common::boxes::BUILD_API_PORT))
}

/// A processor, by the name each tool has for it.
#[derive(Debug, PartialEq, Eq)]
pub struct Processor {
    /// The name used in deployment records.
    pub name: &'static str,
    /// Node's, npm's and sharp's.
    pub node: &'static str,
    pub go: &'static str,
    /// Rust's and pip's.
    pub machine: &'static str,
    /// An ELF file's.
    elf: u16,
}

const ARM64: Processor = Processor { name: "arm64", node: "arm64", go: "arm64", machine: "aarch64", elf: 183 };
const X86_64: Processor = Processor { name: "x86_64", node: "x64", go: "amd64", machine: "x86_64", elf: 62 };

/// Another processor than this one, by Rust's name for it: a release's dashboard is built for servers
/// of both kinds on one computer (deploy/server/web.sh). Only what has no programs of its own can be.
const PROCESSOR_ENV: &str = "ORBIT_SERVER_PROCESSOR";

/// The package target defaults to this CPU. Offline cross-builds can supply an explicit target.
pub fn processor() -> &'static Processor {
    static TARGET: LazyLock<&Processor> = LazyLock::new(|| {
        target_processor(std::env::consts::ARCH, std::env::var(PROCESSOR_ENV).ok().as_deref())
    });
    *TARGET
}

fn target_processor(host: &str, requested: Option<&str>) -> &'static Processor {
    match requested.unwrap_or(host) {
        "x86_64" => &X86_64,
        "aarch64" => &ARM64,
        other => panic!("unsupported VPS processor {other:?}; use aarch64 or x86_64"),
    }
}

pub fn architecture() -> Architecture {
    Architecture::from(target_processor(std::env::consts::ARCH, None).name)
}

impl Processor {
    /// Sharp's name for Linux on it.
    pub fn sharp(&self) -> String {
        format!("linux-{}", self.node)
    }

    /// Whether the file at `path` is a Linux program for it: a 64-bit little-endian ELF file.
    pub fn runs(&self, path: &Path) -> Result<bool> {
        let mut head = [0u8; 20];
        std::fs::File::open(path).and_then(|mut f| std::io::Read::read_exact(&mut f, &mut head)).with_context(|| format!("reading {}", path.display()))?;
        Ok(&head[..4] == b"\x7fELF" && head[4] == 2 && head[5] == 1 && u16::from_le_bytes([head[18], head[19]]) == self.elf)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_program_is_for_one_processor() {
        let path = std::env::temp_dir().join(format!("orbit-place-{}", orbit_common::random_hex(6)));
        for (elf, arm, x86) in [(183u16, true, false), (62, false, true), (40, false, false)] {
            let mut file = b"\x7fELF\x02\x01\x01".to_vec();
            file.resize(18, 0);
            file.extend(elf.to_le_bytes());
            std::fs::write(&path, file).unwrap();
            assert_eq!((ARM64.runs(&path).unwrap(), X86_64.runs(&path).unwrap()), (arm, x86));
        }
        std::fs::write(&path, "#!/bin/sh\necho this is a script\n").unwrap();
        assert!(!ARM64.runs(&path).unwrap());
        std::fs::remove_file(&path).unwrap();
        assert!(ARM64.runs(&path).is_err());
    }

    #[test]
    fn the_build_cpu_can_differ_from_the_terminal_cpu() {
        assert_eq!(target_processor("x86_64", None), &X86_64);
        assert_eq!(target_processor("aarch64", None), &ARM64);
        assert_eq!(target_processor("aarch64", Some("x86_64")), &X86_64);
        assert_eq!(target_processor("x86_64", Some("aarch64")), &ARM64);
    }
}

//! Host totals for the local console on Darwin, where /proc is absent.
use super::{Rows, room};
use serde_json::json;
use std::{path::Path, sync::OnceLock};

pub(super) fn read(rows: &mut Rows, disk: &Path) {
    static HOST: OnceLock<libc::mach_port_t> = OnceLock::new();
    // SAFETY: keep one host port for the process. Each output buffer has the
    // corresponding Darwin ABI type and the kernel's count in integer units.
    unsafe {
        let host = *HOST.get_or_init(|| libc::mach_host_self());
        let mut cpu: libc::host_cpu_load_info = std::mem::zeroed();
        let mut n = libc::HOST_CPU_LOAD_INFO_COUNT;
        let hz = libc::sysconf(libc::_SC_CLK_TCK);
        if hz > 0
            && libc::host_statistics(
                host,
                libc::HOST_CPU_LOAD_INFO,
                (&raw mut cpu).cast(),
                &mut n,
            ) == 0
        {
            for (mode, ticks) in ["user", "system", "idle", "nice"]
                .into_iter()
                .zip(cpu.cpu_ticks)
            {
                rows.add(
                    "cpu_seconds_total",
                    json!({"cpu":"all","mode":mode}),
                    ticks as f64 / hz as f64,
                );
            }
        }
        let size = libc::sysconf(libc::_SC_PAGESIZE);
        let pages = libc::sysconf(libc::_SC_PHYS_PAGES);
        let mut vm: libc::vm_statistics64 = std::mem::zeroed();
        let mut n = libc::HOST_VM_INFO64_COUNT;
        if size > 0
            && pages > 0
            && libc::host_statistics64(host, libc::HOST_VM_INFO64, (&raw mut vm).cast(), &mut n)
                == 0
        {
            let available = vm.free_count as f64 + vm.inactive_count as f64;
            rows.add("memory_total_bytes", json!({}), pages as f64 * size as f64);
            rows.add(
                "memory_available_bytes",
                json!({}),
                available.min(pages as f64) * size as f64,
            );
        }
        let mut load = [0.; 3];
        if libc::getloadavg(load.as_mut_ptr(), 3) == 3 {
            for (name, value) in ["load1", "load5", "load15"].into_iter().zip(load) {
                rows.add(name, json!({}), value);
            }
        }
        let mut time: libc::timespec = std::mem::zeroed();
        if libc::clock_gettime(libc::CLOCK_MONOTONIC_RAW, &mut time) == 0 {
            rows.add("uptime", json!({}), time.tv_sec as f64);
        }
    }
    if let Some((total, free)) = room(disk) {
        for (name, value) in [
            ("filesystem_total_bytes", total),
            ("filesystem_free_bytes", free),
            ("filesystem_used_bytes", total - free),
        ] {
            rows.add(name, json!({"mountpoint":"/", "role":"system"}), value);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn collects_local_host_counters() {
        let mut rows = Rows {
            text: String::new(),
            start: json!({}),
        };
        read(&mut rows, &std::env::temp_dir());
        let values: Vec<serde_json::Value> = rows
            .text
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        for name in [
            "memory_total_bytes",
            "memory_available_bytes",
            "filesystem_total_bytes",
            "uptime",
            "load1",
            "load5",
            "load15",
        ] {
            assert!(
                values
                    .iter()
                    .any(|v| v["name"] == name && v["value"].as_f64().unwrap() >= 0.),
                "{name}"
            );
        }
        assert!(values.iter().any(|v| v["name"] == "cpu_seconds_total"
            && v["tags"]["mode"] == "idle"
            && v["value"].as_f64().unwrap() > 0.));
    }
}

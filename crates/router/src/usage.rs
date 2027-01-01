//! Per-project physical resource counters. No pricing or budget enforcement.
use std::collections::HashMap;
use std::os::fd::OwnedFd;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::{Duration, Instant};

use orbit_common::meters::{self, Meter, Zone};

/// How often open invocations accrue.
pub const TICK: Duration = Duration::from_secs(1);
/// How often connections' kernel counts are read (one system call each).
const SAMPLE_EVERY: Duration = Duration::from_secs(2);

/// Owner of a resource measurement.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Owner {
    /// Empty for the install itself.
    pub project: Arc<str>,
    pub deployment: Arc<str>,
    /// Measurement location: the function's region for function time, the router's for bytes.
    pub region: Arc<str>,
}

impl Owner {
    pub fn new(project: &str, deployment: &str, region: &str) -> Self {
        Self { project: project.into(), deployment: deployment.into(), region: region.into() }
    }

    fn install(region: &str) -> Self {
        Self::new("", "", region)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
struct Key {
    owner: Owner,
    meter: Meter,
    zone: Option<Zone>,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Tally {
    pub quantity: u64,
}

/// One flushed count.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    pub project: Arc<str>,
    pub deployment: Arc<str>,
    pub region: Arc<str>,
    pub meter: Meter,
    pub zone: Option<Zone>,
    pub quantity: u64,
}

struct Open {
    owner: Owner,
    memory_mb: u64,
    meter: Meter,
    last: Instant,
}

pub struct Ledger {
    region: String,
    counts: Mutex<HashMap<Key, Tally>>,
    open: Mutex<HashMap<u64, Open>>,
    next: AtomicU64,
    conns: Mutex<Vec<Weak<Conn>>>,
}

static LEDGER: OnceLock<Arc<Ledger>> = OnceLock::new();

/// The router's ledger, for its region: set once at start (`init`); tests get one without.
pub fn ledger() -> &'static Arc<Ledger> {
    LEDGER.get_or_init(|| Arc::new(Ledger::new(String::new())))
}

pub fn init(region: &str) -> &'static Arc<Ledger> {
    LEDGER.get_or_init(|| Arc::new(Ledger::new(region.to_owned())))
}

impl Ledger {
    pub fn new(region: String) -> Self {
        Self {
            region,
            counts: Mutex::default(),
            open: Mutex::default(),
            next: AtomicU64::new(1),
            conns: Mutex::default(),
        }
    }

    pub fn region(&self) -> &str {
        &self.region
    }

    pub fn add(&self, owner: &Owner, meter: Meter, zone: Option<Zone>, quantity: u64) {
        if quantity == 0 {
            return;
        }
        let mut counts = self.counts.lock().unwrap();
        let tally = counts.entry(Key { owner: owner.clone(), meter, zone }).or_default();
        tally.quantity += quantity;
    }

    /// An invocation of a function with `memory_mb` has begun: one request now, and its time from
    /// now until the guard is dropped. `x86` for the builder's architecture.
    pub fn invocation(self: &Arc<Self>, owner: Owner, memory_mb: u32, x86: bool) -> Invocation {
        self.add(&owner, Meter::FnRequests, None, 1);
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let meter = if x86 { Meter::FnX86MbMs } else { Meter::FnMbMs };
        self.open.lock().unwrap().insert(id, Open { owner, memory_mb: u64::from(memory_mb.max(1)), meter, last: Instant::now() });
        Invocation { ledger: Arc::downgrade(self), id }
    }

    /// A new environment of `owner`'s function: the worker opened its env vars, one key operation.
    pub fn opened_env(&self, owner: &Owner) {
        self.add(owner, Meter::KmsDecrypts, None, 1);
    }

    /// `bytes` this router sent out to the internet itself for `owner` (such as log deliveries).
    pub fn sent_out(&self, owner: &Owner, bytes: u64) {
        if bytes > 0 {
            let wire = meters::on_wire(bytes);
            self.add(owner, Meter::EgressBytes, None, wire);
        }
    }

    /// One S3 request this router made for the install itself (its routing table, certificates,
    /// manifests and files): in the router's region, where its buckets are.
    pub fn s3(&self, meter: Meter) {
        self.add(&Owner::install(&self.region), meter, None, 1);
    }

    /// Accrue every open invocation's time to now.
    pub fn accrue(&self) {
        let now = Instant::now();
        let mut due = Vec::new();
        for open in self.open.lock().unwrap().values_mut() {
            let ms = now.duration_since(open.last).as_millis() as u64;
            if ms > 0 {
                open.last += Duration::from_millis(ms);
                due.push((open.owner.clone(), open.meter, ms * open.memory_mb));
            }
        }
        for (owner, meter, mb_ms) in due {
            self.add(&owner, meter, None, mb_ms);
        }
    }

    fn end(&self, id: u64) {
        let Some(open) = self.open.lock().unwrap().remove(&id) else { return };
        // Round the remaining duration to milliseconds.
        let ms = open.last.elapsed().as_millis() as u64 + 1;
        self.add(&open.owner, open.meter, None, ms * open.memory_mb);
    }

    /// Invocations open now.
    pub fn open_invocations(&self) -> usize {
        self.open.lock().unwrap().len()
    }

    /// A client connection: `socket` a second handle on it (`wire::hold`), `zone` where the
    /// visitor comes in (None if unknown: kept in the unknown group).
    pub fn client(&self, socket: Option<OwnedFd>, zone: Option<Zone>) -> Arc<Conn> {
        self.track(Conn::new(socket, Side::Client { zone }, Owner::install(&self.region)))
    }

    /// A worker's tunnel, all of it `owner`'s (whose region is the function's: a tunnel from
    /// another region has a separate counter).
    pub fn tunnel(&self, socket: Option<OwnedFd>, owner: Owner) -> Arc<Conn> {
        let side = Side::Tunnel { meter: self.tunnel_meter(&owner) };
        self.track(Conn::new(socket, side, owner))
    }

    fn tunnel_meter(&self, owner: &Owner) -> Meter {
        match self.region.is_empty() || owner.region.is_empty() || *owner.region == *self.region {
            true => Meter::TunnelBytes,
            false => Meter::InterRegionBytes,
        }
    }

    /// `sent` and `received` bytes of TCP payload between this router and `owner`'s worker on a
    /// connection that has ended (an egress connection: `tunnel.rs`).
    pub fn tunnel_bytes(&self, owner: &Owner, sent: u64, received: u64) {
        let wire = meters::on_wire(sent) + meters::acks_for(received) + meters::on_wire(received) + meters::acks_for(sent);
        self.add(owner, self.tunnel_meter(owner), None, wire);
    }

    fn track(&self, conn: Conn) -> Arc<Conn> {
        let conn = Arc::new(conn);
        let mut conns = self.conns.lock().unwrap();
        if conns.len() >= 1024 && conns.len().is_power_of_two() {
            conns.retain(|c| c.strong_count() > 0);
        }
        conns.push(Arc::downgrade(&conn));
        conn
    }

    /// Read every live connection's counts.
    pub fn sample(&self) {
        let conns: Vec<Arc<Conn>> = {
            let mut conns = self.conns.lock().unwrap();
            conns.retain(|c| c.strong_count() > 0);
            conns.iter().filter_map(Weak::upgrade).collect()
        };
        for conn in conns {
            conn.sample(self);
        }
    }

    /// A forwarded request and the bytes not yet sampled on its connection.
    pub fn edge_request(&self, owner: &Owner, zone: Option<Zone>, bytes_in: u64, bytes_out: u64) {
        self.add(owner, Meter::EdgeRequests, zone, 1);
        self.add(owner, Meter::EdgeBytes, zone, bytes_out);
        self.add(owner, Meter::EdgeOriginBytes, zone, bytes_in);
    }

    /// Periodic traffic samples for long-lived connections.
    pub fn edge_bytes(&self, owner: &Owner, zone: Option<Zone>, bytes_in: u64, bytes_out: u64) {
        self.add(owner, Meter::EdgeBytes, zone, bytes_out);
        self.add(owner, Meter::EdgeOriginBytes, zone, bytes_in);
    }

    fn visitor_bytes(&self, owner: &Owner, zone: Option<Zone>, out_wire: u64, in_wire: u64) {
        self.add(owner, Meter::EgressBytes, zone, out_wire);
        self.add(owner, Meter::IngressBytes, zone, in_wire);
    }

    pub fn flush(&self) -> Vec<Row> {
        let counts = std::mem::take(&mut *self.counts.lock().unwrap());
        let mut rows: Vec<Row> = counts
            .into_iter()
            .filter(|(_, t)| t.quantity > 0)
            .map(|(k, t)| Row { project: k.owner.project, deployment: k.owner.deployment, region: k.owner.region, meter: k.meter, zone: k.zone, quantity: t.quantity })
            .collect();
        rows.sort_by(|a, b| (&a.project, &a.deployment, a.meter.name()).cmp(&(&b.project, &b.deployment, b.meter.name())));
        rows
    }

    pub async fn run(self: Arc<Self>) {
        let mut tick = tokio::time::interval(TICK);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        let mut sampled = Instant::now();
        let mut flushed = Instant::now();
        loop {
            tick.tick().await;
            self.accrue();
            if sampled.elapsed() >= SAMPLE_EVERY {
                sampled = Instant::now();
                self.sample();
            }
            if flushed.elapsed() >= Duration::from_secs(10) {
                self.send(self.flush());
                flushed = Instant::now();
            }
        }
    }

    /// At shutdown, before the sink's last send: everything counted so far, open invocations to
    /// now and every connection's last bytes included, so a restart loses nothing.
    pub fn finish(&self) {
        self.accrue();
        self.sample();
        let rows = self.flush();
        tracing::info!(rows = rows.len(), open = self.open_invocations(), "resources counted to the end");
        self.send(rows);
    }

    fn send(&self, rows: Vec<Row>) {
        if let Some(sink) = crate::sink::get() {
            let time = unix_now();
            for row in &rows {
                sink.usage(time, row);
            }
        } else {
            // No ClickHouse (a local run): the rows go to the router's own log.
            for row in &rows {
                tracing::debug!(
                    project = &*row.project,
                    deployment = &*row.deployment,
                    region = &*row.region,
                    meter = row.meter.name(),
                    zone = row.zone.map(|z| z.name()),
                    quantity = row.quantity,
                    "resources"
                );
            }
        }
    }
}

/// An open invocation's time, accrued until this is dropped.
pub struct Invocation {
    ledger: Weak<Ledger>,
    id: u64,
}

impl Drop for Invocation {
    fn drop(&mut self) {
        if let Some(ledger) = self.ledger.upgrade() {
            ledger.end(self.id);
        }
    }
}

enum Side {
    Client { zone: Option<Zone> },
    Tunnel { meter: Meter },
}

struct ConnState {
    socket: Option<OwnedFd>,
    /// The kernel's totals at the last read.
    read: crate::wire::Bytes,
    /// What each owner's requests and responses carried since the last read (HTTP-level bytes,
    /// only to share the connection's out between them).
    served: Vec<(Owner, u64)>,
    /// Whom the connection's bytes go to when no request carried any since the last read.
    last: Owner,
}

/// A connection whose bytes are on the ledger.
pub struct Conn {
    side: Side,
    state: Mutex<ConnState>,
}

impl Conn {
    fn new(socket: Option<OwnedFd>, side: Side, owner: Owner) -> Self {
        Self { side, state: Mutex::new(ConnState { socket, read: crate::wire::Bytes::default(), served: Vec::new(), last: owner }) }
    }

    /// A request on this connection, `owner`'s, carried `bytes` (request and response, as HTTP
    /// sees them): what the connection's bytes are shared by.
    pub fn served(&self, owner: &Owner, bytes: u64) {
        let mut state = self.state.lock().unwrap();
        state.last = owner.clone();
        match state.served.iter_mut().find(|(o, _)| o == owner) {
            Some((_, b)) => *b += bytes.max(1),
            None => state.served.push((owner.clone(), bytes.max(1))),
        }
    }

    fn sample(&self, ledger: &Ledger) {
        let (sent, received) = {
            let mut state = self.state.lock().unwrap();
            let Some(socket) = &state.socket else { return };
            let Some(now) = crate::wire::bytes(socket) else { return };
            let delta = (now.sent.saturating_sub(state.read.sent), now.received.saturating_sub(state.read.received));
            // The highest seen: what was queued and then dropped (a reset) is counted once, not
            // again as it's sent on an older kernel's counts.
            state.read = crate::wire::Bytes { sent: state.read.sent.max(now.sent), received: state.read.received.max(now.received) };
            delta
        };
        self.record_traffic(ledger, sent, received);
    }

    /// `sent` and `received` more bytes of TCP payload, shared by what the period's requests carried.
    fn record_traffic(&self, ledger: &Ledger, sent: u64, received: u64) {
        let mut state = self.state.lock().unwrap();
        if sent == 0 && received == 0 {
            return;
        }
        let served = std::mem::take(&mut state.served);
        // On the wire: each direction's segments with their headers, and the acknowledgements of
        // the other's.
        let out_wire = meters::on_wire(sent) + meters::acks_for(received);
        let in_wire = meters::on_wire(received) + meters::acks_for(sent);
        let shares: Vec<(Owner, u64)> = if served.is_empty() { vec![(state.last.clone(), 1)] } else { served };
        drop(state);
        let total: u64 = shares.iter().map(|(_, w)| w).sum();
        let (mut out_left, mut in_left) = (out_wire, in_wire);
        for (i, (owner, weight)) in shares.iter().enumerate() {
            // The last share takes what rounding left, so nothing is lost or counted twice.
            let (out, inn) = match i + 1 == shares.len() {
                true => (out_left, in_left),
                false => (
                    (u128::from(out_wire) * u128::from(*weight) / u128::from(total)) as u64,
                    (u128::from(in_wire) * u128::from(*weight) / u128::from(total)) as u64,
                ),
            };
            out_left -= out;
            in_left -= inn;
            match &self.side {
                Side::Client { zone } => ledger.visitor_bytes(owner, *zone, out, inn),
                Side::Tunnel { meter } => ledger.add(owner, *meter, None, out + inn),
            }
        }
    }

    /// The connection ended: its last counts, and its handle on the socket let go (the
    /// connection isn't fully closed while it's held).
    pub fn close(&self, ledger: &Ledger) {
        self.sample(ledger);
        self.state.lock().unwrap().socket = None;
    }
}

fn unix_now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs())
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_kernel_sample_keeps_pending_project_shares() {
        let metrics = Ledger::new("local".into());
        let conn = metrics.client(None, None);
        conn.served(&Owner::new("site", "v1", "local"), 1);
        conn.record_traffic(&metrics, 0, 0);
        conn.served(&Owner::new("api", "v2", "local"), 3);
        conn.record_traffic(&metrics, 1024, 0);
        let rows = metrics.flush();
        let out = |name: &str| rows.iter().filter(|r| r.project.as_ref() == name && r.meter == Meter::EgressBytes).map(|r| r.quantity).sum::<u64>();
        assert_eq!(out("site"), meters::on_wire(1024) / 4);
        assert_eq!(out("site") + out("api"), meters::on_wire(1024));
    }

    #[test]
    fn traffic_is_grouped_by_project_and_resets_after_flush() {
        let metrics = Ledger::new("local".to_string());
        let a = Owner::new("site", "v1", "local");
        let b = Owner::new("api", "v2", "local");
        metrics.visitor_bytes(&a, None, 80, 10);
        metrics.visitor_bytes(&a, None, 40, 25);
        metrics.visitor_bytes(&b, None, 15, 0);
        let rows = metrics.flush();
        assert_eq!(rows.len(), 3);
        assert!(rows.iter().any(|r| r.project.as_ref() == "site" && r.meter == Meter::EgressBytes && r.quantity == 120));
        assert!(rows.iter().any(|r| r.project.as_ref() == "site" && r.meter == Meter::IngressBytes && r.quantity == 35));
        assert!(metrics.flush().is_empty());
    }
}

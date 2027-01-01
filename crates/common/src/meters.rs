//! Physical counters collected by the VPS router.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Meter {
    /// Configured memory multiplied by execution time, in MB-ms.
    FnMbMs,
    /// Builder memory multiplied by execution time, in MB-ms.
    FnX86MbMs,
    /// Worker invocations.
    FnRequests,
    /// Outgoing traffic, including packet overhead.
    EgressBytes,
    /// Incoming traffic, including packet overhead.
    IngressBytes,
    /// Traffic between the router and workers in both directions.
    TunnelBytes,
    /// Out of the router's region to another (the peer cache, cross-region invokes, logs).
    InterRegionBytes,
    /// A function's own calls to the internet, from its environment.
    FnEgressBytes,
    S3Get,
    S3Put,
    /// KMS decrypts (each new environment opens its sealed env vars once).
    KmsDecrypts,
    /// HTTPS requests through a forwarding proxy.
    EdgeRequests,
    /// Response bytes forwarded to visitors, including estimated headers.
    EdgeBytes,
    /// Request bytes sent to the router by a forwarding proxy.
    EdgeOriginBytes,
    /// Number of 64 KiB queue request units.
    QueueRequests,
    /// Queue messages, delivery acknowledgements and lease changes.
    QueueOperations,
    /// Queue and workflow table operations in 1 KiB write and 4 KiB read units.
    TableWrites,
    TableReads,
    /// Delayed messages and workflow runs.
    SchedulerRuns,
    /// Workflow events.
    WorkflowEvents,
    /// Workflows' bytes written (events, steps, hooks, streams): for Usage too.
    WorkflowBytes,
    /// Storage used by completed workflows, in MB-hours.
    WorkflowStorageMbH,
}

impl Meter {
    /// Its name in the ledger's rows.
    pub fn name(self) -> &'static str {
        match self {
            Meter::FnMbMs => "fn_mb_ms",
            Meter::FnX86MbMs => "fn_x86_mb_ms",
            Meter::FnRequests => "fn_requests",
            Meter::EgressBytes => "egress_bytes",
            Meter::IngressBytes => "ingress_bytes",
            Meter::TunnelBytes => "tunnel_bytes",
            Meter::InterRegionBytes => "inter_region_bytes",
            Meter::FnEgressBytes => "fn_egress_bytes",
            Meter::S3Get => "s3_get",
            Meter::S3Put => "s3_put",
            Meter::KmsDecrypts => "kms_decrypts",
            Meter::EdgeRequests => "edge_requests",
            Meter::EdgeBytes => "edge_bytes",
            Meter::EdgeOriginBytes => "edge_origin_bytes",
            Meter::QueueRequests => "queue_requests",
            Meter::QueueOperations => "queue_operations",
            Meter::TableWrites => "table_writes",
            Meter::TableReads => "table_reads",
            Meter::SchedulerRuns => "scheduler_runs",
            Meter::WorkflowEvents => "workflow_events",
            Meter::WorkflowBytes => "workflow_bytes",
            Meter::WorkflowStorageMbH => "workflow_storage_mb_h",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Zone {
    NA,
    EU,
    AP,
    IN,
    KR,
    ME,
    SA,
    ZA,
    AU,
}

impl Zone {
    pub fn name(self) -> &'static str {
        match self {
            Zone::NA => "NA",
            Zone::EU => "EU",
            Zone::AP => "AP",
            Zone::IN => "IN",
            Zone::KR => "KR",
            Zone::ME => "ME",
            Zone::SA => "SA",
            Zone::ZA => "ZA",
            Zone::AU => "AU",
        }
    }

    /// Group visitors by country for network statistics. Unknown codes stay ungrouped.
    pub fn of_country(country: &str) -> Option<Zone> {
        let c = country.to_ascii_uppercase();
        let c = c.as_str();
        Some(match c {
            "US" | "CA" | "MX" | "GT" | "BZ" | "SV" | "HN" | "NI" | "CR" | "PA" | "CU" | "JM" | "HT" | "DO" | "PR" | "BS" | "TT" | "BB" | "AG" | "DM"
            | "GD" | "KN" | "LC" | "VC" | "AW" | "CW" | "KY" | "BM" | "VI" | "VG" | "TC" | "GL" | "PM" | "SX" | "BQ" | "MF" | "BL" | "AI" | "MS"
            | "GP" | "MQ" => Zone::NA,
            "AR" | "BO" | "BR" | "CL" | "CO" | "EC" | "GY" | "PY" | "PE" | "SR" | "UY" | "VE" | "GF" | "FK" => Zone::SA,
            "AE" | "SA" | "QA" | "BH" | "KW" | "OM" | "IL" | "JO" | "LB" | "IQ" | "IR" | "SY" | "YE" | "PS" | "EG" => Zone::ME,
            "IN" | "BD" | "LK" | "NP" | "PK" | "BT" | "MV" => Zone::IN,
            "KR" => Zone::KR,
            "AU" | "NZ" | "FJ" | "PG" | "NC" | "SB" | "VU" | "WS" | "TO" | "PF" => Zone::AU,
            "JP" | "CN" | "HK" | "MO" | "TW" | "SG" | "MY" | "TH" | "VN" | "PH" | "ID" | "KH" | "LA" | "MM" | "BN" | "TL" | "MN" | "KP" | "KZ" | "UZ"
            | "KG" | "TJ" | "TM" | "AF" | "GU" | "MP" | "PW" | "FM" | "MH" => Zone::AP,
            // Africa south of the Sahara (Johannesburg's and Cape Town's edges).
            "ZA" | "NA" | "BW" | "ZW" | "ZM" | "MZ" | "MW" | "LS" | "SZ" | "MG" | "MU" | "AO" | "KE" | "TZ" | "UG" | "RW" | "BI" | "ET" | "SO" | "DJ"
            | "ER" | "SS" | "SD" | "CD" | "CG" | "GA" | "CM" | "CF" | "TD" | "NG" | "GH" | "CI" | "SN" | "ML" | "BF" | "NE" | "GN" | "SL" | "LR" | "TG"
            | "BJ" | "GM" | "GW" | "CV" | "ST" | "GQ" | "MR" | "KM" | "SC" | "RE" | "YT" => Zone::ZA,
            // Europe, with Russia, Turkey, the Caucasus and North Africa (Europe's edges).
            c if c.len() == 2 && c.bytes().all(|b| b.is_ascii_uppercase()) && EUROPE.contains(&c) => Zone::EU,
            _ => return None,
        })
    }
}

const EUROPE: [&str; 57] = [
    "AD", "AL", "AM", "AT", "AX", "AZ", "BA", "BE", "BG", "BY", "CH", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FO", "FR", "GB", "GE", "GG", "GI", "GR",
    "HR", "HU", "IE", "IM", "IS", "IT", "JE", "LI", "LT", "LU", "LV", "MC", "MD", "ME", "MK", "MT", "NL", "NO", "PL", "PT", "RO", "RS", "RU", "SE", "SI",
    "SK", "SM", "TR", "UA", "VA", "XK", "MA",
];
/// Bytes on the wire for `payload` bytes of TCP payload one way: each segment's IP and TCP headers
/// (20 + 32 with timestamps) for a segment of at most `MSS` bytes.
pub fn on_wire(payload: u64) -> u64 {
    const MSS: u64 = 1448;
    const HEADERS: u64 = 52;
    payload + payload.div_ceil(MSS) * HEADERS
}

/// The bytes the other way that acknowledge `payload` (a bare ACK of 52 bytes for every two
/// segments, as delayed ACKs go).
pub fn acks_for(payload: u64) -> u64 {
    const MSS: u64 = 1448;
    payload.div_ceil(MSS).div_ceil(2) * 52
}

// 🔍 SEARCH: "discover_local_databases" | "TCP port probe" | "local database detection"
// CRITICAL for next agent:
// 1) Uses 300ms TCP connect_timeout per port — safe, does not block long
// 2) rayon par_iter probes all ports in parallel — total wall time ≤ 300ms
// 3) status="running" if port accepts TCP; "notFound" if refused/timeout
// 4) Does NOT do process/service inspection — port probe only (cross-platform)
// 5) MySQL port 3306 appears twice (mysql + mariadb) — both get separate entries

use rayon::prelude::*;
use serde::Serialize;
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LocalDatabaseCandidate {
    pub provider: String,
    pub title: String,
    pub status: String,
    pub host: String,
    pub port: u16,
    pub note: String,
    pub confidence: String,
}

/// Probes all known database ports in parallel.
/// Returns one entry per provider regardless of found status.
#[tauri::command]
pub fn discover_local_databases() -> Vec<LocalDatabaseCandidate> {
    // (provider_id, display_title, default_port)
    // 🔍 SEARCH: "db discovery targets" — update this list when adding new drivers
    const TARGETS: &[(&str, &str, u16)] = &[
        ("postgresql", "PostgreSQL", 5432),
        ("mysql",      "MySQL",      3306),
        ("mariadb",    "MariaDB",    3306),
        ("mongodb",    "MongoDB",    27017),
        ("redis",      "Redis",      6379),
        ("oracle",     "Oracle DB",  1521),
        ("cassandra",  "Cassandra",  9042),
    ];

    TARGETS
        .par_iter()
        .map(|(provider, title, port)| {
            let found = probe_tcp_port(*port);
            LocalDatabaseCandidate {
                provider: provider.to_string(),
                title: title.to_string(),
                status: if found { "running".to_string() } else { "notFound".to_string() },
                host: "localhost".to_string(),
                port: *port,
                note: if found {
                    format!("Port {} is open on localhost", port)
                } else {
                    format!("Port {} is not responding on localhost", port)
                },
                confidence: "medium".to_string(),
            }
        })
        .collect()
}

fn probe_tcp_port(port: u16) -> bool {
    let addr: SocketAddr = match format!("127.0.0.1:{}", port).parse() {
        Ok(a) => a,
        Err(_) => return false,
    };
    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
}

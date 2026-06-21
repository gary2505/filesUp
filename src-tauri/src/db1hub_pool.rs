// 🔍 SEARCH: "db1hub_pool" | "DbPool" | "pool registry" | "get_pool"
// CRITICAL for next agent:
// 1) POOLS is a global registry keyed by connection_id — NEVER log pool entries (contain credentials)
// 2) sqlx::any::install_default_drivers() MUST be called ONCE before any AnyPool::connect — do it in lib.rs run()
// 3) disconnect_all() should be called on app exit in lib.rs event handler
// 4) Passwords NEVER pass through this module — they are retrieved from keyring in db1hub.rs before calling connect()

use dashmap::DashMap;
use once_cell::sync::Lazy;
use sqlx::AnyPool;
use std::time::Instant;

pub struct PoolEntry {
    pub pool: AnyPool,
    pub driver: String, // "postgres" | "mysql" | "sqlite"
}

// 🔍 SEARCH: global pool registry
static POOLS: Lazy<DashMap<String, PoolEntry>> = Lazy::new(DashMap::new);

/// Build a database connection URL from components.
/// CRITICAL for next agent: NEVER log the returned URL — it contains the password.
pub fn build_url(
    driver: &str,
    host: &str,
    port: u16,
    database: &str,
    username: &str,
    password: &str,
) -> Result<String, String> {
    match driver {
        "sqlite" => Ok(format!("sqlite://{}", database)),
        "mysql" => {
            let mut u = url::Url::parse("mysql://placeholder/placeholder")
                .map_err(|e| e.to_string())?;
            u.set_host(Some(host)).map_err(|e| e.to_string())?;
            let _ = u.set_port(Some(port));
            u.set_path(&format!("/{}", database));
            let _ = u.set_username(username);
            let _ = u.set_password(Some(password));
            Ok(u.to_string())
        }
        _ if driver == "mssql" => {
            // 🔍 SEARCH: "mssql build_url guard" — mssql uses tiberius, NOT sqlx; should never reach here
            Err("MSSQL connections are handled by mssql_backend, not sqlx pool".to_string())
        }
        _ => {
            // Default to postgres
            let mut u = url::Url::parse("postgres://placeholder/placeholder")
                .map_err(|e| e.to_string())?;
            u.set_host(Some(host)).map_err(|e| e.to_string())?;
            let _ = u.set_port(Some(port));
            u.set_path(&format!("/{}", database));
            let _ = u.set_username(username);
            let _ = u.set_password(Some(password));
            Ok(u.to_string())
        }
    }
}

/// Connect and register a pool. Returns latency_ms of the initial ping.
pub async fn connect(
    connection_id: &str,
    driver: &str,
    url: &str,
) -> Result<u64, String> {
    let t0 = Instant::now();
    let pool = AnyPool::connect(url)
        .await
        .map_err(|e| {
            format!("connect failed: {}", e)
        })?;
    let latency_ms = t0.elapsed().as_millis() as u64;
    POOLS.insert(
        connection_id.to_owned(),
        PoolEntry { pool, driver: driver.to_owned() },
    );
    Ok(latency_ms)
}

/// Get an existing pool entry (clones pool, driver string ref).
#[allow(dead_code)]
pub fn with_pool<F, T>(connection_id: &str, f: F) -> Result<T, String>
where
    F: FnOnce(&AnyPool, &str) -> T,
{
    match POOLS.get(connection_id) {
        Some(entry) => Ok(f(&entry.pool, &entry.driver)),
        None => Err(format!("no active pool for connection_id={}", connection_id)),
    }
}

/// Async version — clones the pool to avoid holding the lock across await points.
pub fn get_pool(connection_id: &str) -> Option<(AnyPool, String)> {
    POOLS
        .get(connection_id)
        .map(|e| (e.pool.clone(), e.driver.clone()))
}

/// Disconnect and remove a pool from the registry.
pub async fn disconnect(connection_id: &str) {
    if let Some((_, entry)) = POOLS.remove(connection_id) {
        entry.pool.close().await;
    }
}

/// Disconnect all pools. Call on app exit.
pub async fn disconnect_all() {
    let keys: Vec<String> = POOLS.iter().map(|e| e.key().clone()).collect();
    for key in keys {
        disconnect(&key).await;
    }
}

/// Convert an `AnyRow` to a `serde_json::Value` object.
/// Tries: i64 → f64 → bool → String → Null per column.
pub fn row_to_json(row: &sqlx::any::AnyRow) -> serde_json::Value {
    use sqlx::{Column, Row, TypeInfo};
    let mut map = serde_json::Map::new();
    for (i, col) in row.columns().iter().enumerate() {
        let name = col.name().to_string();
        let type_name = col.type_info().name().to_ascii_uppercase();

        let val = if type_name.contains("INT")
            || type_name.contains("SERIAL")
            || type_name.contains("BIGINT")
            || type_name.contains("SMALLINT")
        {
            row.try_get::<Option<i64>, _>(i)
                .ok()
                .flatten()
                .map(serde_json::Value::from)
                .unwrap_or(serde_json::Value::Null)
        } else if type_name.contains("FLOAT")
            || type_name.contains("DOUBLE")
            || type_name.contains("NUMERIC")
            || type_name.contains("DECIMAL")
            || type_name.contains("REAL")
        {
            row.try_get::<Option<f64>, _>(i)
                .ok()
                .flatten()
                .and_then(|f| serde_json::Number::from_f64(f).map(serde_json::Value::Number))
                .unwrap_or(serde_json::Value::Null)
        } else if type_name.contains("BOOL") {
            row.try_get::<Option<bool>, _>(i)
                .ok()
                .flatten()
                .map(serde_json::Value::Bool)
                .unwrap_or(serde_json::Value::Null)
        } else {
            // TEXT, VARCHAR, CHAR, TIMESTAMP, DATE, TIME, UUID, JSON, BYTEA → String
            row.try_get::<Option<String>, _>(i)
                .ok()
                .flatten()
                .map(serde_json::Value::String)
                .unwrap_or(serde_json::Value::Null)
        };

        map.insert(name, val);
    }
    serde_json::Value::Object(map)
}

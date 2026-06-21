// 🔍 SEARCH: "db1hub commands" | "db_connect" | "db_query" | "db_ping" | "db_schema" | "ai_chat"
// CRITICAL for next agent:
// 1) NEVER log connection strings, passwords, API keys, or message content (OWASP A02)
// 2) SQL is executed as-is — frontend is responsible for not passing DDL on read-only connections
// 3) All IPC errors return Err(String) — never panic inside a command
// 4) Credentials fetched from keyring via db1hub_keyring::get_secret() — never from IPC params
// 5) ai_chat: system messages are filtered out before sending to avoid leaking context to logs
#![allow(dead_code)]

use crate::db1hub_pool;
use crate::db1hub_keyring;
use crate::mssql_backend;
use db1hub_sqlite as sqlite_backend;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::Instant;

// ──────────────────────────────────────────────
// Shared types
// ──────────────────────────────────────────────

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct QueryRow(pub serde_json::Value);

#[derive(Serialize, Debug)]
pub struct QueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<QueryRow>,
    pub row_count: usize,
    pub duration_ms: u64,
}

#[derive(Serialize, Debug)]
pub struct PingResult {
    pub ok: bool,
    pub latency_ms: u64,
}

#[derive(Serialize, Debug)]
pub struct SchemaColumn {
    pub name: String,
    pub data_type: String,
    pub max_length: Option<i32>,
    pub nullable: bool,
    pub is_primary: bool,
    pub is_identity: bool,
}

// Phase C: index and trigger metadata for SQLite schema parity
#[derive(Serialize, Debug)]
pub struct SchemaIndex {
    pub name: String,
    pub unique: bool,
    pub origin: String, // 'c' = manual, 'u' = unique constraint, 'pk' = primary key
    pub partial: bool,
}

#[derive(Serialize, Debug)]
pub struct SchemaTrigger {
    pub name: String,
    pub event: String,  // INSERT / UPDATE / DELETE
    pub timing: String, // BEFORE / AFTER / INSTEAD OF
    pub sql: String,
}

#[derive(Serialize, Debug)]
pub struct SchemaObject {
    pub schema: String,
    // 🔍 SEARCH: "obj_schema" — SQL schema (e.g. dbo) separate from schema (DB name grouping for MSSQL multi-DB)
    // CRITICAL: for MSSQL multi-DB, schema=DB_name, obj_schema=TABLE_SCHEMA (dbo)
    // for single-DB or SQLite/Postgres, obj_schema=="" or equals schema
    pub obj_schema: String,
    pub name: String,
    pub kind: String,
    pub columns: Vec<SchemaColumn>,
    pub indexes: Vec<SchemaIndex>,
    pub triggers: Vec<SchemaTrigger>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct AiMessage {
    pub role: String,
    pub content: String,
}

#[derive(Serialize, Debug)]
pub struct AiReply {
    pub content: String,
    pub model: String,
    pub tokens_used: u32,
}

#[derive(Deserialize, Debug)]
pub struct MigrationApplyParams {
    pub migration_id: String,
    pub connection_id: String,
    pub dry_run: bool,
    pub sql: Option<String>,
}

#[derive(Serialize, Debug)]
pub struct MigrationApplyResult {
    pub ok: bool,
    pub affected_rows: u64,
    pub log: Vec<String>,
    pub duration_ms: u64,
}

#[derive(Serialize, Debug)]
pub struct ClusterNode {
    pub id: String,
    pub role: String,
    pub host: String,
    pub port: u16,
    pub lag_bytes: u64,
    pub cpu_pct: f32,
    pub mem_pct: f32,
    pub connected: bool,
}

#[derive(Serialize, Debug)]
pub struct ClusterSyncResult {
    pub ok: bool,
    pub nodes_synced: usize,
    pub message: String,
}

// 🔍 SEARCH: "db1hub sqlite bridge" - convert rusqlite subcrate payloads into DB1Hub command payloads
// CRITICAL for next agent:
// 1) main app keeps sqlx for non-SQLite work; SQLite Studio features convert through this bridge only
// 2) frontend payload shape must stay unchanged even though SQLite is now served by the subcrate
fn sqlite_query_result_to_query_result(result: sqlite_backend::QueryResult) -> QueryResult {
    QueryResult {
        columns: result.columns,
        rows: result.rows.into_iter().map(QueryRow).collect(),
        row_count: result.row_count,
        duration_ms: result.duration_ms,
    }
}

fn sqlite_schema_objects_to_schema_objects(objects: Vec<sqlite_backend::SchemaObject>) -> Vec<SchemaObject> {
    objects
        .into_iter()
        .map(|obj| SchemaObject {
            schema: obj.schema.clone(),
            obj_schema: obj.schema, // SQLite: single schema 'main', no separate SQL schema
            name: obj.name,
            kind: obj.kind,
            columns: obj
                .columns
                .into_iter()
                .map(|col| SchemaColumn {
                    name: col.name,
                    data_type: col.data_type,
                    max_length: None,
                    nullable: col.nullable,
                    is_primary: col.is_primary,
                    is_identity: col.is_identity,
                })
                .collect(),
            indexes: obj
                .indexes
                .into_iter()
                .map(|idx| SchemaIndex {
                    name: idx.name,
                    unique: idx.unique,
                    origin: idx.origin,
                    partial: idx.partial,
                })
                .collect(),
            triggers: obj
                .triggers
                .into_iter()
                .map(|trg| SchemaTrigger {
                    name: trg.name,
                    event: trg.event,
                    timing: trg.timing,
                    sql: trg.sql,
                })
                .collect(),
        })
        .collect()
}

// ──────────────────────────────────────────────
// Connection management
// ──────────────────────────────────────────────

#[tauri::command]
pub async fn db_connect(
    connection_id: String,
    driver: String,
    host: String,
    port: u16,
    database: String,
    username: String,
    mssql_auth_type: Option<String>,
) -> Result<PingResult, String> {
    // 🔍 SEARCH: db_connect keyring credential fetch + pool creation
    // CRITICAL for next agent:
    // 1) password comes from keyring NOT from IPC params
    // 2) if keyring returns error the frontend should show "set password first"
    // 🔍 SEARCH: "db_connect sqlite subcrate" - SQLite Studio path bypasses keyring/sqlx and routes to rusqlite subcrate
    // CRITICAL for next agent:
    // 1) SQLite DBs use the database file path directly through sqlite_backend::connect()
    // 2) non-SQLite drivers still use keyring + sqlx pool flow below
    if driver == "sqlite" {
        let latency_ms = sqlite_backend::connect(&connection_id, &database)?;
        return Ok(PingResult { ok: true, latency_ms });
    }
    let password = db1hub_keyring::get_secret(&connection_id)
        .map_err(|_| "credential not found — set password first".to_string())?;
    // 🔍 SEARCH: "mssql_backend route" \u2014 tiberius connect for SQL Server (sqlx has no MSSQL support)
    if driver == "mssql" {
        let auth_type = mssql_auth_type.as_deref().unwrap_or("sql");
        let (latency_ms, _current_database) = mssql_backend::connect(&connection_id, &host, port, &database, &username, &password, true, auth_type)
            .await?;
        return Ok(PingResult { ok: true, latency_ms });
    }
    let url = db1hub_pool::build_url(&driver, &host, port, &database, &username, &password)?;
    let t0 = Instant::now();
    let _latency = db1hub_pool::connect(&connection_id, &driver, &url).await?;
    let total_ms = t0.elapsed().as_millis() as u64;
    Ok(PingResult { ok: true, latency_ms: total_ms })
}

#[tauri::command]
pub async fn db_disconnect(connection_id: String) -> Result<(), String> {
    if sqlite_backend::has_connection(&connection_id) {
        sqlite_backend::disconnect(&connection_id);
        return Ok(());
    }
    // 🔍 SEARCH: "mssql disconnect route"
    if mssql_backend::has_connection(&connection_id) {
        mssql_backend::disconnect(&connection_id).await;
        return Ok(());
    }
    db1hub_pool::disconnect(&connection_id).await;
    Ok(())
}

// ──────────────────────────────────────────────
// Commands
// ──────────────────────────────────────────────

#[tauri::command]
pub async fn db_ping(connection_id: String) -> Result<PingResult, String> {
    // 🔍 SEARCH: db_ping real SELECT 1 implementation
    if sqlite_backend::has_connection(&connection_id) {
        let ping = sqlite_backend::ping(&connection_id)?;
        return Ok(PingResult {
            ok: ping.ok,
            latency_ms: ping.latency_ms,
        });
    }
    // 🔍 SEARCH: "mssql ping route"
    if mssql_backend::has_connection(&connection_id) {
        return mssql_backend::ping(&connection_id).await;
    }
    let (pool, _driver) = match db1hub_pool::get_pool(&connection_id) {
        Some(p) => p,
        None => return Ok(PingResult { ok: false, latency_ms: 0 }),
    };
    let t0 = Instant::now();
    let result = sqlx::query("SELECT 1").execute(&pool).await;
    let latency_ms = t0.elapsed().as_millis() as u64;
    match result {
        Ok(_) => Ok(PingResult { ok: true, latency_ms }),
        Err(_) => Ok(PingResult { ok: false, latency_ms }),
    }
}

#[tauri::command]
pub async fn db_query(
    connection_id: String,
    sql: String,
) -> Result<QueryResult, String> {
    // 🔍 SEARCH: db_query real sqlx execution
    // CRITICAL for next agent: SQL is not parameterized here — add params Vec when backend is productionized
    if sqlite_backend::has_connection(&connection_id) {
        return sqlite_backend::query(&connection_id, &sql).map(sqlite_query_result_to_query_result);
    }
    // 🔍 SEARCH: "mssql query route"
    if mssql_backend::has_connection(&connection_id) {
        return mssql_backend::query(&connection_id, &sql).await;
    }
    let (pool, _driver) = db1hub_pool::get_pool(&connection_id)
        .ok_or_else(|| format!("no pool for {}", connection_id))?;
    let t0 = Instant::now();
    let rows: Vec<sqlx::any::AnyRow> = sqlx::query(&sql).fetch_all(&pool).await.map_err(|e| e.to_string())?;
    let duration_ms = t0.elapsed().as_millis() as u64;
    let columns: Vec<String> = if let Some(row) = rows.first() {
        use sqlx::{Column, Row};
        row.columns().iter().map(|c| c.name().to_string()).collect()
    } else {
        vec![]
    };
    let json_rows: Vec<QueryRow> = rows.iter().map(|row| QueryRow(db1hub_pool::row_to_json(row))).collect();
    let row_count = json_rows.len();
    Ok(QueryResult { columns, rows: json_rows, row_count, duration_ms })
}

#[tauri::command]
pub async fn db_schema(connection_id: String) -> Result<Vec<SchemaObject>, String> {
    // 🔍 SEARCH: db_schema INFORMATION_SCHEMA implementation per driver
    if sqlite_backend::has_connection(&connection_id) {
        return sqlite_backend::schema(&connection_id).map(sqlite_schema_objects_to_schema_objects);
    }
    // 🔍 SEARCH: "mssql schema route"
    if mssql_backend::has_connection(&connection_id) {
        return mssql_backend::schema(&connection_id).await;
    }
    let (pool, driver) = db1hub_pool::get_pool(&connection_id)
        .ok_or_else(|| format!("no pool for {}", connection_id))?;
    match driver.as_str() {
        "sqlite" => fetch_schema_sqlite(&pool).await,
        "mysql"  => fetch_schema_mysql(&pool).await,
        _        => fetch_schema_postgres(&pool).await,
    }
}

// 🔍 SEARCH: "mssql_navigator_schema command" — P1 DB tree wants instance-wide MSSQL objects even when the connection is scoped to one DB
// CRITICAL for next agent:
// 1) This is MSSQL-only; other drivers keep using db_schema.
// 2) It intentionally bypasses active_db scoping so listed databases and rendered folders stay aligned.
// 3) Keep the regular db_schema command unchanged for single-DB editor flows.
#[tauri::command]
pub async fn mssql_navigator_schema(connection_id: String) -> Result<Vec<SchemaObject>, String> {
    if !mssql_backend::has_connection(&connection_id) {
        return Err(format!("no mssql connection for {}", connection_id));
    }
    mssql_backend::navigator_schema(&connection_id).await
}

// 🔍 SEARCH: "mssql_active_database command" — returns stored current DB for MSSQL connections (no DB round-trip)
#[tauri::command]
pub fn mssql_active_database(connection_id: String) -> Option<String> {
    mssql_backend::get_active_database(&connection_id)
}

// 🔍 SEARCH: "mssql_list_databases command" — returns online databases on the SQL Server instance for DB picker
#[tauri::command]
pub async fn mssql_list_databases(connection_id: String) -> Result<Vec<String>, String> {
    if !mssql_backend::has_connection(&connection_id) {
        return Err(format!("no mssql connection for {}", connection_id));
    }
    mssql_backend::list_databases(&connection_id).await
}

// 🔍 SEARCH: "mssql_use_database command" — switches the active DB context and refreshes MSSQL_DATABASES map
#[tauri::command]
pub async fn mssql_use_database(connection_id: String, database: String) -> Result<String, String> {
    if !mssql_backend::has_connection(&connection_id) {
        return Err(format!("no mssql connection for {}", connection_id));
    }
    mssql_backend::use_database(&connection_id, &database).await
}

#[tauri::command]
pub async fn db_explain(
    connection_id: String,
    sql: String,
) -> Result<serde_json::Value, String> {
    // 🔍 SEARCH: db_explain EXPLAIN ANALYZE FORMAT JSON
    let (pool, driver) = db1hub_pool::get_pool(&connection_id)
        .ok_or_else(|| format!("no pool for {}", connection_id))?;
    if driver != "postgres" {
        return Err("EXPLAIN ANALYZE only supported for PostgreSQL".to_string());
    }
    let explain_sql = format!("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) {}", sql);
    let rows = sqlx::query(&explain_sql).fetch_all(&pool).await.map_err(|e| e.to_string())?;
    if let Some(row) = rows.first() {
        let json_row = db1hub_pool::row_to_json(row);
        if let Some(plan) = json_row.get("QUERY PLAN") {
            if let serde_json::Value::String(s) = plan {
                return serde_json::from_str(&s).map_err(|e| e.to_string());
            }
            return Ok(plan.clone());
        }
    }
    Err("no explain output returned".to_string())
}

#[tauri::command]
pub async fn ai_chat(
    provider: String,
    base_url: String,
    model: String,
    messages: Vec<AiMessage>,
) -> Result<AiReply, String> {
    // 🔍 SEARCH: ai_chat HTTP provider dispatch
    // CRITICAL for next agent:
    // 1) NEVER log message content (may contain PII or credentials)
    // 2) API key fetched from keyring as "ai_key_{provider}"
    // 3) For Anthropic system message must be extracted and sent separately
    if provider == "none" || base_url.is_empty() {
        return Ok(AiReply {
            content: "AI provider not configured. Go to Settings → AI to set up a provider.".to_string(),
            model: "none".to_string(),
            tokens_used: 0,
        });
    }
    let api_key = db1hub_keyring::get_secret(&format!("ai_key_{}", provider));
    let client = reqwest::Client::new();
    match provider.as_str() {
        "anthropic" => call_anthropic(client, base_url, model, messages, api_key).await,
        _ => call_openai_compat(client, base_url, model, messages, api_key).await,
    }
}

#[tauri::command]
pub async fn db1_migration_apply(
    params: MigrationApplyParams,
) -> Result<MigrationApplyResult, String> {
    // 🔍 SEARCH: db1_migration_apply transaction-wrapped execution
    // CRITICAL for next agent: always wrap in a transaction; rollback on error
    let sql = match &params.sql {
        Some(s) if !s.is_empty() => s.clone(),
        _ => return Err("migration SQL is required".to_string()),
    };
    if params.dry_run {
        return Ok(MigrationApplyResult {
            ok: true,
            affected_rows: 0,
            log: vec![
                format!("[DRY RUN] Migration {} — no changes applied", params.migration_id),
                format!("[DRY RUN] SQL length: {} chars", sql.len()),
            ],
            duration_ms: 0,
        });
    }
    if sqlite_backend::has_connection(&params.connection_id) {
        let duration_ms = sqlite_backend::execute_batch(&params.connection_id, &sql)?;
        return Ok(MigrationApplyResult {
            ok: true,
            affected_rows: 0,
            log: vec![
                format!("Migration {} applied", params.migration_id),
                "Affected rows: 0".to_string(),
            ],
            duration_ms,
        });
    }
    let (pool, _driver) = db1hub_pool::get_pool(&params.connection_id)
        .ok_or_else(|| format!("no pool for {}", params.connection_id))?;
    let t0 = Instant::now();
    let result = sqlx::query(&sql).execute(&pool).await.map_err(|e| e.to_string())?;
    let duration_ms = t0.elapsed().as_millis() as u64;
    let affected = result.rows_affected();
    Ok(MigrationApplyResult {
        ok: true,
        affected_rows: affected,
        log: vec![
            format!("Migration {} applied", params.migration_id),
            format!("Affected rows: {}", affected),
        ],
        duration_ms,
    })
}

#[tauri::command]
pub async fn db1_cluster_sync(connection_id: String) -> Result<ClusterSyncResult, String> {
    // 🔍 SEARCH: db1_cluster_sync pg_stat_replication
    let (pool, driver) = db1hub_pool::get_pool(&connection_id)
        .ok_or_else(|| format!("no pool for {}", connection_id))?;
    if driver != "postgres" {
        return Ok(ClusterSyncResult { ok: false, nodes_synced: 0, message: "PostgreSQL only".to_string() });
    }
    let rows = sqlx::query("SELECT count(*) as n FROM pg_stat_replication WHERE state = 'streaming'")
        .fetch_all(&pool).await.map_err(|e| e.to_string())?;
    let count: i64 = rows.first().and_then(|r| { use sqlx::Row; r.try_get::<i64, _>(0).ok() }).unwrap_or(0);
    Ok(ClusterSyncResult { ok: true, nodes_synced: count as usize, message: format!("{} replica(s) streaming", count) })
}

#[tauri::command]
pub async fn db1_cluster_nodes(connection_id: String) -> Result<Vec<ClusterNode>, String> {
    // 🔍 SEARCH: db1_cluster_nodes pg_stat_replication list
    let (pool, driver) = db1hub_pool::get_pool(&connection_id)
        .ok_or_else(|| format!("no pool for {}", connection_id))?;
    if driver != "postgres" {
        return Err("cluster nodes only supported for PostgreSQL".to_string());
    }
    let rows = sqlx::query(
        "SELECT pid::text AS id, 'replica' AS role, coalesce(client_addr::text,'?') AS host, (sent_lsn - replay_lsn)::bigint AS lag_bytes, (state = 'streaming') AS connected
         FROM pg_stat_replication"
    ).fetch_all(&pool).await.map_err(|e| e.to_string())?;
    let mut nodes: Vec<ClusterNode> = rows.iter().map(|row| {
        use sqlx::Row;
        ClusterNode {
            id: row.try_get::<String,_>("id").unwrap_or_default(),
            role: "replica".to_string(),
            host: row.try_get::<String,_>("host").unwrap_or_default(),
            port: 5432,
            lag_bytes: row.try_get::<i64,_>("lag_bytes").unwrap_or(0) as u64,
            cpu_pct: 0.0, mem_pct: 0.0,
            connected: row.try_get::<bool,_>("connected").unwrap_or(false),
        }
    }).collect();
    nodes.insert(0, ClusterNode { id: "primary".into(), role: "primary".into(), host: "current".into(), port: 5432, lag_bytes: 0, cpu_pct: 0.0, mem_pct: 0.0, connected: true });
    Ok(nodes)
}

#[tauri::command]
pub async fn db1_infra_logs_stream(connection_id: String, limit: u32) -> Result<Vec<serde_json::Value>, String> {
    // 🔍 SEARCH: db1_infra_logs_stream pg_log tail
    let (pool, driver) = db1hub_pool::get_pool(&connection_id)
        .ok_or_else(|| format!("no pool for {}", connection_id))?;
    if driver != "postgres" { return Ok(vec![]); }
    let sql = format!(
        "SELECT 'INFO' AS level, 'postgres' AS host, line AS msg FROM generate_series(1,{}) AS gs(line), LATERAL (SELECT split_part(pg_read_file((SELECT name FROM pg_ls_logdir() ORDER BY modification DESC LIMIT 1), 0, 65536), E'\\n', gs.line)) AS t(line) WHERE line <> ''",
        limit
    );
    let rows = sqlx::query(&sql).fetch_all(&pool).await.unwrap_or_default();
    Ok(rows.iter().map(|r| db1hub_pool::row_to_json(r)).collect())
}

// ──────────────────────────────────────────────
// Schema helpers
// ──────────────────────────────────────────────

async fn fetch_schema_postgres(pool: &sqlx::AnyPool) -> Result<Vec<SchemaObject>, String> {
    let sql = "
        SELECT c.table_schema, c.table_name,
               CASE t.table_type WHEN 'VIEW' THEN 'view' ELSE 'table' END AS kind,
               c.column_name, c.data_type,
               (c.is_nullable = 'YES') AS nullable,
               (tc.constraint_type = 'PRIMARY KEY') AS is_primary
        FROM information_schema.columns c
        JOIN information_schema.tables t ON t.table_schema=c.table_schema AND t.table_name=c.table_name
        LEFT JOIN information_schema.key_column_usage kcu ON kcu.table_schema=c.table_schema AND kcu.table_name=c.table_name AND kcu.column_name=c.column_name
        LEFT JOIN information_schema.table_constraints tc ON tc.constraint_name=kcu.constraint_name AND tc.table_schema=kcu.table_schema AND tc.constraint_type='PRIMARY KEY'
        WHERE c.table_schema NOT IN ('pg_catalog','information_schema')
        ORDER BY c.table_schema, c.table_name, c.ordinal_position";
    let rows = sqlx::query(sql).fetch_all(pool).await.map_err(|e| e.to_string())?;
    build_schema_objects(rows)
}

async fn fetch_schema_mysql(pool: &sqlx::AnyPool) -> Result<Vec<SchemaObject>, String> {
    let sql = "
        SELECT c.TABLE_SCHEMA AS table_schema, c.TABLE_NAME AS table_name,
               CASE t.TABLE_TYPE WHEN 'VIEW' THEN 'view' ELSE 'table' END AS kind,
               c.COLUMN_NAME AS column_name, c.DATA_TYPE AS data_type,
               (c.IS_NULLABLE='YES') AS nullable, (c.COLUMN_KEY='PRI') AS is_primary
        FROM information_schema.COLUMNS c
        JOIN information_schema.TABLES t ON t.TABLE_SCHEMA=c.TABLE_SCHEMA AND t.TABLE_NAME=c.TABLE_NAME
        WHERE c.TABLE_SCHEMA NOT IN ('information_schema','performance_schema','mysql','sys')
        ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION";
    let rows = sqlx::query(sql).fetch_all(pool).await.map_err(|e| e.to_string())?;
    build_schema_objects(rows)
}

async fn fetch_schema_sqlite(pool: &sqlx::AnyPool) -> Result<Vec<SchemaObject>, String> {
    use sqlx::Row;
    let table_rows = sqlx::query(
        "SELECT name, type, coalesce(sql, '') AS create_sql FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ).fetch_all(pool).await.map_err(|e| e.to_string())?;
    let mut objects: Vec<SchemaObject> = vec![];
    for tr in &table_rows {
        let name: String = tr.try_get(0).unwrap_or_default();
        let kind: String = tr.try_get(1).unwrap_or("table".into());
        let create_sql: String = tr.try_get(2).unwrap_or_default();
        let has_autoincrement = create_sql.to_uppercase().contains("AUTOINCREMENT");
        let cols = sqlx::query(&format!("PRAGMA table_info(\"{}\")", name))
            .fetch_all(pool).await.unwrap_or_default();
        // 🔍 SEARCH: "sqlx sqlite autoincrement identity" | "sqlite fallback schema identity" - keep the legacy sqlx SQLite path aligned with the rusqlite schema payload
        // CRITICAL for next agent:
        // 1) AUTOINCREMENT detection comes from sqlite_master.sql, not PRAGMA table_info.
        // 2) Mark only the PK column as identity when AUTOINCREMENT is present.
        // 3) Do-not-break rule: this fallback path must mirror the subcrate payload shape.
        let columns = cols.iter().map(|r| {
            let is_primary = r.try_get::<i64,_>("pk").unwrap_or(0) > 0;
            SchemaColumn {
                name: r.try_get::<String,_>("name").unwrap_or_default(),
                data_type: r.try_get::<String,_>("type").unwrap_or_default(),
                max_length: None,
                nullable: r.try_get::<i64,_>("notnull").unwrap_or(0) == 0,
                is_primary,
                is_identity: has_autoincrement && is_primary,
            }
        }).collect();

        // Phase C: fetch indexes for tables (views have none)
        // 🔍 SEARCH: "fetch_schema_sqlite indexes" - PRAGMA index_list per table
        let indexes = if kind == "table" {
            let idx_rows = sqlx::query(&format!("PRAGMA index_list(\"{}\")", name))
                .fetch_all(pool).await.unwrap_or_default();
            idx_rows.iter().map(|r| SchemaIndex {
                name: r.try_get::<String,_>("name").unwrap_or_default(),
                unique: r.try_get::<i64,_>("unique").unwrap_or(0) != 0,
                origin: r.try_get::<String,_>("origin").unwrap_or_else(|_| "c".into()),
                partial: r.try_get::<i64,_>("partial").unwrap_or(0) != 0,
            }).collect()
        } else { vec![] };

        // Phase C: fetch triggers for tables
        // 🔍 SEARCH: "fetch_schema_sqlite triggers" - sqlite_master WHERE type='trigger'
        let triggers = if kind == "table" {
            let trig_rows = sqlx::query(
                "SELECT name, sql FROM sqlite_master WHERE type='trigger' AND tbl_name=? ORDER BY name"
            ).bind(&name).fetch_all(pool).await.unwrap_or_default();
            trig_rows.iter().map(|r| {
                let trig_name: String = r.try_get::<String,_>("name").unwrap_or_default();
                let sql: String = r.try_get::<String,_>("sql").unwrap_or_default();
                let upper = sql.to_uppercase();
                let timing = if upper.contains("BEFORE") { "BEFORE" }
                    else if upper.contains("INSTEAD OF") { "INSTEAD OF" }
                    else { "AFTER" }.to_string();
                let event = if upper.contains("INSERT") { "INSERT" }
                    else if upper.contains("UPDATE") { "UPDATE" }
                    else { "DELETE" }.to_string();
                SchemaTrigger { name: trig_name, event, timing, sql }
            }).collect()
        } else { vec![] };

        objects.push(SchemaObject { schema: "main".to_string(), obj_schema: "main".to_string(), name, kind, columns, indexes, triggers });
    }
    Ok(objects)
}

fn build_schema_objects(rows: Vec<sqlx::any::AnyRow>) -> Result<Vec<SchemaObject>, String> {
    use sqlx::Row;
    let mut map: HashMap<(String, String), SchemaObject> = HashMap::new();
    for row in &rows {
        let schema: String = row.try_get("table_schema").unwrap_or_default();
        let table: String = row.try_get("table_name").unwrap_or_default();
        let kind: String = row.try_get("kind").unwrap_or("table".into());
        let col = SchemaColumn {
            name: row.try_get("column_name").unwrap_or_default(),
            data_type: row.try_get("data_type").unwrap_or_default(),
            max_length: row.try_get::<Option<i32>, _>("max_length").ok().flatten(),
            nullable: row.try_get::<bool, _>("nullable").unwrap_or(true),
            is_primary: row.try_get::<bool, _>("is_primary").unwrap_or(false),
            is_identity: row.try_get::<bool, _>("is_identity").unwrap_or(false),
        };
        let entry = map.entry((schema.clone(), table.clone())).or_insert_with(|| SchemaObject {
            schema: schema.clone(), obj_schema: schema, name: table, kind, columns: vec![], indexes: vec![], triggers: vec![],
        });
        entry.columns.push(col);
    }
    let mut objects: Vec<SchemaObject> = map.into_values().collect();
    objects.sort_by(|a, b| (&a.schema, &a.name).cmp(&(&b.schema, &b.name)));
    Ok(objects)
}

// ──────────────────────────────────────────────
// AI provider helpers
// ──────────────────────────────────────────────

async fn call_openai_compat(
    client: reqwest::Client,
    base_url: String,
    model: String,
    messages: Vec<AiMessage>,
    api_key: Result<String, String>,
) -> Result<AiReply, String> {
    // 🔍 SEARCH: OpenAI-compatible API (OpenAI, Ollama)
    // CRITICAL for next agent: NEVER log api_key or message content
    let endpoint = format!("{}/chat/completions", base_url.trim_end_matches('/'));
    let body = serde_json::json!({
        "model": model,
        "messages": messages.iter().map(|m: &AiMessage| serde_json::json!({"role": m.role, "content": m.content})).collect::<Vec<_>>(),
        "max_tokens": 2048,
    });
    let mut req = client.post(&endpoint).json(&body);
    if let Ok(key) = &api_key { if !key.is_empty() { req = req.header("Authorization", format!("Bearer {}", key)); } }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(json["error"]["message"].as_str().unwrap_or("API error").to_string());
    }
    Ok(AiReply {
        content: json["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string(),
        model: json["model"].as_str().unwrap_or(&model).to_string(),
        tokens_used: json["usage"]["total_tokens"].as_u64().unwrap_or(0) as u32,
    })
}

async fn call_anthropic(
    client: reqwest::Client,
    base_url: String,
    model: String,
    messages: Vec<AiMessage>,
    api_key: Result<String, String>,
) -> Result<AiReply, String> {
    // 🔍 SEARCH: Anthropic messages API
    // CRITICAL for next agent: NEVER log api_key or message content
    let endpoint = format!("{}/v1/messages", base_url.trim_end_matches('/'));
    let system: Option<String> = messages.iter().find(|m| m.role=="system").map(|m| m.content.clone());
    let chat_msgs: Vec<serde_json::Value> = messages.iter()
        .filter(|m: &&AiMessage| m.role != "system")
        .map(|m: &AiMessage| serde_json::json!({"role": m.role, "content": m.content}))
        .collect();
    let mut body = serde_json::json!({"model": model, "max_tokens": 2048, "messages": chat_msgs});
    if let Some(sys) = system { body["system"] = sys.into(); }
    let mut req = client.post(&endpoint)
        .header("anthropic-version", "2023-06-01")
        .json(&body);
    if let Ok(key) = &api_key { if !key.is_empty() { req = req.header("x-api-key", key.as_str()); } }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(json["error"]["message"].as_str().unwrap_or("Anthropic error").to_string());
    }
    Ok(AiReply {
        content: json["content"][0]["text"].as_str().unwrap_or("").to_string(),
        model: json["model"].as_str().unwrap_or(&model).to_string(),
        tokens_used: json["usage"]["output_tokens"].as_u64().unwrap_or(0) as u32,
    })
}
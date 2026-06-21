// 🔍 SEARCH: "mssql_backend" | "tiberius connect" | "mssql query" | "mssql schema"
// CRITICAL for next agent:
// 1) Uses tiberius + tokio TCP — NOT sqlx AnyPool. Pool stored in MSSQL_POOLS (DashMap).
// 2) tiberius::Config builds from individual fields — NO connection string URL
// 3) TLS: TrustCert=true by default (like SSMS default for local/dev). Production: set trust_cert(false).
// 4) NEVER log passwords — password is passed in from keyring, never stored in this module
// 5) Connection pool is a Vec of Mutex<tiberius::Client<TokioTcpStream>> — single-conn per id for now
// 6) Schemas: INFORMATION_SCHEMA is available on all SQL Server editions >= 2008
//
// Pool strategy: one tiberius::Client per connection_id (no re-entrant pool needed for this use case).
// A full bb8/deadpool-tiberius pool can be added later without breaking the API.

use dashmap::DashMap;
use once_cell::sync::Lazy;
use std::time::Instant;
use tokio::net::TcpStream;
use tokio::time::{timeout, Duration};
use tokio_util::compat::{TokioAsyncWriteCompatExt, Compat};
use tiberius::{Client, Config, AuthMethod, EncryptionLevel, Query, Row};
use crate::db1hub::{SchemaObject, SchemaColumn, SchemaIndex, SchemaTrigger, QueryResult, QueryRow, PingResult};
use crate::debug::debug_bundle;
use serde_json::Value;

// 🔍 SEARCH: "MssqlClient enum" — wraps TCP and (Windows-only) named-pipe tiberius clients in one type
// CRITICAL for next agent:
// 1) Tcp variant handles all regular SQL Server connections
// 2) Pipe variant (Windows-only) handles LocalDB connections via named pipes
// 3) Pool stores Mutex<MssqlClient> so both connection types coexist in the same map
enum MssqlClient {
    Tcp(Client<Compat<TcpStream>>),
    #[cfg(windows)]
    Pipe(Client<Compat<tokio::net::windows::named_pipe::NamedPipeClient>>),
}

impl MssqlClient {
    // 🔍 SEARCH: "MssqlClient execute_sql" — runs non-query SQL (USE, SELECT 1, DDL)
    async fn execute_sql(&mut self, sql: &str) -> Result<tiberius::ExecuteResult, String> {
        match self {
            Self::Tcp(c) => c.execute(sql, &[]).await.map_err(|e| e.to_string()),
            #[cfg(windows)]
            Self::Pipe(c) => c.execute(sql, &[]).await.map_err(|e| e.to_string()),
        }
    }
    // 🔍 SEARCH: "MssqlClient query_rows" — runs SELECT and returns first result set rows
    async fn query_rows(&mut self, sql: &str) -> Result<Vec<Row>, String> {
        match self {
            Self::Tcp(c) => {
                let result = Query::new(sql).query(c).await.map_err(|e| format!("query error: {}", e))?;
                result.into_first_result().await.map_err(|e| format!("fetch error: {}", e))
            }
            #[cfg(windows)]
            Self::Pipe(c) => {
                let result = Query::new(sql).query(c).await.map_err(|e| format!("query error: {}", e))?;
                result.into_first_result().await.map_err(|e| format!("fetch error: {}", e))
            }
        }
    }

    // 🔍 SEARCH: "MssqlClient query_drain_all" | "multi-result pretest drain" — drains all result sets; needed for PreTest batches that return multiple result sets (CREATE+EXEC+SELECT)
    // CRITICAL for next agent:
    // 1) into_first_result() FAILS on multi-result batches with "Protocol error: invalid or unsupported" — use this instead.
    // 2) Returns Ok(()) on success; callers don't get row data, just success/error signal.
    // 3) Do-not-break rule: do NOT replace query_rows with this — regular single-result queries still need query_rows.
    async fn query_drain_all(&mut self, sql: &str) -> Result<(), String> {
        match self {
            Self::Tcp(c) => {
                let result = Query::new(sql).query(c).await.map_err(|e| format!("query error: {}", e))?;
                result.into_results().await.map(|_| ()).map_err(|e| format!("fetch error: {}", e))
            }
            #[cfg(windows)]
            Self::Pipe(c) => {
                let result = Query::new(sql).query(c).await.map_err(|e| format!("query error: {}", e))?;
                result.into_results().await.map(|_| ()).map_err(|e| format!("fetch error: {}", e))
            }
        }
    }
}

// 🔍 SEARCH: "mssql pool registry" — keyed by connection_id
static MSSQL_POOLS: Lazy<DashMap<String, tokio::sync::Mutex<MssqlClient>>> =
    Lazy::new(DashMap::new);

// 🔍 SEARCH: "mssql active database" — persists the current DB per connection so get_active_database/schema stay in sync without extra DB round-trip
// CRITICAL for next agent: updated on connect, use_database; removed on disconnect
static MSSQL_DATABASES: Lazy<DashMap<String, String>> = Lazy::new(DashMap::new);

// ── Public API ──────────────────────────────────────────────────────────────

// 🔍 SEARCH: "is_localdb_host" — detects (localdb)\InstanceName in host field
fn is_localdb_host(host: &str) -> Option<String> {
    let h = host.trim();
    let lower = h.to_lowercase();
    // Accepts backslash or forward slash; prefix is 10 chars: "(localdb)\"
    if lower.starts_with("(localdb)\\") || lower.starts_with("(localdb)/") {
        let instance = h[10..].trim().to_string();
        if !instance.is_empty() { Some(instance) } else { None }
    } else {
        None
    }
}

// 🔍 SEARCH: "mssql localdb connect" | "connect_localdb_instance" — LocalDB named pipe connection
// CRITICAL for next agent:
// 1) LocalDB does NOT support TCP — (localdb)\X fails DNS; connect via Windows named pipe instead
// 2) Pipe path obtained via `sqllocaldb info <instance>` — line containing "pipe name"
// 3) EncryptionLevel::NotSupported — TLS is not available over named pipes
// 4) trust_cert() must be set (no cert to validate over pipes)
// 5) sqllocaldb.exe is on PATH when SQL Server LocalDB tools are installed
#[cfg(windows)]
async fn connect_localdb_instance(
    connection_id: &str,
    instance: &str,
    database: &str,
    username: &str,
    password: &str,
    auth_type: &str,
) -> Result<(u64, String), String> {
    use tokio::process::Command as TokioCommand;
    use tokio::net::windows::named_pipe::ClientOptions;

    // Start instance first (noop if already running); ignore failure
    let _ = TokioCommand::new("sqllocaldb").args(["start", instance]).output().await;

    // Get pipe name from sqllocaldb info
    let out = TokioCommand::new("sqllocaldb")
        .args(["info", instance])
        .output()
        .await
        .map_err(|e| format!("sqllocaldb not found: {}. Ensure SQL Server LocalDB is installed.", e))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("LocalDB instance '{}' not found: {}", instance, stderr.trim()));
    }

    let stdout = String::from_utf8_lossy(&out.stdout);
    let mut pipe_path: Option<String> = None;
    for line in stdout.lines() {
        if line.to_lowercase().contains("pipe name") {
            // Format: "  Instance pipe name:          np:\\.\pipe\LOCALDB#XXXXXXXX\tsql\query"
            if let Some(colon_pos) = line.find(':') {
                let rest = line[colon_pos + 1..].trim();
                let path = rest.trim_start_matches("np:").to_string();
                if !path.is_empty() {
                    pipe_path = Some(path);
                    break;
                }
            }
        }
    }

    let pipe_path = pipe_path.ok_or_else(|| {
        format!(
            "Could not get pipe name for LocalDB instance '{}'. Try running: sqllocaldb start {}",
            instance, instance
        )
    })?;

    let t0 = Instant::now();
    let pipe_client = ClientOptions::new()
        .open(&pipe_path)
        .map_err(|e| format!("Named pipe connect failed '{}': {}", pipe_path, e))?;

    let mut config = Config::new();
    if !database.is_empty() {
        config.database(database);
    }
    if auth_type == "windows" {
        config.authentication(AuthMethod::Integrated);
    } else {
        config.authentication(AuthMethod::sql_server(username, password));
    }
    config.trust_cert();
    // CRITICAL: named pipes do NOT support TLS
    config.encryption(EncryptionLevel::NotSupported);

    let raw_client = Client::connect(config, pipe_client.compat_write())
        .await
        .map_err(|e| format!("LocalDB auth failed: {}", e))?;
    let mut client = MssqlClient::Pipe(raw_client);

    if !database.trim().is_empty() {
        use_database_for_client(&mut client, database).await?;
    }
    let mut current_database = current_database_for_client(&mut client).await?;
    if database.trim().is_empty() && current_database.eq_ignore_ascii_case("master") {
        let user_dbs = list_user_databases_for_client(&mut client).await?;
        if user_dbs.len() == 1 {
            use_database_for_client(&mut client, &user_dbs[0]).await?;
            current_database = current_database_for_client(&mut client).await?;
        }
    }
    let latency_ms = t0.elapsed().as_millis() as u64;

    MSSQL_POOLS.insert(connection_id.to_owned(), tokio::sync::Mutex::new(client));
    MSSQL_DATABASES.insert(connection_id.to_owned(), current_database.clone());
    Ok((latency_ms, current_database))
}


/// Returns true if a tiberius connection exists for this id.
pub fn has_connection(connection_id: &str) -> bool {
    MSSQL_POOLS.contains_key(connection_id)
}

/// Establish a new tiberius connection and register it.
// 🔍 SEARCH: "mssql connect" | "tiberius config build"
// CRITICAL for next agent:
// 1) trust_cert(true) matches SQL Server default — flip to false for prod cert validation
// 2) encryption is required by default on SQL Server 2022+; adjust EncryptionLevel if needed
// 3) port 0 means "use SQL Browser / default 1433"
pub async fn connect(
    connection_id: &str,
    host: &str,
    port: u16,
    database: &str,
    username: &str,
    password: &str,
    trust_cert: bool,
    auth_type: &str,
) -> Result<(u64, String), String> {
    // 🔍 SEARCH: "localdb detection in connect" — (localdb)\InstanceName uses named pipes, not TCP
    #[cfg(windows)]
    if let Some(instance) = is_localdb_host(host) {
        return connect_localdb_instance(connection_id, &instance, database, username, password, auth_type).await;
    }
    #[cfg(not(windows))]
    if is_localdb_host(host).is_some() {
        return Err("LocalDB connections are only supported on Windows.".to_string());
    }

    let mut config = Config::new();
    config.host(host);
    if port > 0 {
        config.port(port);
    }
    if !database.is_empty() {
        config.database(database);
    }
    // 🔍 SEARCH: "mssql auth type" — windows=Integrated(SSPI/NTLM), sql=SQL Server login
    // CRITICAL for next agent: local connections always pass auth_type="windows"; do NOT fall back to sql_server for empty username
    if auth_type == "windows" {
        config.authentication(AuthMethod::Integrated);
    } else {
        config.authentication(AuthMethod::sql_server(username, password));
    }
    if trust_cert {
        config.trust_cert();
    }
    // Use Required encryption (SQL Server 2022+ default); fallback handled by server
    config.encryption(EncryptionLevel::Required);

    let t0 = Instant::now();
    // 🔍 SEARCH: "tcp connect timeout" — 1s hard cap so stopped/unreachable hosts fail fast
    let tcp = timeout(Duration::from_secs(1), TcpStream::connect(config.get_addr()))
        .await
        .map_err(|_| "TCP connect failed: timed out after 1s (host unreachable or service stopped)".to_string())?
        .map_err(|e| format!("TCP connect failed: {}", e))?;
    tcp.set_nodelay(true).map_err(|e| format!("set_nodelay: {}", e))?;
    let raw_client = Client::connect(config, tcp.compat_write())
        .await
        .map_err(|e| format!("TLS/auth failed: {}", e))?;
    let mut client = MssqlClient::Tcp(raw_client);
    // 🔍 SEARCH: "mssql force database" — explicitly USE requested DB after login so schema/query never fall back to master silently
    // CRITICAL for next agent:
    // 1) config.database() requests the initial catalog during login, but we also issue USE [db] after connect to verify session context
    // 2) database names are quoted with T-SQL bracket escaping to support spaces/]
    // 3) current_database is returned to caller for llog/audit visibility
    if !database.trim().is_empty() {
        use_database_for_client(&mut client, database).await?;
    }
    let mut current_database = current_database_for_client(&mut client).await?;
    // 🔍 SEARCH: "mssql auto-select sole user database" — if <default> lands in master + exactly 1 user DB, hop to it
    // CRITICAL for next agent: 2+ user DBs → stay in master; schema() will load all via multi-db path
    if database.trim().is_empty() && current_database.eq_ignore_ascii_case("master") {
        let user_dbs = list_user_databases_for_client(&mut client).await?;
        if user_dbs.len() == 1 {
            use_database_for_client(&mut client, &user_dbs[0]).await?;
            current_database = current_database_for_client(&mut client).await?;
        }
        // 0 or 2+ user DBs: stay in master; schema() multi-db path will enumerate them all
    }
    let latency_ms = t0.elapsed().as_millis() as u64;

    MSSQL_POOLS.insert(connection_id.to_owned(), tokio::sync::Mutex::new(client));
    MSSQL_DATABASES.insert(connection_id.to_owned(), current_database.clone());
    Ok((latency_ms, current_database))
}

/// Disconnect and remove.
pub async fn disconnect(connection_id: &str) {
    if let Some((_, _)) = MSSQL_POOLS.remove(connection_id) {
        // tiberius::Client dropped here — closes the TCP connection
    }
    MSSQL_DATABASES.remove(connection_id);
}

/// Disconnect all.
pub async fn disconnect_all() {
    let keys: Vec<String> = MSSQL_POOLS.iter().map(|e| e.key().clone()).collect();
    for key in keys {
        disconnect(&key).await;
    }
}

/// Ping: SELECT 1
// 🔍 SEARCH: "mssql ping" — SELECT 1 latency check
pub async fn ping(connection_id: &str) -> Result<PingResult, String> {
    let entry = MSSQL_POOLS.get(connection_id)
        .ok_or_else(|| format!("no mssql connection for {}", connection_id))?;
    let mut client = entry.lock().await;
    let t0 = Instant::now();
    client.execute_sql("SELECT 1").await.map_err(|e| e.to_string())?;
    Ok(PingResult { ok: true, latency_ms: t0.elapsed().as_millis() as u64 })
}

/// Return the stored active database for a connection — no DB round-trip.
// 🔍 SEARCH: "mssql get active database" — reads from MSSQL_DATABASES, populated on connect/use_database
pub fn get_active_database(connection_id: &str) -> Option<String> {
    MSSQL_DATABASES.get(connection_id).map(|v| v.value().clone())
}

/// Switch the active database on an existing connection.
// 🔍 SEARCH: "mssql use database command" — called from SchemaInspector DB picker to switch context
// CRITICAL for next agent:
// 1) Issues USE [db] on the live connection and updates MSSQL_DATABASES
// 2) Returns the new current_database as confirmed by DB_NAME()
pub async fn use_database(connection_id: &str, database: &str) -> Result<String, String> {
    let entry = MSSQL_POOLS.get(connection_id)
        .ok_or_else(|| format!("no mssql connection for {}", connection_id))?;
    let mut client = entry.lock().await;
    use_database_for_client(&mut *client, database).await?;
    let current = current_database_for_client(&mut *client).await?;
    MSSQL_DATABASES.insert(connection_id.to_owned(), current.clone());
    Ok(current)
}

/// List all online databases on the SQL Server instance.
// 🔍 SEARCH: "mssql list databases" — queries sys.databases WHERE state_desc='ONLINE' for DB picker dropdown
// CRITICAL for next agent: excludes SQL Server system/internal databases (master, model, msdb, tempdb, distribution, ReportServer*)
pub async fn list_databases(connection_id: &str) -> Result<Vec<String>, String> {
    let entry = MSSQL_POOLS.get(connection_id)
        .ok_or_else(|| format!("no mssql connection for {}", connection_id))?;
    let mut client = entry.lock().await;
    let rows = client.query_rows(
        "SELECT name FROM sys.databases \
         WHERE state_desc = 'ONLINE' \
           AND name NOT IN ('master','model','msdb','tempdb','distribution') \
           AND name NOT LIKE 'ReportServer%' \
           AND source_database_id IS NULL \
         ORDER BY name"
    ).await
        .map_err(|e| format!("list databases error: {}", e))?;
    let names = rows.iter()
        .filter_map(|row| row_to_json(row).get("name").and_then(|v| v.as_str()).map(|v| v.to_string()))
        .collect();
    Ok(names)
}

/// Execute a SQL query and return rows.
// 🔍 SEARCH: "mssql query" | "tiberius fetch rows"
// CRITICAL for next agent:
// 1) tiberius::Query is the parameterized entry point; .query() returns a stream
// 2) into_first_result() collects all rows from the first result set
// 3) column names come from row.columns()
pub async fn query(connection_id: &str, sql: &str) -> Result<QueryResult, String> {
    let entry = MSSQL_POOLS.get(connection_id)
        .ok_or_else(|| format!("no mssql connection for {}", connection_id))?;
    let mut client = entry.lock().await;
    let t0 = Instant::now();

    let rows: Vec<Row> = client.query_rows(sql).await?;

    let duration_ms = t0.elapsed().as_millis() as u64;

    let columns: Vec<String> = if let Some(row) = rows.first() {
        row.columns().iter().map(|c| c.name().to_string()).collect()
    } else {
        vec![]
    };

    let json_rows: Vec<QueryRow> = rows.iter().map(|row| QueryRow(row_to_json(row))).collect();
    let row_count = json_rows.len();
    Ok(QueryResult { columns, rows: json_rows, row_count, duration_ms })
}

// 🔍 SEARCH: "mssql query_drain_multi" | "pretest multi-result batch" — run a batch that returns multiple result sets; drains all, returns success/error only
// CRITICAL for next agent:
// 1) Use ONLY for PreTest/multi-statement batches — do NOT replace query() with this for single-result queries.
// 2) Errors from the server (THROW/RAISERROR) propagate as Err(String) so sp_pretest_flow can detect failure.
// 3) Do-not-break rule: query() stays intact for all other callers.
pub async fn query_drain_multi(connection_id: &str, sql: &str) -> Result<(), String> {
    let entry = MSSQL_POOLS.get(connection_id)
        .ok_or_else(|| format!("no mssql connection for {}", connection_id))?;
    let mut client = entry.lock().await;
    client.query_drain_all(sql).await
}

/// Execute a non-query statement (DDL / DML). Returns rows_affected.
#[allow(dead_code)]
pub async fn execute(connection_id: &str, sql: &str) -> Result<u64, String> {
    let entry = MSSQL_POOLS.get(connection_id)
        .ok_or_else(|| format!("no mssql connection for {}", connection_id))?;
    let mut client = entry.lock().await;
    let result = client.execute_sql(sql).await?;
    Ok(result.rows_affected().iter().sum())
}

// 🔍 SEARCH: "mssql schema_for_database" — queries one DB's INFORMATION_SCHEMA via 3-part naming [db].INFORMATION_SCHEMA
// CRITICAL for next agent:
// 1) No USE required — 3-part prefix [db].INFORMATION_SCHEMA.COLUMNS works from master context
// 2) DB name is used as the SchemaInspector tree group (schema field) so each DB gets its own folder
// 3) Called once per user DB when session is in master (multi-db mode in schema())
async fn schema_for_database(connection_id: &str, db: &str) -> Result<Vec<SchemaObject>, String> {
    let q = quote_tsql_identifier(db);
    let sql = format!("
        SELECT
            c.TABLE_SCHEMA   AS table_schema,
            c.TABLE_NAME     AS table_name,
            CASE t.TABLE_TYPE WHEN 'VIEW' THEN 'view' ELSE 'table' END AS kind,
            c.COLUMN_NAME    AS column_name,
            c.DATA_TYPE      AS data_type,
            c.CHARACTER_MAXIMUM_LENGTH AS max_length,
            CASE c.IS_NULLABLE WHEN 'YES' THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS nullable,
            CASE WHEN kcu.COLUMN_NAME IS NOT NULL THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS is_primary,
            CASE WHEN scx.is_identity = 1 THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS is_identity
        FROM {q}.INFORMATION_SCHEMA.COLUMNS c
        JOIN {q}.INFORMATION_SCHEMA.TABLES t
            ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
        LEFT JOIN {q}.sys.schemas ssy
            ON ssy.name = c.TABLE_SCHEMA
        LEFT JOIN {q}.sys.tables st
            ON st.name = c.TABLE_NAME AND st.schema_id = ssy.schema_id
        LEFT JOIN {q}.sys.columns scx
            ON scx.object_id = st.object_id AND scx.name = c.COLUMN_NAME
        LEFT JOIN {q}.INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
            ON kcu.TABLE_SCHEMA = c.TABLE_SCHEMA
            AND kcu.TABLE_NAME  = c.TABLE_NAME
            AND kcu.COLUMN_NAME = c.COLUMN_NAME
            AND EXISTS (
                SELECT 1 FROM {q}.INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
                WHERE tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
                  AND tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
            )
        WHERE c.TABLE_SCHEMA NOT IN ('sys','INFORMATION_SCHEMA')
        ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION
    ");
    let rows_result = query(connection_id, &sql).await?;
    let mut map: std::collections::HashMap<(String, String), SchemaObject> = std::collections::HashMap::new();
    for row in &rows_result.rows {
        let obj = match &row.0 { Value::Object(m) => m, _ => continue };
        let get_str  = |k: &str| obj.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let get_bool = |k: &str| obj.get(k).and_then(|v| v.as_bool()).unwrap_or(false);
        let get_i32  = |k: &str| obj.get(k).and_then(|v| v.as_i64()).and_then(|v| i32::try_from(v).ok());
        let table_name = get_str("table_name");
        let kind       = get_str("kind");
        let col = SchemaColumn {
            name:       get_str("column_name"),
            data_type:  get_str("data_type"),
            max_length: get_i32("max_length"),
            nullable:   get_bool("nullable"),
            is_primary: get_bool("is_primary"),
            is_identity: get_bool("is_identity"),
        };
        // Use DB name as the SchemaInspector group — one folder per database
        // obj_schema = TABLE_SCHEMA (e.g. dbo) stored separately for 3-part FROM generation
        let table_schema = get_str("table_schema");
        let entry = map.entry((db.to_string(), table_name.clone())).or_insert_with(|| SchemaObject {
            schema:     db.to_string(),
            obj_schema: table_schema,
            name:       table_name,
            kind,
            columns:    vec![],
            indexes:    vec![],
            triggers:   vec![],
        });
        entry.columns.push(col);
    }
    let mut objects: Vec<SchemaObject> = map.into_values().collect();

    // 🔍 SEARCH: "mssql table indexes triggers hydrate" — attach table-level index/trigger metadata for P1/P2 tree parity
    // CRITICAL for next agent:
    // 1) `schema` stays the DB name; row matching is by obj_schema + table name inside the current DB slice.
    // 2) Primary-key indexes must be preserved with origin='pk' so P1/P2 can badge them as PK.
    // 3) Use 3-part prefixes here (no USE) so navigator multi-DB loads stay aligned with the DB folder being populated.
    attach_table_indexes_and_triggers(connection_id, &mut objects, &format!("{q}."))
        .await?;

    // 🔍 SEARCH: "mssql schema procedures multi-db" — append stored procedures per database into the shared schema payload
    // CRITICAL for next agent:
    // 1) schema remains the DATABASE name (db), obj_schema is the SQL schema (dbo).
    // 2) Procedures intentionally have empty columns/indexes/triggers; the frontend loads definition/params on demand.
    // 3) Keep INFORMATION_SCHEMA filtering aligned with tables/views so sys/INFORMATION_SCHEMA do not appear in P1.
    let procedure_sql = format!("
        SELECT
            ROUTINE_SCHEMA AS routine_schema,
            ROUTINE_NAME   AS routine_name
        FROM {q}.INFORMATION_SCHEMA.ROUTINES
        WHERE ROUTINE_TYPE = 'PROCEDURE'
          AND ROUTINE_SCHEMA NOT IN ('sys','INFORMATION_SCHEMA')
        ORDER BY ROUTINE_SCHEMA, ROUTINE_NAME
    ");
    let procedure_rows = query(connection_id, &procedure_sql).await?;
    for row in &procedure_rows.rows {
        let obj = match &row.0 { Value::Object(m) => m, _ => continue };
        let get_str = |k: &str| obj.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let routine_schema = get_str("routine_schema");
        let routine_name = get_str("routine_name");
        if routine_name.is_empty() {
            continue;
        }
        objects.push(SchemaObject {
            schema: db.to_string(),
            obj_schema: routine_schema,
            name: routine_name,
            kind: "procedure".to_string(),
            columns: vec![],
            indexes: vec![],
            triggers: vec![],
        });
    }

    objects.sort_by(|a, b| (&a.kind, &a.obj_schema, &a.name).cmp(&(&b.kind, &b.obj_schema, &b.name)));
    Ok(objects)
}

// 🔍 SEARCH: "mssql navigator schema" | "schema all user databases" — DB tree must load every user DB even when the live session is scoped to one DB
// CRITICAL for next agent:
// 1) P1 navigator needs instance-wide objects, so this always enumerates all user DBs instead of honoring the current active DB.
// 2) Per-DB failures stay isolated/logged so one inaccessible DB does not blank the whole tree.
// 3) Do-not-break rule: keep the regular schema() API below honoring active DB for editors/pickers that intentionally work in one DB context.
async fn schema_all_user_databases(connection_id: &str) -> Result<Vec<SchemaObject>, String> {
    let dbs = {
        let entry = MSSQL_POOLS.get(connection_id)
            .ok_or_else(|| format!("no mssql connection for {}", connection_id))?;
        let mut client = entry.lock().await;
        list_user_databases_for_client(&mut *client).await?
    }; // lock released before per-db schema calls below
    let mut all: Vec<SchemaObject> = Vec::new();
    for db in &dbs {
        match schema_for_database(connection_id, db).await {
            Ok(mut objs) => {
                all.append(&mut objs);
            }
            Err(e) => {
                // 🔍 SEARCH: "mssql schema_for_database err" — llog per-db schema load failure (permissions/offline)
                debug_bundle::log_event(
                    "mssql_backend",
                    "schema_db_err",
                    &std::path::PathBuf::new(),
                    &format!("db={db} e={}", e.replace('\n', " ")),
                );
            }
        }
    }
    Ok(all)
}

// 🔍 SEARCH: "mssql navigator schema public" — dedicated all-databases payload for P1 tree rendering
// CRITICAL for next agent:
// 1) DB tree uses this so folders like fx1 never go empty just because active_db is currently fxasp.
// 2) This intentionally ignores MSSQL_DATABASES active DB state.
// 3) Keep separate from schema() so SchemaInspector and editors can still opt into single-DB behavior.
pub async fn navigator_schema(connection_id: &str) -> Result<Vec<SchemaObject>, String> {
    schema_all_user_databases(connection_id).await
}

/// Fetch schema from INFORMATION_SCHEMA (tables + views + columns + PK).
// 🔍 SEARCH: "mssql schema" | "INFORMATION_SCHEMA MSSQL"
// CRITICAL for next agent:
// 1) Session in master (<default>) → multi-db: loads ALL user DBs via schema_for_database() 3-part naming
// 2) Session in specific DB → single-db: re-assert USE then query that DB's INFORMATION_SCHEMA
// 3) MSSQL must keep schema=DATABASE name and obj_schema=SQL schema (dbo) in BOTH paths so P1/P2 never confuse dbo with a database
pub async fn schema(connection_id: &str) -> Result<Vec<SchemaObject>, String> {
    // 🔍 SEARCH: "mssql schema multi-db" — master context = <default> connect; enumerate all user DBs
    let active_db = get_active_database(connection_id).unwrap_or_default();
    if active_db.is_empty() || active_db.eq_ignore_ascii_case("master") {
        return schema_all_user_databases(connection_id).await;
    }
    // 🔍 SEARCH: "mssql schema re-assert database" — single-db path: re-issue USE then query
    {
        let entry = MSSQL_POOLS.get(connection_id)
            .ok_or_else(|| format!("no mssql connection for {}", connection_id))?;
        let mut client = entry.lock().await;
        use_database_for_client(&mut *client, &active_db).await?;
    }
    let sql = "
        SELECT
            c.TABLE_SCHEMA   AS table_schema,
            c.TABLE_NAME     AS table_name,
            CASE t.TABLE_TYPE WHEN 'VIEW' THEN 'view' ELSE 'table' END AS kind,
            c.COLUMN_NAME    AS column_name,
            c.DATA_TYPE      AS data_type,
            c.CHARACTER_MAXIMUM_LENGTH AS max_length,
            CASE c.IS_NULLABLE WHEN 'YES' THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS nullable,
            CASE WHEN kcu.COLUMN_NAME IS NOT NULL THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS is_primary,
            CASE WHEN scx.is_identity = 1 THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS is_identity
        FROM INFORMATION_SCHEMA.COLUMNS c
        JOIN INFORMATION_SCHEMA.TABLES t
            ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
        LEFT JOIN sys.schemas ssy
            ON ssy.name = c.TABLE_SCHEMA
        LEFT JOIN sys.tables st
            ON st.name = c.TABLE_NAME AND st.schema_id = ssy.schema_id
        LEFT JOIN sys.columns scx
            ON scx.object_id = st.object_id AND scx.name = c.COLUMN_NAME
        LEFT JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
            ON kcu.TABLE_SCHEMA = c.TABLE_SCHEMA
            AND kcu.TABLE_NAME  = c.TABLE_NAME
            AND kcu.COLUMN_NAME = c.COLUMN_NAME
            AND EXISTS (
                SELECT 1 FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
                WHERE tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
                  AND tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
            )
        WHERE c.TABLE_SCHEMA NOT IN ('sys','INFORMATION_SCHEMA')
        ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION
    ";
    let rows_result = query(connection_id, sql).await?;
    let database_name = active_db.clone();

    use std::collections::HashMap;
    let mut map: std::collections::HashMap<(String, String), SchemaObject> = HashMap::new();
    for row in &rows_result.rows {
        let obj = match &row.0 {
            Value::Object(m) => m,
            _ => continue,
        };
        let get_str = |k: &str| obj.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let get_bool = |k: &str| obj.get(k).and_then(|v| v.as_bool()).unwrap_or(false);
        let get_i32 = |k: &str| obj.get(k).and_then(|v| v.as_i64()).and_then(|v| i32::try_from(v).ok());
        let schema_name = get_str("table_schema");
        let table_name  = get_str("table_name");
        let kind        = get_str("kind");
        let col = SchemaColumn {
            name:       get_str("column_name"),
            data_type:  get_str("data_type"),
            max_length: get_i32("max_length"),
            nullable:   get_bool("nullable"),
            is_primary: get_bool("is_primary"),
            is_identity: get_bool("is_identity"),
        };
        // 🔍 SEARCH: "mssql single-db schema mapping" | "schema database obj_schema sql schema"
        // CRITICAL for next agent:
        // 1) In single-db mode schema MUST remain the active database name (e.g. fxasp).
        // 2) obj_schema keeps TABLE_SCHEMA (e.g. dbo) for 3-part object identity.
        // 3) Do-not-break rule: never emit schema=dbo here or P1 will render a fake dbo database folder.
        let entry = map.entry((database_name.clone(), table_name.clone())).or_insert_with(|| SchemaObject {
            schema: database_name.clone(),
            obj_schema: schema_name,
            name: table_name,
            kind,
            columns: vec![],
            indexes: vec![],
            triggers: vec![],
        });
        entry.columns.push(col);
    }
    let mut objects: Vec<SchemaObject> = map.into_values().collect();

    // 🔍 SEARCH: "mssql table indexes triggers hydrate" — single-db editor flows still need table index/trigger metadata
    // CRITICAL for next agent:
    // 1) Single-db mode uses the active DB context, so sys.* reads do not need a 3-part prefix.
    // 2) Keep this before procedures are appended so table metadata is complete for P1/P2 consumers.
    // 3) PK indexes must remain in the payload so the tree can show them explicitly.
    attach_table_indexes_and_triggers(connection_id, &mut objects, "")
        .await?;

    // 🔍 SEARCH: "mssql schema procedures single-db" — add stored procedures when the session is already scoped to one database
    // CRITICAL for next agent:
    // 1) schema MUST stay the active database name so P1 groups procedures under the real DB folder.
    // 2) obj_schema stores the SQL schema (for example dbo) and is reused by P2 to script/edit procedures.
    // 3) Procedures do not populate columns/indexes/triggers here; detailed metadata is fetched lazily by the designer.
    let procedure_rows = query(connection_id, "
        SELECT
            ROUTINE_SCHEMA AS routine_schema,
            ROUTINE_NAME   AS routine_name
        FROM INFORMATION_SCHEMA.ROUTINES
        WHERE ROUTINE_TYPE = 'PROCEDURE'
          AND ROUTINE_SCHEMA NOT IN ('sys','INFORMATION_SCHEMA')
        ORDER BY ROUTINE_SCHEMA, ROUTINE_NAME
    ").await?;
    for row in &procedure_rows.rows {
        let obj = match &row.0 {
            Value::Object(m) => m,
            _ => continue,
        };
        let get_str = |k: &str| obj.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let routine_schema = get_str("routine_schema");
        let routine_name = get_str("routine_name");
        if routine_name.is_empty() {
            continue;
        }
        objects.push(SchemaObject {
            schema: database_name.clone(),
            obj_schema: routine_schema,
            name: routine_name,
            kind: "procedure".to_string(),
            columns: vec![],
            indexes: vec![],
            triggers: vec![],
        });
    }
    objects.sort_by(|a, b| (&a.schema, &a.kind, &a.obj_schema, &a.name).cmp(&(&b.schema, &b.kind, &b.obj_schema, &b.name)));
    Ok(objects)
}

// 🔍 SEARCH: "mssql attach table indexes triggers" — fill SchemaObject.indexes / triggers from sys.* metadata
// CRITICAL for next agent:
// 1) Only table objects are hydrated here; procedures keep empty arrays by design.
// 2) `source_prefix` is either "" (active DB) or "[db]." (navigator multi-DB path).
// 3) Trigger event text may be a comma-separated list (INSERT, UPDATE, DELETE) for multi-event SQL Server triggers.
async fn attach_table_indexes_and_triggers(
    connection_id: &str,
    objects: &mut [SchemaObject],
    source_prefix: &str,
) -> Result<(), String> {
    use std::collections::HashMap;

    let mut table_lookup: HashMap<(String, String), usize> = HashMap::new();
    for (idx, obj) in objects.iter().enumerate() {
        if obj.kind == "table" {
            table_lookup.insert((obj.obj_schema.clone(), obj.name.clone()), idx);
        }
    }
    if table_lookup.is_empty() {
        return Ok(());
    }

    let index_sql = format!(
        "
        SELECT
            s.name AS table_schema,
            t.name AS table_name,
            i.name AS index_name,
            CAST(i.is_unique AS BIT) AS is_unique,
            CASE
                WHEN i.is_primary_key = 1 THEN 'pk'
                WHEN i.is_unique_constraint = 1 THEN 'u'
                ELSE 'c'
            END AS origin,
            CAST(i.has_filter AS BIT) AS partial
        FROM {source_prefix}sys.tables t
        JOIN {source_prefix}sys.schemas s
            ON s.schema_id = t.schema_id
        JOIN {source_prefix}sys.indexes i
            ON i.object_id = t.object_id
        WHERE s.name NOT IN ('sys','INFORMATION_SCHEMA')
          AND i.name IS NOT NULL
          AND i.type_desc <> 'HEAP'
          AND i.is_hypothetical = 0
        ORDER BY s.name, t.name, i.is_primary_key DESC, i.is_unique_constraint DESC, i.name
    "
    );
    let index_rows = query(connection_id, &index_sql).await?;
    for row in &index_rows.rows {
        let obj = match &row.0 {
            Value::Object(m) => m,
            _ => continue,
        };
        let get_str = |k: &str| obj.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let get_bool = |k: &str| obj.get(k).and_then(|v| v.as_bool()).unwrap_or(false);
        let table_schema = get_str("table_schema");
        let table_name = get_str("table_name");
        let index_name = get_str("index_name");
        if index_name.is_empty() {
            continue;
        }
        let Some(&target_idx) = table_lookup.get(&(table_schema, table_name)) else {
            continue;
        };
        objects[target_idx].indexes.push(SchemaIndex {
            name: index_name,
            unique: get_bool("is_unique"),
            origin: get_str("origin"),
            partial: get_bool("partial"),
        });
    }

    let trigger_sql = format!(
        "
        SELECT
            s.name AS table_schema,
            t.name AS table_name,
            tr.name AS trigger_name,
            CASE WHEN tr.is_instead_of_trigger = 1 THEN 'INSTEAD OF' ELSE 'AFTER' END AS trigger_timing,
            COALESCE(
                NULLIF(
                    STUFF((
                        SELECT ', ' + te.type_desc
                        FROM {source_prefix}sys.trigger_events te
                        WHERE te.object_id = tr.object_id
                        ORDER BY te.type_desc
                        FOR XML PATH(''), TYPE
                    ).value('.', 'nvarchar(max)'), 1, 2, ''),
                    ''
                ),
                'UNKNOWN'
            ) AS trigger_event
        FROM {source_prefix}sys.triggers tr
        JOIN {source_prefix}sys.tables t
            ON t.object_id = tr.parent_id
        JOIN {source_prefix}sys.schemas s
            ON s.schema_id = t.schema_id
        WHERE tr.parent_class = 1
          AND tr.is_ms_shipped = 0
          AND s.name NOT IN ('sys','INFORMATION_SCHEMA')
        ORDER BY s.name, t.name, tr.name
    "
    );
    let trigger_rows = query(connection_id, &trigger_sql).await?;
    for row in &trigger_rows.rows {
        let obj = match &row.0 {
            Value::Object(m) => m,
            _ => continue,
        };
        let get_str = |k: &str| obj.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let table_schema = get_str("table_schema");
        let table_name = get_str("table_name");
        let trigger_name = get_str("trigger_name");
        if trigger_name.is_empty() {
            continue;
        }
        let Some(&target_idx) = table_lookup.get(&(table_schema, table_name)) else {
            continue;
        };
        objects[target_idx].triggers.push(SchemaTrigger {
            name: trigger_name,
            timing: get_str("trigger_timing"),
            event: get_str("trigger_event"),
            sql: String::new(),
        });
    }

    Ok(())
}

// ── Internal helpers ────────────────────────────────────────────────────────

/// Convert a tiberius Row to serde_json::Value (Object).
// 🔍 SEARCH: "tiberius row to json" | "ColumnData safe match" — row.cells() avoids all panics
// CRITICAL for next agent:
// 1) row.get::<T>() calls .unwrap() internally → panics on type mismatch — DO NOT USE for generic rows
// 2) row.cells() yields (&Column, &ColumnData<'static>) — exhaustive match, zero panics
// 3) tds73 variants (DateTime2/Date/Time/DateTimeOffset) require feature="tds73"; not enabled → fall through to Null
fn row_to_json(row: &Row) -> Value {
    use tiberius::ColumnData;
    use serde_json::Map;
    let mut map = Map::new();
    for (col, data) in row.cells() {
        let name = col.name().to_string();
        // 🔍 SEARCH: "ColumnData match" — direct enum match on &ColumnData<'static>
        let val: Value = match data {
            ColumnData::Bit(Some(v))     => Value::Bool(*v),
            ColumnData::U8(Some(v))      => Value::Number((*v).into()),
            ColumnData::I16(Some(v))     => Value::Number((*v).into()),
            ColumnData::I32(Some(v))     => Value::Number((*v).into()),
            ColumnData::I64(Some(v))     => Value::Number((*v).into()),
            ColumnData::F32(Some(v))     => serde_json::Number::from_f64(*v as f64)
                .map(Value::Number).unwrap_or(Value::Null),
            ColumnData::F64(Some(v))     => serde_json::Number::from_f64(*v)
                .map(Value::Number).unwrap_or(Value::Null),
            ColumnData::String(Some(s))  => Value::String(s.to_string()),
            ColumnData::Guid(Some(u))    => Value::String(u.to_string()),
            ColumnData::Numeric(Some(n)) => {
                // scale = decimal digits; value = integer representation without point
                let scale = n.scale() as i32;
                let f = n.value() as f64 / 10_f64.powi(scale);
                serde_json::Number::from_f64(f)
                    .map(Value::Number)
                    .unwrap_or_else(|| Value::String(n.value().to_string()))
            },
            ColumnData::DateTime(Some(dt))      => Value::String(format!("{:?}", dt)),
            ColumnData::SmallDateTime(Some(dt)) => Value::String(format!("{:?}", dt)),
            ColumnData::Xml(Some(x))            => Value::String(x.to_string()),
            // All None variants, Binary, and tds73-gated types → JSON null
            _ => Value::Null,
        };
        map.insert(name, val);
    }
    Value::Object(map)
}

// 🔍 SEARCH: "mssql use database helper" — enforce requested DB after connect
// CRITICAL for next agent:
// 1) USE cannot be parameterized, so identifier quoting is mandatory
// 2) This is only for database names, not arbitrary SQL fragments
async fn use_database_for_client(client: &mut MssqlClient, database: &str) -> Result<(), String> {
    let database = database.trim();
    if database.is_empty() {
        return Ok(());
    }
    let sql = format!("USE {}", quote_tsql_identifier(database));
    client.execute_sql(sql.as_str())
        .await
        .map_err(|e| format!("USE [{}] failed: {}", database, e))?;
    Ok(())
}

// 🔍 SEARCH: "mssql current database helper" — reads DB_NAME() from live tiberius client
async fn current_database_for_client(client: &mut MssqlClient) -> Result<String, String> {
    let rows = client.query_rows("SELECT DB_NAME() AS current_database")
        .await
        .map_err(|e| format!("current db query error: {}", e))?;
    let row = rows.first().ok_or_else(|| "current db query returned no rows".to_string())?;
    row_to_json(row)
        .get("current_database")
        .and_then(|v| v.as_str())
        .map(|v| v.to_string())
        .filter(|v| !v.is_empty())
        .ok_or_else(|| "current db query returned empty database name".to_string())
}

// 🔍 SEARCH: "list_user_databases_for_client" — returns all non-system user DBs on the instance
// CRITICAL for next agent:
// 1) Filter by name NOT IN system DBs — database_id > 4 is NOT used because restored/attached DBs
//    can have low database_id values and would be incorrectly excluded
// 2) is_distributor = 0 excludes the SQL Server replication 'distribution' DB
// 3) name NOT IN excludes the 4 fixed system DBs + SSIS/SSRS infrastructure catalogs
//    + DWConfiguration/DWDiagnostics/DWQueue (SQL Server DW / Synapse internal infrastructure DBs)
// 4) used by connect() for single-DB auto-switch AND by schema() for multi-db enumeration
async fn list_user_databases_for_client(client: &mut MssqlClient) -> Result<Vec<String>, String> {
    let rows = client.query_rows(
        "SELECT name FROM sys.databases \
         WHERE state_desc = 'ONLINE' \
           AND is_distributor = 0 \
           AND name NOT IN ('master','tempdb','model','msdb','SSISDB','ReportServer','ReportServerTempDB','ReportServerTempDB2012','DWConfiguration','DWDiagnostics','DWQueue') \
         ORDER BY name"
    )
        .await
        .map_err(|e| format!("list user db query error: {}", e))?;
    let dbs: Vec<String> = rows.iter()
        .filter_map(|row| row_to_json(row).get("name").and_then(|v| v.as_str()).map(|v| v.to_string()))
        .collect();
    Ok(dbs)
}

// 🔍 SEARCH: "mssql identifier quote" — bracket-escapes database names for USE [db]
fn quote_tsql_identifier(value: &str) -> String {
    format!("[{}]", value.replace(']', "]]"))
}

// 🔍 SEARCH: "db1hub sqlite subcrate" | "rusqlite backend"
// CRITICAL for next agent:
// 1) main app keeps sqlx; DB1Hub SQLite Studio features route through this rusqlite subcrate only
// 2) registry stores connection_id -> database path, then opens direct rusqlite connections per operation
// 3) returned rows are serde_json objects so Tauri can pass them straight back to the frontend

use dashmap::DashMap;
use once_cell::sync::Lazy;
use rusqlite::{types::ValueRef, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value};
use std::time::Instant;

#[derive(Clone, Debug)]
struct SqliteEntry {
    path: String,
}

static SQLITE_CONNECTIONS: Lazy<DashMap<String, SqliteEntry>> = Lazy::new(DashMap::new);

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct PingResult {
    pub ok: bool,
    pub latency_ms: u64,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct QueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Value>,
    pub row_count: usize,
    pub duration_ms: u64,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SchemaColumn {
    pub name: String,
    pub data_type: String,
    pub nullable: bool,
    pub is_primary: bool,
    pub is_identity: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SchemaIndex {
    pub name: String,
    pub unique: bool,
    pub origin: String,
    pub partial: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SchemaTrigger {
    pub name: String,
    pub event: String,
    pub timing: String,
    pub sql: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SchemaObject {
    pub schema: String,
    pub name: String,
    pub kind: String,
    pub columns: Vec<SchemaColumn>,
    pub indexes: Vec<SchemaIndex>,
    pub triggers: Vec<SchemaTrigger>,
}

pub fn connect(connection_id: &str, database_path: &str) -> Result<u64, String> {
    // 🔍 SEARCH: "sqlite subcrate connect" - validates file path and registers SQLite connection metadata
    // CRITICAL for next agent:
    // 1) sqlite registry stores only the file path; each command opens rusqlite directly from that path
    // 2) db_connect for SQLite must NOT depend on keyring or sqlx pool state
    let t0 = Instant::now();
    let conn = Connection::open(database_path).map_err(|e| e.to_string())?;
    conn.query_row("SELECT 1", [], |_row| Ok(())).map_err(|e| e.to_string())?;
    SQLITE_CONNECTIONS.insert(
        connection_id.to_string(),
        SqliteEntry {
            path: database_path.to_string(),
        },
    );
    Ok(t0.elapsed().as_millis() as u64)
}

pub fn disconnect(connection_id: &str) {
    SQLITE_CONNECTIONS.remove(connection_id);
}

pub fn has_connection(connection_id: &str) -> bool {
    SQLITE_CONNECTIONS.contains_key(connection_id)
}

pub fn ping(connection_id: &str) -> Result<PingResult, String> {
    let t0 = Instant::now();
    let conn = open_registered(connection_id)?;
    conn.query_row("SELECT 1", [], |_row| Ok(())).map_err(|e| e.to_string())?;
    Ok(PingResult {
        ok: true,
        latency_ms: t0.elapsed().as_millis() as u64,
    })
}

pub fn query(connection_id: &str, sql: &str) -> Result<QueryResult, String> {
    let t0 = Instant::now();
    let conn = open_registered(connection_id)?;
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let columns: Vec<String> = stmt.column_names().iter().map(|name| (*name).to_string()).collect();

    if stmt.column_count() == 0 {
        drop(stmt);
        conn.execute_batch(sql).map_err(|e| e.to_string())?;
        return Ok(QueryResult {
            columns: vec![],
            rows: vec![],
            row_count: 0,
            duration_ms: t0.elapsed().as_millis() as u64,
        });
    }

    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    let mut json_rows: Vec<Value> = vec![];
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        json_rows.push(row_to_json(row, &columns)?);
    }

    Ok(QueryResult {
        columns,
        row_count: json_rows.len(),
        rows: json_rows,
        duration_ms: t0.elapsed().as_millis() as u64,
    })
}

pub fn schema(connection_id: &str) -> Result<Vec<SchemaObject>, String> {
    let conn = open_registered(connection_id)?;
    fetch_schema(&conn)
}

pub fn execute_batch(connection_id: &str, sql: &str) -> Result<u64, String> {
    let t0 = Instant::now();
    let conn = open_registered(connection_id)?;
    conn.execute_batch(sql).map_err(|e| e.to_string())?;
    Ok(t0.elapsed().as_millis() as u64)
}

fn open_registered(connection_id: &str) -> Result<Connection, String> {
    let Some(entry) = SQLITE_CONNECTIONS.get(connection_id) else {
        return Err(format!("no sqlite connection for {}", connection_id));
    };
    Connection::open(&entry.path).map_err(|e| e.to_string())
}

fn fetch_schema(conn: &Connection) -> Result<Vec<SchemaObject>, String> {
    // 🔍 SEARCH: "sqlite subcrate schema fetch" - schema/index/trigger discovery via rusqlite + PRAGMA
    // CRITICAL for next agent:
    // 1) schema output matches DB1Hub frontend contract: tables/views + columns/indexes/triggers
    // 2) quote identifiers before PRAGMA calls so unusual table names stay readable
    let mut stmt = conn
        .prepare("SELECT name, type, coalesce(sql, '') FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .map_err(|e| e.to_string())?;
    let entries = stmt
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2).unwrap_or_default())))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut objects: Vec<SchemaObject> = vec![];
    for (name, kind, create_sql) in entries {
        let quoted = quote_ident(&name);
        let has_autoincrement = create_sql.to_uppercase().contains("AUTOINCREMENT");

        let mut col_stmt = conn
            .prepare(&format!("PRAGMA table_info({})", quoted))
            .map_err(|e| e.to_string())?;
        // 🔍 SEARCH: "sqlite autoincrement identity schema" | "sqlite insert pk guard" - expose AUTOINCREMENT PK columns so the shared Data panel disables manual insert edits
        // CRITICAL for next agent:
        // 1) PRAGMA table_info does not expose AUTOINCREMENT directly, so sqlite_master.sql must be checked too.
        // 2) Only the PRIMARY KEY column gets is_identity=true when AUTOINCREMENT is present.
        // 3) Do-not-break rule: plain INTEGER PRIMARY KEY without AUTOINCREMENT remains non-identity here.
        let columns = col_stmt
            .query_map([], |row| {
                let is_primary = row.get::<_, i64>(5).unwrap_or(0) > 0;
                Ok(SchemaColumn {
                    name: row.get::<_, String>(1)?,
                    data_type: row.get::<_, String>(2).unwrap_or_default(),
                    nullable: row.get::<_, i64>(3).unwrap_or(0) == 0,
                    is_primary,
                    is_identity: has_autoincrement && is_primary,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        let indexes = if kind == "table" {
            let mut idx_stmt = conn
                .prepare(&format!("PRAGMA index_list({})", quoted))
                .map_err(|e| e.to_string())?;
            let idx_rows: Vec<SchemaIndex> = idx_stmt
                .query_map([], |row| {
                    Ok(SchemaIndex {
                        name: row.get::<_, String>(1)?,
                        unique: row.get::<_, i64>(2).unwrap_or(0) != 0,
                        origin: row.get::<_, String>(3).unwrap_or_else(|_| "c".to_string()),
                        partial: row.get::<_, i64>(4).unwrap_or(0) != 0,
                    })
                })
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            idx_rows
        } else {
            vec![]
        };

        let triggers = if kind == "table" {
            let mut trg_stmt = conn
                .prepare("SELECT name, sql FROM sqlite_master WHERE type='trigger' AND tbl_name=?1 ORDER BY name")
                .map_err(|e| e.to_string())?;
            let trig_rows: Vec<SchemaTrigger> = trg_stmt
                .query_map([name.as_str()], |row| {
                    let trig_name: String = row.get(0)?;
                    let sql: String = row.get(1).unwrap_or_default();
                    let upper = sql.to_uppercase();
                    let timing = if upper.contains("BEFORE") {
                        "BEFORE"
                    } else if upper.contains("INSTEAD OF") {
                        "INSTEAD OF"
                    } else {
                        "AFTER"
                    };
                    let event = if upper.contains("INSERT") {
                        "INSERT"
                    } else if upper.contains("UPDATE") {
                        "UPDATE"
                    } else {
                        "DELETE"
                    };
                    Ok(SchemaTrigger {
                        name: trig_name,
                        event: event.to_string(),
                        timing: timing.to_string(),
                        sql,
                    })
                })
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            trig_rows
        } else {
            vec![]
        };

        objects.push(SchemaObject {
            schema: "main".to_string(),
            name,
            kind,
            columns,
            indexes,
            triggers,
        });
    }

    Ok(objects)
}

fn row_to_json(row: &rusqlite::Row<'_>, columns: &[String]) -> Result<Value, String> {
    let mut map = Map::new();
    for (index, name) in columns.iter().enumerate() {
        let value = match row.get_ref(index).map_err(|e| e.to_string())? {
            ValueRef::Null => Value::Null,
            ValueRef::Integer(v) => Value::Number(Number::from(v)),
            ValueRef::Real(v) => Number::from_f64(v).map(Value::Number).unwrap_or(Value::Null),
            ValueRef::Text(v) => Value::String(String::from_utf8_lossy(v).into_owned()),
            ValueRef::Blob(v) => Value::String(format!("<blob:{}>", v.len())),
        };
        map.insert(name.clone(), value);
    }
    Ok(Value::Object(map))
}

fn quote_ident(value: &str) -> String {
    format!("\"{}\"", value.replace('"', "\"\""))
}
/*
====================================================================
FILE: src-tauri/src/db1hub_sp_test.rs
LINES: ≤250 target
USED BY: src-tauri/src/lib.rs, src/lib/db1hub/workspace/WorkspaceSpPanel.svelte
PURPOSE: Provides dedicated SP Parse(NOEXEC) and SP PreTest(flow) commands for MSSQL-backed staged validation.
TRIGGER: Invoked from WorkspaceSpPanel stage actions: SP Parse and SP PreTest.
EVENT FLOW: Svelte action → Tauri command → MSSQL query execution → normalized flow DTO → Svelte UI badges/flow list.
FUNCTIONS: sp_parse_noexec, sp_pretest_flow, classify_block_type, build_flow_blocks_from_sql
CRITICAL:
- MSSQL-only path for now; caller must hold a connected MSSQL session.
- PreTest is sandboxed by caller SQL (BEGIN TRAN ... ROLLBACK) and this module only executes one batch.
- Error parsing is best-effort (line/error code extraction from SQL Server message text).
====================================================================
*/

use crate::mssql_backend;
use serde::Serialize;
use std::time::Instant;

#[derive(Serialize, Debug, Clone)]
pub struct SpParseNoexecResult {
    pub ok: bool,
    pub duration_ms: u64,
    pub error_message: Option<String>,
    pub error_line: Option<u32>,
    pub error_code: Option<i32>,
}

#[derive(Serialize, Debug, Clone)]
pub struct SpPretestFlowBlock {
    pub block_order: u16,
    pub block_type: String,
    pub block_label: String,
    pub status: String,
    pub sql_preview: String,
    pub error_code: Option<i32>,
    pub error_message: Option<String>,
    pub var_snapshot: Option<String>,
    pub rows_affected: Option<i32>,
    pub transaction_state: Option<String>,
}

#[derive(Serialize, Debug, Clone)]
pub struct SpPretestFlowResult {
    pub ok: bool,
    pub duration_ms: u64,
    pub blocks: Vec<SpPretestFlowBlock>,
    pub error_message: Option<String>,
    pub error_line: Option<u32>,
    pub error_code: Option<i32>,
}

#[derive(Serialize, Debug, Clone)]
pub struct SpCreateResult {
    pub created: bool,
    pub create_duration_ms: u64,
    pub create_error: Option<String>,
    pub server_test_ran: bool,
    pub server_test_ok: bool,
    pub server_test_duration_ms: Option<u64>,
    pub server_test_error: Option<String>,
}

fn escape_sql_literal(value: &str) -> String {
    value.replace('\'', "''")
}

fn extract_error_line(message: &str) -> Option<u32> {
    let lower = message.to_lowercase();
    let line_token = "line ";
    let idx = lower.find(line_token)?;
    let after = &lower[(idx + line_token.len())..];
    let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse::<u32>().ok()
}

fn extract_error_code(message: &str) -> Option<i32> {
    let lower = message.to_lowercase();
    for token in ["msg ", "error "] {
        if let Some(idx) = lower.find(token) {
            let after = &lower[(idx + token.len())..];
            let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(parsed) = digits.parse::<i32>() {
                return Some(parsed);
            }
        }
    }
    None
}

fn trim_preview(sql: &str) -> String {
    let compact = sql.split_whitespace().collect::<Vec<_>>().join(" ");
    let max = 120;
    if compact.chars().count() <= max {
        return compact;
    }
    compact.chars().take(max).collect::<String>() + "…"
}

fn classify_block_type(statement: &str) -> &'static str {
    let upper = statement.trim().to_uppercase();
    if upper.starts_with("DECLARE ") { return "Variable Declaration"; }
    if upper.starts_with("SET ") { return "Variable Assignment"; }
    if upper.starts_with("IF ") || upper.contains(" ELSE ") { return "Condition"; }
    if upper.contains("EXISTS") || upper.contains(" LIKE ") || upper.contains(" BETWEEN ") || upper.contains(" IN ") { return "Existence / Match"; }
    if upper.contains("COALESCE") || upper.contains("ISNULL") || upper.contains("NULLIF") { return "Null / Default Handling"; }
    if upper.contains("CASE ") { return "Case Logic"; }
    if upper.starts_with("WHILE ") || upper.contains(" CURSOR ") { return "Loop"; }
    if upper.contains("BEGIN TRAN") || upper.contains("COMMIT") || upper.contains("ROLLBACK") { return "Transaction"; }
    if upper.contains("BEGIN TRY") || upper.contains("BEGIN CATCH") { return "TRY/CATCH"; }
    if upper.contains("SP_EXECUTESQL") || upper.starts_with("EXEC ") || upper.starts_with("EXECUTE ") { return "Dynamic SQL"; }
    if upper.starts_with("SELECT ") { return "Data Read"; }
    if upper.starts_with("INSERT ") || upper.starts_with("UPDATE ") || upper.starts_with("DELETE ") || upper.starts_with("MERGE ") { return "Data Write"; }
    if upper.starts_with("CREATE ") || upper.starts_with("ALTER ") || upper.starts_with("DROP ") || upper.starts_with("TRUNCATE ") { return "Schema / DDL"; }
    if upper.contains("#") || upper.contains("@TABLE") { return "Temp Object"; }
    if upper.starts_with("WITH ") { return "CTE / Subquery"; }
    if upper.starts_with("RETURN") { return "Return / Result"; }
    "Validation"
}

fn build_flow_blocks_from_sql(procedure_sql: &str) -> Vec<SpPretestFlowBlock> {
    let body = procedure_sql
        .split_once(" AS ")
        .map(|(_, tail)| tail)
        .unwrap_or(procedure_sql)
        .trim();

    let statements: Vec<String> = body
        .split(';')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect();

    if statements.is_empty() {
        return vec![SpPretestFlowBlock {
            block_order: 1,
            block_type: "Return / Result".to_string(),
            block_label: "Block 1".to_string(),
            status: "executed".to_string(),
            sql_preview: "No executable statements detected.".to_string(),
            error_code: None,
            error_message: None,
            var_snapshot: None,
            rows_affected: None,
            transaction_state: Some("unknown".to_string()),
        }];
    }

    statements
        .iter()
        .enumerate()
        .map(|(idx, stmt)| SpPretestFlowBlock {
            block_order: (idx + 1) as u16,
            block_type: classify_block_type(stmt).to_string(),
            block_label: format!("Block {}", idx + 1),
            status: "executed".to_string(),
            sql_preview: trim_preview(stmt),
            error_code: None,
            error_message: None,
            var_snapshot: None,
            rows_affected: None,
            transaction_state: Some("active".to_string()),
        })
        .collect()
}

#[tauri::command]
pub async fn sp_parse_noexec(connection_id: String, procedure_sql: String) -> Result<SpParseNoexecResult, String> {
    if !mssql_backend::has_connection(&connection_id) {
        return Err(format!("no mssql connection for {}", connection_id));
    }

    let wrapped_sql = format!(
        "BEGIN TRY\n\
         SET NOEXEC ON;\n\
         EXEC sys.sp_executesql N'{}';\n\
         SET NOEXEC OFF;\n\
         END TRY\n\
         BEGIN CATCH\n\
         SET NOEXEC OFF;\n\
         THROW;\n\
         END CATCH;",
        escape_sql_literal(&procedure_sql)
    );

    let t0 = Instant::now();
    match mssql_backend::query(&connection_id, &wrapped_sql).await {
        Ok(_) => Ok(SpParseNoexecResult {
            ok: true,
            duration_ms: t0.elapsed().as_millis() as u64,
            error_message: None,
            error_line: None,
            error_code: None,
        }),
        Err(err) => Ok(SpParseNoexecResult {
            ok: false,
            duration_ms: t0.elapsed().as_millis() as u64,
            error_line: extract_error_line(&err),
            error_code: extract_error_code(&err),
            error_message: Some(err),
        }),
    }
}

#[tauri::command]
pub async fn sp_pretest_flow(
    connection_id: String,
    procedure_sql: String,
    execution_sql: String,
) -> Result<SpPretestFlowResult, String> {
    if !mssql_backend::has_connection(&connection_id) {
        return Err(format!("no mssql connection for {}", connection_id));
    }

    let base_blocks = build_flow_blocks_from_sql(&procedure_sql);
    let t0 = Instant::now();

    match mssql_backend::query_drain_multi(&connection_id, &execution_sql).await {
        Ok(_) => {
            let blocks = base_blocks
                .into_iter()
                .map(|mut b| {
                    b.status = "executed".to_string();
                    b.transaction_state = Some("rolled_back".to_string());
                    b
                })
                .collect();
            Ok(SpPretestFlowResult {
                ok: true,
                duration_ms: t0.elapsed().as_millis() as u64,
                blocks,
                error_message: None,
                error_line: None,
                error_code: None,
            })
        }
        Err(err) => {
            let error_line = extract_error_line(&err);
            let error_code = extract_error_code(&err);
            let fail_idx = error_line
                .and_then(|line| usize::try_from(line).ok())
                .and_then(|line| line.checked_sub(1))
                .unwrap_or(0)
                .min(base_blocks.len().saturating_sub(1));

            let blocks = base_blocks
                .into_iter()
                .enumerate()
                .map(|(idx, mut b)| {
                    if idx < fail_idx {
                        b.status = "executed".to_string();
                    } else if idx == fail_idx {
                        b.status = "failed".to_string();
                        b.error_code = error_code;
                        b.error_message = Some(err.clone());
                    } else {
                        b.status = "skipped".to_string();
                    }
                    b.transaction_state = Some("rolled_back".to_string());
                    b
                })
                .collect();

            Ok(SpPretestFlowResult {
                ok: false,
                duration_ms: t0.elapsed().as_millis() as u64,
                blocks,
                error_message: Some(err),
                error_line,
                error_code,
            })
        }
    }
}

#[tauri::command]
pub async fn sp_create_procedure(
    connection_id: String,
    create_sql: String,
    final_test_sql: Option<String>,
) -> Result<SpCreateResult, String> {
    if !mssql_backend::has_connection(&connection_id) {
        return Err(format!("no mssql connection for {}", connection_id));
    }

    let create_t0 = Instant::now();
    let create_result = mssql_backend::query(&connection_id, &create_sql).await;
    let create_duration_ms = create_t0.elapsed().as_millis() as u64;

    if let Err(err) = create_result {
        return Ok(SpCreateResult {
            created: false,
            create_duration_ms,
            create_error: Some(err),
            server_test_ran: false,
            server_test_ok: false,
            server_test_duration_ms: None,
            server_test_error: None,
        });
    }

    if let Some(test_sql) = final_test_sql {
        if !test_sql.trim().is_empty() {
            let test_t0 = Instant::now();
            let test_result = mssql_backend::query(&connection_id, &test_sql).await;
            let server_test_duration_ms = Some(test_t0.elapsed().as_millis() as u64);
            return Ok(match test_result {
                Ok(_) => SpCreateResult {
                    created: true,
                    create_duration_ms,
                    create_error: None,
                    server_test_ran: true,
                    server_test_ok: true,
                    server_test_duration_ms,
                    server_test_error: None,
                },
                Err(err) => SpCreateResult {
                    created: true,
                    create_duration_ms,
                    create_error: None,
                    server_test_ran: true,
                    server_test_ok: false,
                    server_test_duration_ms,
                    server_test_error: Some(err),
                },
            });
        }
    }

    Ok(SpCreateResult {
        created: true,
        create_duration_ms,
        create_error: None,
        server_test_ran: false,
        server_test_ok: false,
        server_test_duration_ms: None,
        server_test_error: None,
    })
}

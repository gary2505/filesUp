/**
====================================================================
FILE: src-tauri/src/testing/test_orchestrator.rs
LINES: ~120
USED BY: lib.rs (Tauri command registration)
PURPOSE: AI agent test harness - picks tests from .ai/test-list/, runs them, logs results, moves to history
TRIGGER: Tauri command `run_next_test` invoked by frontend AutotestRunner on app startup
EVENT FLOW: Frontend mount → invoke("run_next_test") → pick first .toml → parse → dispatch to test_cases → log result
FUNCTIONS: run_next_test (Tauri command), pick_next_test, parse_test_file, execute_test
CRITICAL:
- Tests in .ai/test-list/ are sorted lexicographically (001-*, 002-*, etc.)
- Only first test is executed per run (allows incremental debugging)
- Successful tests moved to .ai/test-history/
- Failed tests remain in .ai/test-list/ for rerun
====================================================================
*/

use std::{
    fs,
    path::{Path, PathBuf},
};

use serde::Deserialize;

use crate::debug::debug_bundle;
use super::test_cases;

#[allow(dead_code)] // Fields used for TOML parsing, may be used for enhanced logging later
#[derive(Debug, Deserialize)]
struct TestDescription {
    what: Option<String>,
    how: Option<String>,
    expected: Option<String>,
}

#[allow(dead_code)] // Fields used for TOML parsing
#[derive(Debug, Deserialize)]
struct TestTarget {
    path: String,
    #[serde(default = "default_target_type")]
    r#type: String,
}

fn default_target_type() -> String {
    "dir".to_string()
}

#[allow(dead_code)] // Fields used for TOML parsing, name/description for future logging
#[derive(Debug, Deserialize)]
struct TestFile {
    id: String,
    name: String,
    runner: String,
    #[serde(default)]
    description: Option<TestDescription>,
    #[serde(default)]
    target: Option<TestTarget>,
    #[serde(default)]
    restart: Option<String>, // "normal" or "full" - controls restart behavior after test passes
}

fn ai_root() -> PathBuf {
    // Try multiple strategies to find project root
    let strategies = [
        // Strategy 1: Relative from binary (works in dev and production)
        PathBuf::from("..").join(".ai"),
        // Strategy 2: Absolute from CARGO_MANIFEST_DIR (compile-time)
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap_or(Path::new("..")).join(".ai"),
        // Strategy 3: Current working directory (fallback)
        std::env::current_dir().unwrap_or_default().join(".ai"),
    ];

    // Return first existing directory, or default to first strategy
    for path in &strategies {
        if path.exists() {
            return path.clone();
        }
    }

    strategies[0].clone()
}

fn test_list_dir() -> PathBuf {
    ai_root().join("test-list")
}

fn test_history_dir() -> PathBuf {
    ai_root().join("test-history")
}

fn ensure_dirs() -> std::io::Result<()> {
    let test_list = test_list_dir();
    let test_history = test_history_dir();
    
    fs::create_dir_all(&test_list)?;
    fs::create_dir_all(&test_history)?;
    
    Ok(())
}

fn list_files_sorted(dir: &Path) -> std::io::Result<Vec<PathBuf>> {
    if !dir.exists() {
        let err_msg = format!("Directory does not exist: {}", dir.display());
        return Err(std::io::Error::new(std::io::ErrorKind::NotFound, err_msg));
    }
    
    let mut entries: Vec<_> = fs::read_dir(dir)?
        .filter_map(|entry| entry.ok())
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().map_or(false, |ext| ext == "toml"))
        .collect();

    // Sort by numeric prefix (001-, 003-, 005-...) extracted from filename
    entries.sort_by_key(|path| {
        path.file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| name.split('-').next())
            .and_then(|prefix| prefix.parse::<u32>().ok())
            .unwrap_or(u32::MAX) // Files without numeric prefix go last
    });
    
    Ok(entries)
}

/// Pick the next test to run from .ai/test-list (by numeric prefix order: 1, 2, 3, 5, 7...)
fn pick_next_test() -> std::io::Result<Option<PathBuf>> {
    let test_dir = test_list_dir();
    let test_dir_display = test_dir.display().to_string();
    
    // Check if directory exists before listing
    if !test_dir.exists() {
        println!("⚠️  test-list directory not found: {}", test_dir_display);
        return Ok(None);
    }
    
    let list_files = list_files_sorted(&test_dir)?;
    let count = list_files.len();
    
    if count == 0 {
        // Only log when no tests - quiet otherwise
    } else {
        if let Some(first) = list_files.first() {
            println!("🎯 Next test: {}", first.file_name().unwrap_or_default().to_string_lossy());
        }
    }
    
    Ok(list_files.into_iter().next())
}

fn parse_test_file(path: &Path) -> Result<TestFile, String> {
    let content = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read test file {}: {e}", path.display()))?;
    toml::from_str(&content)
        .map_err(|e| format!("Failed to parse TOML in {}: {e}", path.display()))
}

fn execute_test(app: &tauri::AppHandle, test: &TestFile) -> Result<(), String> {
    match test.runner.as_str() {
        "delete_engine_delete_to_bin" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::delete_engine_delete_to_bin(&target_path)
        }

        "delete_engine_fallback_permanent" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::delete_engine_fallback_permanent(&target_path)
        }

        "delete_to_trash_single_file" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::delete_to_trash_single_file(&target_path)
        }

        "delete_to_trash_folder" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::delete_to_trash_folder(&target_path)
        }

        "delete_fallback_network_path" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::delete_fallback_network_path(&target_path)
        }

        "delete_permanent_direct" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::delete_permanent_direct(&target_path)
        }

        "verify_metadata_json" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::verify_metadata_json(&target_path)
        }

        "verify_staging_cleanup" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::verify_staging_cleanup(&target_path)
        }

        "test_worker_pool_permits" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_worker_pool_permits(&target_path)
        }

        "test_cancel_token_delete" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_cancel_token_delete(&target_path)
        }

        "test_batch_cancel_check" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_batch_cancel_check(&target_path)
        }

        "test_drive_detect_ssd" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_drive_detect_ssd(&target_path)
        }

        "test_adaptive_cpu_high" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_adaptive_cpu_high(&target_path)
        }

        "test_adaptive_ram_monitor" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_adaptive_ram_monitor(&target_path)
        }

        "test_progress_events" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_progress_events(&target_path)
        }

        "test_progress_bytes" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_progress_bytes(&target_path)
        }

        "test_permission_denied" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_permission_denied(&target_path)
        }

        "test_file_in_use" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_file_in_use(&target_path)
        }

        "test_long_path" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_long_path(&target_path)
        }

        "test_stress_10k_files" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_stress_10k_files(&target_path)
        }

        "test_stress_nested_folders" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_stress_nested_folders(&target_path)
        }

        "test_stress_large_file" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_stress_large_file(&target_path)
        }

        "test_perf_5k_timing" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_perf_5k_timing(&target_path)
        }

        "test_limits_concurrent" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_limits_concurrent(&target_path)
        }

        "test_recovery_cancel" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_recovery_cancel(&target_path)
        }

        "test_staging_growth" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_staging_growth(&target_path)
        }

        "test_staging_threshold" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_staging_threshold(&target_path)
        }

        "test_staging_metadata" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_staging_metadata(&target_path)
        }

        "test_janitor_old_entries" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_janitor_old_entries(&target_path)
        }

        "test_janitor_threshold" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_janitor_threshold(&target_path)
        }

        "test_janitor_performance" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_janitor_performance(&target_path)
        }

        "test_integration_single_file" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_integration_single_file(&target_path)
        }

        "test_integration_folder_tree" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_integration_folder_tree(&target_path)
        }

        "test_integration_cancel" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_integration_cancel(&target_path)
        }

        "test_integration_metadata" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_integration_metadata(&target_path)
        }

        "test_error_permission_denied" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_error_permission_denied(app, &target_path)
        }

        "test_error_file_locked" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_error_file_locked(app, &target_path)
        }

        "test_error_clipboard_empty" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .unwrap_or_else(|| ".".to_string());

            test_cases::test_error_clipboard_empty(app, &target_path)
        }

        "test_error_disk_full" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_error_disk_full(app, &target_path)
        }

        "test_error_operation_cancelled" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_error_operation_cancelled(app, &target_path)
        }

        "test_error_file_not_found" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_error_file_not_found(app, &target_path)
        }

        "test_error_invalid_path" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .unwrap_or_else(|| ".".to_string());

            test_cases::test_error_invalid_path(app, &target_path)
        }

        "test_error_network_disconnected" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .unwrap_or_else(|| ".".to_string());

            test_cases::test_error_network_disconnected(app, &target_path)
        }

        "test_js_error_disk_space" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .unwrap_or_else(|| ".".to_string());

            test_cases::test_js_error_disk_space(app, &target_path)
        }

        "test_js_error_corrupted_folder" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .unwrap_or_else(|| ".".to_string());

            test_cases::test_js_error_corrupted_folder(app, &target_path)
        }

        "test_js_error_paste_timeout" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .unwrap_or_else(|| ".".to_string());

            test_cases::test_js_error_paste_timeout(app, &target_path)
        }

        "test_js_error_paste_failed" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .unwrap_or_else(|| ".".to_string());

            test_cases::test_js_error_paste_failed(app, &target_path)
        }

        "test_error_job_cancelled" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .unwrap_or_else(|| ".".to_string());

            test_cases::test_error_job_cancelled(app, &target_path)
        }

        "test_error_unknown_job" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .unwrap_or_else(|| ".".to_string());

            test_cases::test_error_unknown_job(app, &target_path)
        }

        "test_error_read_only" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .unwrap_or_else(|| ".".to_string());

            test_cases::test_error_read_only(app, &target_path)
        }

        "delete_flow_normal_bin" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::delete_flow_normal_bin(&target_path)
        }

        "delete_flow_permanent_checkbox" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::delete_flow_permanent_checkbox(&target_path)
        }

        "test_direct_permanent_delete" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_direct_permanent_delete(&target_path)
        }

        "test_staging_delete" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_staging_delete(&target_path)
        }

        "test_undo_staging_delete" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_undo_staging_delete(&target_path)
        }

        "test_disk_space_logging" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_disk_space_logging(&target_path)
        }

        "test_win32_idempotent_delete" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_win32_idempotent_delete(&target_path)
        }

        "test_cross_platform_delete" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_cross_platform_delete(&target_path)
        }

        "test_staging_cleanup" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_staging_cleanup(&target_path)
        }

        "test_folder_size_logging" => {
            let target_path = test
                .target
                .as_ref()
                .map(|t| t.path.clone())
                .ok_or_else(|| "Test file missing [target].path".to_string())?;

            test_cases::test_folder_size_logging(&target_path)
        }

        other => Err(format!("Unknown test runner: {other}")),
    }
}

/// Tauri command: run ALL tests sequentially in a single session.
///
/// - Runs tests in a loop WITHOUT restarting the app (dev mode friendly)
/// - Each test runs on background thread with small delay between tests
/// - If any test fails → stops and exits app for manual fix
/// - If all pass → logs ALL_DONE and stays open
#[tauri::command]
pub fn run_next_test(app: tauri::AppHandle) -> Result<(), String> {
    if let Err(e) = ensure_dirs() {
        let msg = format!("Failed to ensure test dirs: {e}");
        debug_bundle::log_event("TestRunner", "INIT_FAIL", &PathBuf::new(), &msg);
        return Err(msg);
    }

    // CRITICAL: Spawn entire test loop on background thread to avoid blocking IPC
    std::thread::spawn(move || {
        // Initial delay to let frontend fully stabilize
        std::thread::sleep(std::time::Duration::from_millis(1000));
        
        loop {
            let maybe_path = match pick_next_test() {
                Ok(p) => p,
                Err(e) => {
                    println!("❌ Test pick failed: {}", e);
                    break;
                }
            };

            let Some(test_path) = maybe_path else {
                // No more tests → done (quiet)
                break;
            };

            let test_file_name = test_path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();

            let test = match parse_test_file(&test_path) {
                Ok(t) => t,
                Err(e) => {
                    debug_bundle::log_event("TestRunner", "PARSE_FAIL", &test_path, &e);
                    println!("❌ Failed to parse {}: {}", test_file_name, e);
                    app.exit(1);
                    return;
                }
            };

            debug_bundle::log_event("TestRunner", "START", &PathBuf::from(&test.id), &test_file_name);

            match execute_test(&app, &test) {
                Ok(()) => {
                    debug_bundle::log_event("TestRunner", "RESULT", &PathBuf::from(&test.id), "OK");
                    println!("✅ TEST PASS: {} ({})", test.name, test.id);

                    // Move to history on success
                    let dest = test_history_dir().join(&test_file_name);
                    if let Err(e) = fs::rename(&test_path, &dest) {
                        let note = format!("Failed to move test to history: {e}");
                        debug_bundle::log_event("TestRunner", "HISTORY_FAIL", &PathBuf::from(&test.id), &note);
                        println!("⚠️  Warning: Could not move test to history: {e}");
                    }

                    // Small delay between tests (1s) to avoid overwhelming the system
                    println!("⏳ Next test in 1s...");
                    std::thread::sleep(std::time::Duration::from_millis(1000));
                }
                Err(err) => {
                    let note = format!("FAIL {err}");
                    debug_bundle::log_event("TestRunner", "RESULT", &PathBuf::from(&test.id), &note);
                    println!("❌ TEST FAIL: {} ({})", test.name, test.id);
                    println!("   Error: {err}");
                    
                    // Exit app on failure for manual fix
                    debug_bundle::log_event("TestRunner", "EXIT_ON_FAIL", &PathBuf::new(), "");
                    println!("🛑 Exiting app for manual fix...");
                    
                    std::thread::sleep(std::time::Duration::from_millis(1000));
                    app.exit(1);
                    return;
                }
            }
        }
    });

    // Return immediately - test loop runs in background
    Ok(())
}

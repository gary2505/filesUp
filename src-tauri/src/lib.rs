/*
 * ====================================================================
 * FilesUP - Main Application Entry Point
 * ====================================================================
 *
 * PURPOSE: Primary Tauri application setup and command registration
 * USED BY: Tauri runtime (main entry point for the application)
 * TRIGGER: Application startup
 *
 * EVENT FLOW:
 * 1. Application starts → run() function called
 * 2. Tauri builder setup with logging and DevTools
 * 3. All Tauri commands registered via generate_handler! macro
 * 4. Application runs with event loop
 *
 * FUNCTIONS:
 * - run(): Main application entry point and setup
 * - get_os_info(): Returns operating system information
 *
 * COMMANDS REGISTERED (60+):
 * Core System: greet, get_home_dir, get_os_info
 * Settings: get_settings, save_settings, reset_settings (NEW SYSTEM)
 * Legacy Settings: read_settings, write_settings (DEPRECATED)
 * File Operations: list_dir, get_directory_contents, read_directory
 * Streaming: list_dir_stream_start, list_dir_stream_cancel, list_dir_chunked
 * File Management: copy_paths, move_paths, rename_folder, delete_item
 * System Integration: reveal_in_folder, open_with_default_app
 * Thumbnails: fs_get_thumbnail
 * Logging: append_to_ex_log, read_ex_log, clear_ex_log
 *
 * STATUS: ✅ ACTIVE (Core - Critical)
 * DUPLICATIONS: None (Single entry point)
 * ISSUES: None
 * ====================================================================
 */

// 🔍 SEARCH: db1hub commands — DB query, ping, schema, AI chat, migration, cluster
mod db1hub;
mod db1hub_sp_test;
mod db1hub_pool;
mod db1hub_keyring;
// 🔍 SEARCH: "mssql_backend" — tiberius-based SQL Server connect/query/schema
mod mssql_backend;
// 🔍 SEARCH: "mssql_discover_local_targets" — Windows registry + LocalDB detection
mod mssql_discovery;
// 🔍 SEARCH: "mssql_diagnose_connection" — service status, registry port, TCP reachability
mod mssql_diagnose;
// 🔍 SEARCH: "discover_local_databases" — TCP port probe for all server-type DB providers
mod db_discovery;

mod commands;
use commands::*;
use commands::basic::{write_settings, legacy_reset_settings}; // Explicit imports for async commands
mod exlog;
use exlog::{append_to_ex_log, clear_ex_log, get_log_directory_path, read_ex_log};
mod pinned;
use pinned::{load_pinned_list, save_pinned_list, validate_pinned_path};
// ❌ REMOVED: Legacy fs_ops.rs - Use ops::fs_ops instead
// mod fs_ops;
// All copy/move/undo commands migrated to ops::fs_ops
mod metrics;

// ✅ Debug Bundle: Machine-parsable event logging to .ai/bundles/llog.md
mod debug;

// ✅ AI Agent Test Harness: .ai/test-list/ → run_next_test → .ai/test-history/
mod testing;
use testing::run_next_test;

// ✅ NEW: Staged transfer system (copy/paste with staging + smart delete)
mod transfer;
use transfer::TransferState;
use metrics::{start_metrics_loop, get_disk_free_space};
mod settings;
use settings::{get_settings, get_settings_path_cmd, reset_settings, save_settings};
mod settings_manager;
use settings_manager::{
    load_module_settings, save_module_settings, reset_module_settings,
    load_module_session, save_module_session, reset_all_module_data,
};
mod model;
mod util;

// ✅ GPS Backend: Operation registry for long-running ops
mod gps_backend;
use gps_backend::{OperationRegistry, OperationSnapshot};
mod folder_scan;

// ⚡ BULLETPROOF: Cancellation support for cooperative async operations
mod cancel;
use cancel::cancel_operation;

// ✅ NEW: File opening commands
mod open;
use open::{open_with_default, open_with_program};

// Enhanced folder renaming
use commands::fs_rename::rename_folder;

// Context Menu: Multi-OS operations (GPT5)
mod ops_multi_os;
use ops_multi_os::{reveal_in_os, restore_from_trash, zip_cancel, zip_start};
// ❌ REMOVED: trash_paths - Use ops::fs_ops::delete_to_trash instead

// Clipboard & File Operations (GPT5)
mod ops;
use ops::clipboard::ClipboardState;
use ops::fs_ops::AbortFlags;

// 🛡️ Registry Monitoring System (SysWatch)
mod registry;
use registry::RegistryOpState;

// 🔍 Folder/File Comparison Engine (2-way + 3-way)
mod compare;
use compare::manager::CompareManager;

use serde::Serialize;
use std::env::consts::{ARCH, FAMILY, OS};
use std::panic;
use tauri::Manager; // ✅ Manager trait for get_webview_window

#[derive(Serialize)]
struct OsInfo {
    os: String,     // "windows", "macos", "linux"
    arch: String,   // "x86", "x86_64", "arm", "aarch64"
    family: String, // "unix", "windows"
}

#[tauri::command]
fn get_os_info() -> OsInfo {
    OsInfo {
        os: OS.to_string(),
        arch: ARCH.to_string(),
        family: FAMILY.to_string(),
    }
}

/// Install global Rust panic hook for backend crash capture.
/// Logs panic message + source location into llog.md so crash reports include native evidence.
fn install_global_panic_hook() {
    // 🔍 SEARCH: "rust panic hook" - global backend panic capture for crash report evidence
    // Intent: Preserve native panic diagnostics in canonical logs before process aborts.
    panic::set_hook(Box::new(|panic_info| {
        let payload = if let Some(s) = panic_info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = panic_info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "Unknown panic payload".to_string()
        };

        let location = panic_info
            .location()
            .map(|loc| format!("{}:{}:{}", loc.file(), loc.line(), loc.column()))
            .unwrap_or_else(|| "unknown location".to_string());

        let note = format!("panic={} | location={}", payload, location);
        debug::debug_bundle::log_event(
            "Rust-Panic",
            "PANIC",
            &std::path::PathBuf::from("src-tauri"),
            &note,
        );

        eprintln!("[Rust-Panic] {}", note);
    }));
}

#[tauri::command]
fn cancel_gps_operation(
    registry: tauri::State<'_, OperationRegistry>,
    op_id: String,
) -> Result<(), String> {
    registry.cancel(&op_id);
    Ok(())
}

#[tauri::command]
fn list_active_operations(
    registry: tauri::State<'_, OperationRegistry>,
) -> Result<Vec<OperationSnapshot>, String> {
    Ok(registry.list_snapshot())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    install_global_panic_hook();

    // Initialize debug bundle: sets app start & truncates latest-log.md
    debug::debug_bundle::init();
    debug::debug_bundle::log_event(
        "Tauri-Main", 
        "RUN_START", 
        &std::path::PathBuf::from("."), 
        "Rust main() called"
    );
    
    // Log environment info for debugging
    let current_dir = std::env::current_dir()
        .map(|d| d.display().to_string())
        .unwrap_or_else(|_| "unknown".to_string());
    let manifest_dir = env!("CARGO_MANIFEST_DIR");
    
    debug::debug_bundle::log_event(
        "Tauri-Main", 
        "ENV_INFO", 
        &std::path::PathBuf::from(&current_dir), 
        &format!("cwd={} | manifest={}", current_dir, manifest_dir)
    );
    
    // Initialize simple console logging
    if cfg!(debug_assertions) {
        println!("🚀 FilesUp starting in debug mode");
        println!("📂 Working dir: {}", current_dir);
        println!("📦 Manifest dir: {}", manifest_dir);
        println!("📝 Debug log: {}/.ai/bundles/llog.md", manifest_dir.replace("src-tauri", ""));
    }

    debug::debug_bundle::log_event(
        "Tauri-Main", 
        "BUILDER_START", 
        &std::path::PathBuf::from("."), 
        "Creating tauri::Builder"
    );

    let builder = tauri::Builder::default()
        .manage(ClipboardState::new())
        .manage(AbortFlags::default())
        .manage(OperationRegistry::default())
        .manage(RegistryOpState::default())
        .manage(TransferState::default())
        .manage(CompareManager::new())
        .manage(commands::fs::DirListCache::new()) // 🔍 SEARCH: "p2-backend-lru" - Phase 1b sorted entry cache
        .setup(|app| {
            debug::debug_bundle::log_event(
                "Tauri-Main", 
                "SETUP_START", 
                &std::path::PathBuf::from("."), 
                "Entering .setup() handler"
            );
            // Simple logging setup without plugins
            // log::info!("FilesUP application starting");

            // ✅ EMERGENCY: Force-open DevTools (remove after fixing Node collision)
            if cfg!(debug_assertions) {
                if let Some(win) = app.get_webview_window("main") {
                    win.open_devtools();
                    // Optional: focus the window so DevTools is visible
                    let _ = win.set_focus();
                    println!("DevTools opened automatically in debug mode");
                }
            }

            let handle = app.handle();
            debug::debug_bundle::log_event(
                "Tauri-Main", 
                "SETTINGS_LOAD_PRE", 
                &std::path::PathBuf::from("."), 
                "About to call get_settings()"
            );
            match get_settings(handle.clone()) {
                Ok(current_settings) => {
                    debug::debug_bundle::log_event(
                        "Tauri-Main", 
                        "SETTINGS_LOAD_OK", 
                        &std::path::PathBuf::from("."), 
                        "get_settings() returned"
                    );
                    let system_settings = current_settings.system.clone();
                    start_metrics_loop(handle.clone(), system_settings);
                }
                Err(err) => {
                    log::warn!("[metrics] Failed to load settings during setup: {err}");
                    debug::debug_bundle::log_event(
                        "Tauri-Main", 
                        "SETTINGS_LOAD_FAIL", 
                        &std::path::PathBuf::from("."), 
                        &format!("Error: {}", err)
                    );
                }
            }

            // Crop transaction startup recovery (idempotent)
            tauri::async_runtime::spawn_blocking(|| {
                commands::crop::recover_crop_transactions_startup();
            });

            debug::debug_bundle::log_event(
                "Tauri-Main", 
                "SETUP_DONE", 
                &std::path::PathBuf::from("."), 
                "Exiting .setup() handler"
            );
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            get_home_dir,
            get_pinned_config_path,
            // Debug Bundle: Frontend event logging to llog.md
            debug::debug_bundle::log_frontend_event,
            debug::debug_bundle::clear_debug_log,
            // AI Agent Test Harness: run tests from .ai/test-list/
            run_next_test,
            // New Settings Management System
            get_settings,
            save_settings,
            reset_settings,
            get_settings_path_cmd,
            // Per-module settings/session (generic handler)
            load_module_settings,
            save_module_settings,
            reset_module_settings,
            load_module_session,
            save_module_session,
            reset_all_module_data,
            // Legacy Settings Commands (deprecated)
            read_settings,
            write_settings,
            legacy_reset_settings,
            get_settings_path,
            load_pinned_list,
            save_pinned_list,
            validate_pinned_path,
            append_to_ex_log,
            read_ex_log,
            clear_ex_log,
            get_log_directory_path,
            minimize_window,
            maximize_window,
            unmaximize_window,
            close_window,
            is_maximized,
            get_drives,
            get_directory_contents,
            // File Management Operations - Phase 2
            read_file_content,
            write_file_content,
            save_file_base64,
            ocr_image_base64,
            ocr_image_base64_detailed,
            pick_open_image_path,
            pick_open_pdf_path,
            pick_insert_file_path,
            pick_save_image_path,
            pick_save_pdf_path,
            pick_save_text_path,
            pick_sqlite_database_path,
            pick_folder_dialog,
            create_directory,
            delete_item,
            rename_item,
            copy_file,
            // Enhanced Folder Renaming (Best Practice)
            rename_folder,
            get_os_info,
            // Clipboard Operations - Legacy (Migrated to ops::fs_ops)
            ops::fs_ops::copy_paths,
            ops::fs_ops::move_paths,
            // Enhanced File Operations with Conflict Resolution and Undo
            ops::fs_ops::preflight_conflicts,
            ops::fs_ops::copy_paths_to,
            ops::fs_ops::move_paths_to,
            ops::fs_ops::undo_last_batch,
            // ❌ REMOVED: delete_paths_chunked - Use ops::fs_ops::delete_to_trash
            // MyPC Panel Operations
            list_roots,
            expand_known_folder,
            get_system_info,
            // Document Management Operations
            open_url,
            open_in_os,
            pdf_print_file,
            open_doc_window,
            set_window_visible,
            read_file_head,
            // File Preview Operations
            read_text_file,
            read_text_slice,
            read_file_bytes_base64,
            write_text_file,
            get_app_data_dir,
            // ✅ NEW: File Opening System
            open_with_default,
            open_with_program,
            get_file_info,
            get_file_metadata,
            read_directory,
            // Cross-platform Path Classification
            path_kind,
            path_kinds,
            // OS Integration
            reveal_in_folder,
            open_with_default_app,
            // Advanced File Listing & Streaming
            list_dir,
            list_dir_recursive, // 🌳 +Tree: Recursive directory listing
            list_dir_paginated, // 🔥 Progressive Loading: Paginated + pre-sorted
            invalidate_dir_cache, // 🔍 SEARCH: "p2-backend-lru" - cache invalidation
            list_dir_stream_start,
            list_dir_stream_cancel,
            list_dir_chunked,
            // 🔥 Phase 4: Async Folder Size with Adaptive Timeout
            commands::folder_size::get_folder_size_async,
            commands::folder_size::get_folder_size_simple,
            // Smart Path Resolution (Added 2025-10-23)
            expand_env_vars,
            resolve_shell_shortcut,
            // 🔥 Same-Volume Fast Move (Cut-Paste Optimization 2025-12-02)
            fs_move_same_volume,
            // 🔥 Adaptive Sort: Index-only backend sorting
            get_sorted_indices,
            // ✅ NEW: Thumbnail Generation
            fs_get_thumbnail,
            // 🔥 Phase 4: OS Native Icon Extraction
            get_os_icon,
            // 🔥 PRODUCTION UPGRADE: File System Watcher
            commands::fs_watcher::watch_directory,
            commands::fs_watcher::unwatch_directory,
            commands::fs_watcher::get_watched_directories,
            // 🔥 File/Folder Properties
            get_file_properties,
            read_file_bytes,
            get_drive_quota,
            // 🔥 Dynamic Column Grouping
            get_group_buckets,
            path_exists,
            ops::folder_stats::start_folder_stats_scan,
            ops::folder_stats::cancel_folder_scan,
            ops::folder_stats::check_folder_empty,
            ops::fs_ops::probe_single_conflict,
            // ⚡ BULLETPROOF: Cooperative cancellation
            cancel_operation,
            // 🎯 GPS Backend: Operation management
            cancel_gps_operation,
            list_active_operations,
            folder_scan::start_folder_scan,
            // 🎯 Context Menu: Multi-OS operations (GPT5)
            reveal_in_os,
            // ❌ REMOVED: trash_paths - Use ops::fs_ops::delete_to_trash
            restore_from_trash,
            zip_start,
            zip_cancel,
            // 📋 Clipboard & File Operations (GPT5)
            ops::clipboard::clip_set,
            ops::clipboard::clip_get,
            ops::clipboard::clip_clear,
            ops::fs_ops::paste_from_clipboard,
            ops::fs_ops::cancel_file_operation,
            ops::fs_ops::delete_to_trash,
            ops::fs_ops::delete_permanent,
            // ✅ NEW: Staged Transfer System (Plan→Stage→Commit→Cleanup)
            transfer::transfer_clip_set,
            transfer::transfer_paste_analyze,
            transfer::transfer_clip_paste,
            transfer::transfer_cancel,
            transfer::transfer_delete_smart,
            // 💾 Disk space check for paste operations
            get_disk_free_space,
            // 🛡️ Registry Monitoring (SysWatch) - Snapshot-first model
            registry::registry_create_snapshot,
            registry::registry_list_snapshots,
            registry::registry_compare_snapshots,
            registry::registry_update_snapshot,
            registry::registry_delete_snapshot,
            registry::registry_apply_cleanup,
            registry::registry_undo_cleanup,
            registry::registry_cancel_op,
            // Legacy commands (for backward compatibility)
            registry::registry_snapshot,
            registry::registry_diff,
            // 🔍 Folder/File Comparison Engine
            compare::commands::compare_start,
            compare::commands::compare_cancel,
            // ✂️ Crop tool
            commands::crop::crop_image,
            commands::crop::crop_image_start,
            commands::crop::crop_undo,
            // 🔄 Rotate tool
            commands::rotate::rotate_image,
            commands::rotate::rotate_undo,
            commands::rotate::transform_image,
            // ↔️ Resize tool
            commands::resize::resize_image,
            // 📄 Save image as PDF
            commands::resize::save_image_as_pdf,
            // 📄 PDF workspace commands
            commands::pdf::pdf_get_info,
            commands::pdf::pdf_add_blank_page,
            commands::pdf::pdf_delete_pages,
            commands::pdf::pdf_extract_pages,
            commands::pdf::pdf_reorder_pages,
            commands::pdf::pdf_rotate_pages,
            commands::pdf::pdf_split,
            commands::pdf::pdf_merge,
            commands::pdf::pdf_insert_pages,
            commands::pdf::pdf_insert_file_after_page,
            commands::pdf::pdf_compress,
            commands::pdf::pdf_save_copy,
            commands::pdf::pdf_save_protected_copy,
            commands::pdf::pdf_save_searchable_ocr_copy,
            commands::pdf::pdf_save_native_redacted_copy,
            commands::pdf::pdf_save_redacted_copy,
            commands::pdf::pdf_export_highlights,
            commands::pdf::pdf_fill_form_fields,
            commands::pdf::pdf_export_signature_stamp,
            commands::pdf::pdf_save_docx,
            commands::pdf::pdf_save_odt,
            // 🗄️ DB1Hub commands — database management hub
            db1hub::db_connect,
            db1hub::db_disconnect,
            db1hub::db_query,
            db1hub::db_ping,
            db1hub::db_schema,
            db1hub::db_explain,
            db1hub::ai_chat,
            db1hub::db1_migration_apply,
            db1hub::db1_cluster_sync,
            db1hub::db1_cluster_nodes,
            db1hub::db1_infra_logs_stream,
            // 🧪 DB1Hub SP staged test workflow — Parse(NOEXEC) + PreTest flow
            db1hub_sp_test::sp_parse_noexec,
            db1hub_sp_test::sp_pretest_flow,
            db1hub_sp_test::sp_create_procedure,
            // 🗄️ MSSQL database switcher — active DB, list, use
            db1hub::mssql_navigator_schema,
            db1hub::mssql_active_database,
            db1hub::mssql_list_databases,
            db1hub::mssql_use_database,
            // 🔑 DB1Hub keyring — credential storage (passwords never pass through IPC params)
            db1hub_keyring::keyring_set,
            db1hub_keyring::keyring_get,
            db1hub_keyring::keyring_delete,
            // 🔍 MSSQL local discovery — registry + LocalDB detection (Windows only)
            mssql_discovery::mssql_discover_local_targets,
            // 🔍 MSSQL diagnostics — service status, TCP probe, registry port
            mssql_diagnose::mssql_diagnose_connection,
            // 🔍 SEARCH: "discover_local_databases" — TCP port probe for all server-type providers
            db_discovery::discover_local_databases
        ]);
    
    debug::debug_bundle::log_event(
        "Tauri-Main", 
        "HANDLERS_REGISTERED", 
        &std::path::PathBuf::from("."), 
        "All invoke_handler commands registered"
    );

    let app = builder.build(tauri::generate_context!())
        .expect("error while building tauri application");
    
    debug::debug_bundle::log_event(
        "Tauri-Main", 
        "BUILD_COMPLETE", 
        &std::path::PathBuf::from("."), 
        "tauri::Builder built, starting .run()"
    );
    
    app.run(|_app_handle, event| {
            // Log READY event when app is fully initialized
            if let tauri::RunEvent::Ready = event {
                // Initialize sqlx drivers once (required before any AnyPool::connect)
                sqlx::any::install_default_drivers();
                debug::debug_bundle::log_event(
                    "AppStartup",
                    "READY",
                    &std::path::PathBuf::from(""),
                    "App window ready"
                );
            }
            // Disconnect all DB pools on exit
            if let tauri::RunEvent::Exit = event {
                tauri::async_runtime::block_on(db1hub_pool::disconnect_all());
                tauri::async_runtime::block_on(mssql_backend::disconnect_all());
            }
        });
}

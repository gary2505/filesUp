// src-tauri/src/registry/api.rs
// Tauri commands for registry monitoring - Snapshot-first model

use std::collections::HashMap;
use std::sync::Mutex;
use chrono::Utc;
use tauri::{AppHandle, State, Emitter};
use tokio_util::sync::CancellationToken;

use crate::registry::model::*;
use crate::registry::scanner::{scan_registry, diff_snapshots, SnapshotData};
use crate::registry::storage::{
    save_snapshot, load_snapshot, list_snapshots, get_latest_snapshot,
    get_next_snapshot_number, update_snapshot_meta, update_snapshot_diff_summary,
    delete_snapshot, generate_snapshot_id, generate_changeset_id, get_baseline_snapshot,
};

// ============================================================================
// Registry roots for different scan types
// ============================================================================

/// Quick snapshot roots - fast, targeted scan (~2s)
const QUICK_ROOTS: &[&str] = &[
    // Uninstall info
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
    "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
    // Startup programs
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce",
    "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
    "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce",
    // Services (shallow)
    "HKLM\\System\\CurrentControlSet\\Services",
];

/// Full snapshot roots - comprehensive scan (may take longer)
const FULL_ROOTS: &[&str] = &[
    // Everything from Quick
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
    "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce",
    "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
    "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce",
    "HKLM\\System\\CurrentControlSet\\Services",
    // COM/CLSID (can be large)
    "HKCR\\CLSID",
    "HKCU\\Software\\Classes\\CLSID",
    // Shell extensions
    "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Shell Extensions",
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Shell Extensions",
];

// ============================================================================
// State management
// ============================================================================

/// State for tracking active operations
#[derive(Default)]
pub struct RegistryOpState {
    pub cancels: Mutex<HashMap<String, CancellationToken>>,
    pub snapshots: Mutex<HashMap<String, SnapshotData>>, // in-memory cache
}

impl RegistryOpState {
    pub fn new_token(&self, op_id: &str) -> CancellationToken {
        let token = CancellationToken::new();
        self.cancels.lock().unwrap().insert(op_id.to_string(), token.clone());
        token
    }
    
    pub fn cancel(&self, op_id: &str) -> bool {
        if let Some(t) = self.cancels.lock().unwrap().get(op_id) {
            t.cancel();
            true
        } else {
            false
        }
    }
    
    pub fn clear(&self, op_id: &str) {
        self.cancels.lock().unwrap().remove(op_id);
    }
    
    pub fn cache_snapshot(&self, id: &str, data: SnapshotData) {
        self.snapshots.lock().unwrap().insert(id.to_string(), data);
    }
    
    pub fn get_cached_snapshot(&self, id: &str) -> Option<SnapshotData> {
        self.snapshots.lock().unwrap().get(id).cloned()
    }
}

fn emit_progress(app: &AppHandle, payload: &RegistryProgressEvent) {
    let _ = app.emit("fu:registry:progress", payload);
}

// ============================================================================
// Main API commands
// ============================================================================

/// Create a new snapshot (the main entry point)
#[tauri::command]
pub async fn registry_create_snapshot(
    app: AppHandle,
    state: State<'_, RegistryOpState>,
    request: CreateSnapshotRequest,
) -> Result<CreateSnapshotResponse, String> {
    let op_id = request.op_id.clone().unwrap_or_else(|| format!("op_{}", Utc::now().timestamp_millis()));
    let _token = state.new_token(&op_id);
    let snapshot_type = request.snapshot_type.clone().unwrap_or_default();
    let auto_diff = request.auto_diff.unwrap_or(true);

    // Determine roots based on snapshot type
    let roots: Vec<String> = match snapshot_type {
        SnapshotType::Quick => QUICK_ROOTS.iter().map(|s| s.to_string()).collect(),
        SnapshotType::Full => FULL_ROOTS.iter().map(|s| s.to_string()).collect(),
    };

    // Get budget based on type
    let budget_ms = match snapshot_type {
        SnapshotType::Quick => Some(3000),  // 3 seconds
        SnapshotType::Full => Some(15000),  // 15 seconds
    };

    // Emit starting progress
    emit_progress(&app, &RegistryProgressEvent {
        op_id: op_id.clone(),
        phase: ProgressPhase::Starting,
        message: format!("Starting {} snapshot...", match snapshot_type {
            SnapshotType::Quick => "quick",
            SnapshotType::Full => "full",
        }),
        current: 0,
        total: None,
        done: false,
        ok: true,
    });

    // Get previous snapshot for auto-diff
    let prev_snapshot = if auto_diff {
        get_latest_snapshot()?
    } else {
        None
    };

    // Emit scanning progress
    emit_progress(&app, &RegistryProgressEvent {
        op_id: op_id.clone(),
        phase: ProgressPhase::Scanning,
        message: format!("Scanning {} registry paths...", roots.len()),
        current: 0,
        total: Some(roots.len() as u64),
        done: false,
        ok: true,
    });

    // Perform the scan
    let (data, stats) = scan_registry(
        &roots,
        &RegistryHiveMode::HkcuHklm,
        budget_ms,
        Some(5), // Max depth for performance
    )?;

    // Generate snapshot metadata
    let snapshot_id = generate_snapshot_id();
    let snapshot_number = get_next_snapshot_number()?;
    let label = request.label.unwrap_or_else(|| format!("Snapshot {}", snapshot_number));
    
    let meta = SnapshotMeta {
        snapshot_id: snapshot_id.clone(),
        created_at_iso: Utc::now().to_rfc3339(),
        snapshot_type: snapshot_type.clone(),
        hive_mode: RegistryHiveMode::HkcuHklm,
        label,
        note: request.note,
        is_baseline: false,
        prev_diff_summary: None,
        stats,
    };

    // Emit persisting progress
    emit_progress(&app, &RegistryProgressEvent {
        op_id: op_id.clone(),
        phase: ProgressPhase::Persisting,
        message: "Saving snapshot...".to_string(),
        current: 0,
        total: None,
        done: false,
        ok: true,
    });

    // Save to disk
    save_snapshot(&snapshot_id, &data, &meta)?;
    
    // Cache in memory for quick diff
    state.cache_snapshot(&snapshot_id, data.clone());

    // Auto-diff vs previous if requested
    let prev_diff = if let Some(prev) = prev_snapshot {
        emit_progress(&app, &RegistryProgressEvent {
            op_id: op_id.clone(),
            phase: ProgressPhase::Diffing,
            message: "Computing changes from previous snapshot...".to_string(),
            current: 0,
            total: None,
            done: false,
            ok: true,
        });

        // Load previous snapshot
        let prev_data = state.get_cached_snapshot(&prev.snapshot_id)
            .map(Ok)
            .unwrap_or_else(|| load_snapshot(&prev.snapshot_id).map(|(d, _)| d))?;

        // Compute diff
        let changes = diff_snapshots(&prev_data, &data);
        let summary = DiffSummary {
            added: changes.iter().filter(|c| matches!(c.kind, ChangeKind::AddedKey | ChangeKind::AddedValue)).count() as u64,
            removed: changes.iter().filter(|c| matches!(c.kind, ChangeKind::RemovedKey | ChangeKind::RemovedValue)).count() as u64,
            modified: changes.iter().filter(|c| matches!(c.kind, ChangeKind::ModifiedKey | ChangeKind::ModifiedValue)).count() as u64,
        };

        // Update the snapshot with diff summary
        update_snapshot_diff_summary(&snapshot_id, summary.clone())?;

        Some(summary)
    } else {
        None
    };

    // Emit done
    emit_progress(&app, &RegistryProgressEvent {
        op_id: op_id.clone(),
        phase: ProgressPhase::Done,
        message: format!("Snapshot #{} complete: {} keys, {} values", 
            snapshot_number, meta.stats.keys_seen, meta.stats.values_seen),
        current: 100,
        total: Some(100),
        done: true,
        ok: true,
    });

    state.clear(&op_id);
    
    // Return updated meta with diff summary
    let mut final_meta = meta;
    final_meta.prev_diff_summary = prev_diff.clone();
    
    Ok(CreateSnapshotResponse {
        snapshot: final_meta,
        prev_diff,
    })
}

/// List all snapshots
#[tauri::command]
pub async fn registry_list_snapshots() -> Result<SnapshotListResponse, String> {
    let snapshots = list_snapshots()?;
    let baseline = get_baseline_snapshot()?;
    
    Ok(SnapshotListResponse {
        snapshots,
        baseline_id: baseline.map(|b| b.snapshot_id),
    })
}

/// Compare two snapshots
#[tauri::command]
pub async fn registry_compare_snapshots(
    app: AppHandle,
    state: State<'_, RegistryOpState>,
    request: CompareSnapshotsRequest,
) -> Result<ChangeSet, String> {
    let op_id = request.op_id.clone().unwrap_or_else(|| format!("op_{}", Utc::now().timestamp_millis()));
    
    emit_progress(&app, &RegistryProgressEvent {
        op_id: op_id.clone(),
        phase: ProgressPhase::Diffing,
        message: "Loading snapshots...".to_string(),
        current: 0,
        total: None,
        done: false,
        ok: true,
    });

    // Try to get from cache first, then disk
    let old_data = state.get_cached_snapshot(&request.old_snapshot_id)
        .map(Ok)
        .unwrap_or_else(|| load_snapshot(&request.old_snapshot_id).map(|(d, _)| d))?;
    
    let new_data = state.get_cached_snapshot(&request.new_snapshot_id)
        .map(Ok)
        .unwrap_or_else(|| load_snapshot(&request.new_snapshot_id).map(|(d, _)| d))?;

    emit_progress(&app, &RegistryProgressEvent {
        op_id: op_id.clone(),
        phase: ProgressPhase::Diffing,
        message: "Computing differences...".to_string(),
        current: 50,
        total: Some(100),
        done: false,
        ok: true,
    });

    // Compute diff
    let changes = diff_snapshots(&old_data, &new_data);
    
    let summary = DiffSummary {
        added: changes.iter().filter(|c| matches!(c.kind, ChangeKind::AddedKey | ChangeKind::AddedValue)).count() as u64,
        removed: changes.iter().filter(|c| matches!(c.kind, ChangeKind::RemovedKey | ChangeKind::RemovedValue)).count() as u64,
        modified: changes.iter().filter(|c| matches!(c.kind, ChangeKind::ModifiedKey | ChangeKind::ModifiedValue)).count() as u64,
    };

    let change_set = ChangeSet {
        change_set_id: generate_changeset_id(),
        created_at_iso: Utc::now().to_rfc3339(),
        old_snapshot_id: request.old_snapshot_id,
        new_snapshot_id: request.new_snapshot_id,
        summary,
        changes,
    };

    emit_progress(&app, &RegistryProgressEvent {
        op_id: op_id.clone(),
        phase: ProgressPhase::Done,
        message: format!("Comparison complete: +{} ~{} -{}", 
            change_set.summary.added, change_set.summary.modified, change_set.summary.removed),
        current: 100,
        total: Some(100),
        done: true,
        ok: true,
    });

    Ok(change_set)
}

/// Update snapshot metadata (label, note, baseline)
#[tauri::command]
pub async fn registry_update_snapshot(
    request: UpdateSnapshotRequest,
) -> Result<SnapshotMeta, String> {
    update_snapshot_meta(
        &request.snapshot_id,
        request.label,
        request.note.map(Some),
        request.is_baseline,
    )
}

/// Delete a snapshot
#[tauri::command]
pub async fn registry_delete_snapshot(
    snapshot_id: String,
) -> Result<(), String> {
    delete_snapshot(&snapshot_id)
}

/// Apply cleanup operations (delete registry keys/values)
#[tauri::command]
pub async fn registry_apply_cleanup(
    app: AppHandle,
    state: State<'_, RegistryOpState>,
    request: ApplyCleanupRequest,
) -> Result<CleanupResult, String> {
    let op_id = request.op_id.clone().unwrap_or_else(|| format!("op_{}", Utc::now().timestamp_millis()));
    let _token = state.new_token(&op_id);

    emit_progress(&app, &RegistryProgressEvent {
        op_id: op_id.clone(),
        phase: ProgressPhase::BackingUp,
        message: "Creating backup before cleanup...".to_string(),
        current: 0,
        total: Some(request.operations.len() as u64),
        done: false,
        ok: true,
    });

    // TODO: Implement actual registry deletion with backup
    // For now, return a placeholder result
    let result = CleanupResult {
        deleted: 0,
        skipped: request.operations.len() as u64,
        failed: 0,
        undo_token: format!("undo_{}", Utc::now().timestamp_millis()),
    };

    emit_progress(&app, &RegistryProgressEvent {
        op_id: op_id.clone(),
        phase: ProgressPhase::Done,
        message: "Cleanup complete (dry run - no changes made)".to_string(),
        current: request.operations.len() as u64,
        total: Some(request.operations.len() as u64),
        done: true,
        ok: true,
    });

    state.clear(&op_id);
    Ok(result)
}

/// Undo a previous cleanup operation
#[tauri::command]
pub async fn registry_undo_cleanup(
    app: AppHandle,
    undo_token: String,
) -> Result<UndoResult, String> {
    emit_progress(&app, &RegistryProgressEvent {
        op_id: undo_token.clone(),
        phase: ProgressPhase::Done,
        message: "Undo not yet implemented".to_string(),
        current: 0,
        total: Some(0),
        done: true,
        ok: false,
    });

    // TODO: Implement undo from backup
    Ok(UndoResult {
        restored: 0,
        skipped: 0,
        failed: 0,
    })
}

/// Cancel an active operation
#[tauri::command]
pub fn registry_cancel_op(
    state: State<'_, RegistryOpState>,
    op_id: String,
) -> bool {
    state.cancel(&op_id)
}

// ============================================================================
// Legacy commands (for backward compatibility during migration)
// ============================================================================

/// Take a registry snapshot (legacy - use registry_create_snapshot instead)
#[allow(deprecated)]
#[tauri::command]
pub async fn registry_snapshot(
    app: AppHandle,
    state: State<'_, RegistryOpState>,
    request: RegistrySnapshotRequest,
) -> Result<SnapshotMeta, String> {
    // Convert to new format
    let new_request = CreateSnapshotRequest {
        snapshot_type: Some(SnapshotType::Quick),
        label: None,
        note: None,
        auto_diff: Some(false),
        op_id: request.op_id,
    };
    
    let response = registry_create_snapshot(app, state, new_request).await?;
    Ok(response.snapshot)
}

/// Compare two snapshots (legacy - use registry_compare_snapshots instead)
#[allow(deprecated)]
#[tauri::command]
pub async fn registry_diff(
    app: AppHandle,
    state: State<'_, RegistryOpState>,
    request: RegistryDiffRequest,
) -> Result<ChangeSet, String> {
    let new_request = CompareSnapshotsRequest {
        old_snapshot_id: request.old_snapshot_id,
        new_snapshot_id: request.new_snapshot_id,
        op_id: request.op_id,
    };
    
    registry_compare_snapshots(app, state, new_request).await
}

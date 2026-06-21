// src-tauri/src/registry/storage.rs
// JSON-based snapshot storage - Snapshot-first model

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use crate::registry::model::*;
use crate::registry::scanner::SnapshotData;

/// Stored snapshot format (JSON)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredSnapshot {
    pub meta: SnapshotMeta,
    pub keys: Vec<String>,
    pub values: HashMap<String, u64>,
}

/// Get the storage directory for registry snapshots
pub fn get_storage_dir() -> Result<PathBuf, String> {
    let app_data = dirs::data_dir()
        .ok_or("Failed to get app data directory")?;
    let storage_dir = app_data.join("filesup").join("registry_snapshots");
    
    // Create directory if it doesn't exist
    if !storage_dir.exists() {
        fs::create_dir_all(&storage_dir)
            .map_err(|e| format!("Failed to create storage directory: {}", e))?;
    }
    
    Ok(storage_dir)
}

/// Get the next snapshot number (for auto-labeling)
pub fn get_next_snapshot_number() -> Result<u32, String> {
    let snapshots = list_snapshots()?;
    Ok(snapshots.len() as u32 + 1)
}

/// Save a snapshot to disk
pub fn save_snapshot(
    snapshot_id: &str,
    data: &SnapshotData,
    meta: &SnapshotMeta,
) -> Result<(), String> {
    let storage_dir = get_storage_dir()?;
    let file_path = storage_dir.join(format!("{}.json", snapshot_id));
    
    let stored = StoredSnapshot {
        meta: meta.clone(),
        keys: data.keys.iter().cloned().collect(),
        values: data.values.clone(),
    };
    
    let json = serde_json::to_string_pretty(&stored)
        .map_err(|e| format!("Failed to serialize snapshot: {}", e))?;
    
    fs::write(&file_path, json)
        .map_err(|e| format!("Failed to write snapshot file: {}", e))?;
    
    Ok(())
}

/// Load a snapshot from disk
pub fn load_snapshot(snapshot_id: &str) -> Result<(SnapshotData, SnapshotMeta), String> {
    let storage_dir = get_storage_dir()?;
    let file_path = storage_dir.join(format!("{}.json", snapshot_id));
    
    let json = fs::read_to_string(&file_path)
        .map_err(|e| format!("Failed to read snapshot file: {}", e))?;
    
    let stored: StoredSnapshot = serde_json::from_str(&json)
        .map_err(|e| format!("Failed to parse snapshot file: {}", e))?;
    
    let data = SnapshotData {
        keys: stored.keys.into_iter().collect(),
        values: stored.values,
    };
    
    Ok((data, stored.meta))
}

/// List all stored snapshots (metadata only), sorted by date ascending (oldest first)
pub fn list_snapshots() -> Result<Vec<SnapshotMeta>, String> {
    let storage_dir = get_storage_dir()?;
    let mut snapshots = Vec::new();
    
    if let Ok(entries) = fs::read_dir(&storage_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().map(|e| e == "json").unwrap_or(false) {
                // Skip non-snapshot files (like changeset files)
                if path.file_stem().map(|s| s.to_string_lossy().starts_with("snap_")).unwrap_or(false) {
                    if let Ok(json) = fs::read_to_string(&path) {
                        if let Ok(stored) = serde_json::from_str::<StoredSnapshot>(&json) {
                            snapshots.push(stored.meta);
                        }
                    }
                }
            }
        }
    }
    
    // Sort by created_at ascending (oldest first, so Snapshot 1 is at top)
    snapshots.sort_by(|a, b| a.created_at_iso.cmp(&b.created_at_iso));
    
    Ok(snapshots)
}

/// Get the most recent snapshot (for auto-diff)
pub fn get_latest_snapshot() -> Result<Option<SnapshotMeta>, String> {
    let snapshots = list_snapshots()?;
    Ok(snapshots.last().cloned())
}

/// Get the baseline snapshot (if any)
pub fn get_baseline_snapshot() -> Result<Option<SnapshotMeta>, String> {
    let snapshots = list_snapshots()?;
    Ok(snapshots.into_iter().find(|s| s.is_baseline))
}

/// Update snapshot metadata (label, note, baseline)
pub fn update_snapshot_meta(
    snapshot_id: &str,
    label: Option<String>,
    note: Option<Option<String>>,  // None = don't change, Some(None) = clear, Some(Some(x)) = set
    is_baseline: Option<bool>,
) -> Result<SnapshotMeta, String> {
    let storage_dir = get_storage_dir()?;
    let file_path = storage_dir.join(format!("{}.json", snapshot_id));
    
    let json = fs::read_to_string(&file_path)
        .map_err(|e| format!("Failed to read snapshot file: {}", e))?;
    
    let mut stored: StoredSnapshot = serde_json::from_str(&json)
        .map_err(|e| format!("Failed to parse snapshot file: {}", e))?;
    
    // Update fields
    if let Some(new_label) = label {
        stored.meta.label = new_label;
    }
    if let Some(new_note) = note {
        stored.meta.note = new_note;
    }
    if let Some(baseline) = is_baseline {
        // If setting as baseline, clear other baselines first
        if baseline {
            clear_all_baselines()?;
        }
        stored.meta.is_baseline = baseline;
    }
    
    // Save back
    let json = serde_json::to_string_pretty(&stored)
        .map_err(|e| format!("Failed to serialize snapshot: {}", e))?;
    
    fs::write(&file_path, json)
        .map_err(|e| format!("Failed to write snapshot file: {}", e))?;
    
    Ok(stored.meta)
}

/// Clear baseline flag from all snapshots
fn clear_all_baselines() -> Result<(), String> {
    let storage_dir = get_storage_dir()?;
    
    if let Ok(entries) = fs::read_dir(&storage_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().map(|e| e == "json").unwrap_or(false) {
                if path.file_stem().map(|s| s.to_string_lossy().starts_with("snap_")).unwrap_or(false) {
                    if let Ok(json) = fs::read_to_string(&path) {
                        if let Ok(mut stored) = serde_json::from_str::<StoredSnapshot>(&json) {
                            if stored.meta.is_baseline {
                                stored.meta.is_baseline = false;
                                if let Ok(new_json) = serde_json::to_string_pretty(&stored) {
                                    let _ = fs::write(&path, new_json);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    
    Ok(())
}

/// Update the prev_diff_summary for a snapshot
pub fn update_snapshot_diff_summary(
    snapshot_id: &str,
    summary: DiffSummary,
) -> Result<(), String> {
    let storage_dir = get_storage_dir()?;
    let file_path = storage_dir.join(format!("{}.json", snapshot_id));
    
    let json = fs::read_to_string(&file_path)
        .map_err(|e| format!("Failed to read snapshot file: {}", e))?;
    
    let mut stored: StoredSnapshot = serde_json::from_str(&json)
        .map_err(|e| format!("Failed to parse snapshot file: {}", e))?;
    
    stored.meta.prev_diff_summary = Some(summary);
    
    let json = serde_json::to_string_pretty(&stored)
        .map_err(|e| format!("Failed to serialize snapshot: {}", e))?;
    
    fs::write(&file_path, json)
        .map_err(|e| format!("Failed to write snapshot file: {}", e))?;
    
    Ok(())
}

/// Delete a snapshot
pub fn delete_snapshot(snapshot_id: &str) -> Result<(), String> {
    let storage_dir = get_storage_dir()?;
    let file_path = storage_dir.join(format!("{}.json", snapshot_id));
    
    if file_path.exists() {
        fs::remove_file(&file_path)
            .map_err(|e| format!("Failed to delete snapshot: {}", e))?;
    }
    
    Ok(())
}

/// Generate a unique snapshot ID
pub fn generate_snapshot_id() -> String {
    let now = Utc::now();
    format!("snap_{}", now.format("%Y%m%d_%H%M%S_%3f"))
}

/// Generate a unique changeset ID
pub fn generate_changeset_id() -> String {
    let now = Utc::now();
    format!("diff_{}", now.format("%Y%m%d_%H%M%S_%3f"))
}

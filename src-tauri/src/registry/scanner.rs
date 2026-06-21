// src-tauri/src/registry/scanner.rs
// Windows Registry scanning implementation

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};
use crate::registry::model::*;

#[cfg(target_os = "windows")]
use winreg::enums::*;
#[cfg(target_os = "windows")]
use winreg::RegKey;

/// Snapshot data - stores all key paths and value hashes
#[derive(Debug, Clone, Default)]
pub struct SnapshotData {
    pub keys: HashSet<String>,
    pub values: HashMap<String, u64>, // path -> hash of value data
}

/// Scan Windows registry under given roots
#[cfg(target_os = "windows")]
pub fn scan_registry(
    roots: &[String],
    hive_mode: &RegistryHiveMode,
    budget_ms: Option<u32>,
    max_depth: Option<u32>,
) -> Result<(SnapshotData, SnapshotStats), String> {
    let start = Instant::now();
    let budget = budget_ms.map(|ms| Duration::from_millis(ms as u64));
    let max_depth = max_depth.unwrap_or(10);
    
    let mut data = SnapshotData::default();
    let mut stats = SnapshotStats {
        keys_seen: 0,
        values_seen: 0,
        access_denied: 0,
        duration_ms: 0,
        truncated_by_budget: false,
    };

    for root in roots {
        // Parse the root path: "HKCU\Software\..." or "HKLM\Software\..."
        let (hive, subkey) = parse_root_path(root)?;
        
        // Check hive mode
        let should_scan = match hive_mode {
            RegistryHiveMode::HkcuOnly => hive == "HKCU",
            RegistryHiveMode::HkcuHklm => hive == "HKCU" || hive == "HKLM",
        };
        
        if !should_scan {
            continue;
        }

        // Open the hive
        let hkey = match hive {
            "HKCU" => RegKey::predef(HKEY_CURRENT_USER),
            "HKLM" => RegKey::predef(HKEY_LOCAL_MACHINE),
            _ => return Err(format!("Unknown hive: {}", hive)),
        };

        // Recursively scan
        if let Ok(key) = hkey.open_subkey(&subkey) {
            scan_key_recursive(
                &key,
                root,
                0,
                max_depth,
                &mut data,
                &mut stats,
                &start,
                budget,
            );
        } else {
            stats.access_denied += 1;
        }

        // Check budget
        if let Some(b) = budget {
            if start.elapsed() >= b {
                stats.truncated_by_budget = true;
                break;
            }
        }
    }

    stats.duration_ms = start.elapsed().as_millis() as u64;
    Ok((data, stats))
}

#[cfg(target_os = "windows")]
fn scan_key_recursive(
    key: &RegKey,
    path: &str,
    depth: u32,
    max_depth: u32,
    data: &mut SnapshotData,
    stats: &mut SnapshotStats,
    start: &Instant,
    budget: Option<Duration>,
) {
    // Check budget
    if let Some(b) = budget {
        if start.elapsed() >= b {
            stats.truncated_by_budget = true;
            return;
        }
    }

    // Record this key
    data.keys.insert(path.to_string());
    stats.keys_seen += 1;

    // Enumerate values
    for value_result in key.enum_values() {
        match value_result {
            Ok((name, value)) => {
                let value_path = format!("{}\\{}", path, name);
                // Simple hash of value type + length (not full content for speed)
                let hash = (value.vtype as u64) << 32 | (value.bytes.len() as u64);
                data.values.insert(value_path, hash);
                stats.values_seen += 1;
            }
            Err(_) => {
                stats.access_denied += 1;
            }
        }
    }

    // Recurse into subkeys (if within depth limit)
    if depth < max_depth {
        for subkey_result in key.enum_keys() {
            match subkey_result {
                Ok(subkey_name) => {
                    let subkey_path = format!("{}\\{}", path, subkey_name);
                    match key.open_subkey(&subkey_name) {
                        Ok(subkey) => {
                            scan_key_recursive(
                                &subkey,
                                &subkey_path,
                                depth + 1,
                                max_depth,
                                data,
                                stats,
                                start,
                                budget,
                            );
                        }
                        Err(_) => {
                            stats.access_denied += 1;
                        }
                    }
                }
                Err(_) => {
                    stats.access_denied += 1;
                }
            }
        }
    }
}

/// Parse "HKCU\Software\..." into ("HKCU", "Software\...")
fn parse_root_path(root: &str) -> Result<(&str, &str), String> {
    let parts: Vec<&str> = root.splitn(2, '\\').collect();
    if parts.len() != 2 {
        return Err(format!("Invalid root path: {}", root));
    }
    Ok((parts[0], parts[1]))
}

/// Compute diff between two snapshots
pub fn diff_snapshots(old: &SnapshotData, new: &SnapshotData) -> Vec<ChangeEntry> {
    let mut changes = Vec::new();

    // Keys added
    for key in new.keys.difference(&old.keys) {
        let bucket = classify_bucket(key);
        let safety = classify_safety(key, &bucket);
        changes.push(ChangeEntry {
            kind: ChangeKind::AddedKey,
            path: key.clone(),
            value_name: None,
            old_value: None,
            new_value: None,
            bucket,
            safety,
            confidence: 90,
            risk_flags: vec![],
            reasons: vec!["Key exists in new snapshot but not old".to_string()],
        });
    }

    // Keys removed
    for key in old.keys.difference(&new.keys) {
        let bucket = classify_bucket(key);
        let safety = classify_safety(key, &bucket);
        changes.push(ChangeEntry {
            kind: ChangeKind::RemovedKey,
            path: key.clone(),
            value_name: None,
            old_value: None,
            new_value: None,
            bucket,
            safety,
            confidence: 90,
            risk_flags: vec![],
            reasons: vec!["Key exists in old snapshot but not new".to_string()],
        });
    }

    // Values added/removed/modified
    let old_value_keys: HashSet<_> = old.values.keys().collect();
    let new_value_keys: HashSet<_> = new.values.keys().collect();

    for value_path in new_value_keys.difference(&old_value_keys) {
        let (key_path, value_name) = split_value_path(value_path);
        let bucket = classify_bucket(key_path);
        let safety = classify_safety(key_path, &bucket);
        changes.push(ChangeEntry {
            kind: ChangeKind::AddedValue,
            path: key_path.to_string(),
            value_name: Some(value_name.to_string()),
            old_value: None,
            new_value: None, // We don't store actual values, just hashes
            bucket,
            safety,
            confidence: 85,
            risk_flags: vec![],
            reasons: vec!["Value added".to_string()],
        });
    }

    for value_path in old_value_keys.difference(&new_value_keys) {
        let (key_path, value_name) = split_value_path(value_path);
        let bucket = classify_bucket(key_path);
        let safety = classify_safety(key_path, &bucket);
        changes.push(ChangeEntry {
            kind: ChangeKind::RemovedValue,
            path: key_path.to_string(),
            value_name: Some(value_name.to_string()),
            old_value: None,
            new_value: None,
            bucket,
            safety,
            confidence: 85,
            risk_flags: vec![],
            reasons: vec!["Value removed".to_string()],
        });
    }

    // Check for modified values (same path, different hash)
    for value_path in old_value_keys.intersection(&new_value_keys) {
        let old_hash = old.values.get(*value_path);
        let new_hash = new.values.get(*value_path);
        if old_hash != new_hash {
            let (key_path, value_name) = split_value_path(value_path);
            let bucket = classify_bucket(key_path);
            let safety = classify_safety(key_path, &bucket);
            changes.push(ChangeEntry {
                kind: ChangeKind::ModifiedValue,
                path: key_path.to_string(),
                value_name: Some(value_name.to_string()),
                old_value: None,
                new_value: None,
                bucket,
                safety,
                confidence: 80,
                risk_flags: vec![],
                reasons: vec!["Value content changed".to_string()],
            });
        }
    }

    changes
}

fn split_value_path(path: &str) -> (&str, &str) {
    match path.rfind('\\') {
        Some(pos) => (&path[..pos], &path[pos + 1..]),
        None => (path, ""),
    }
}

/// Classify a path into a bucket for UI grouping
fn classify_bucket(path: &str) -> String {
    let lower = path.to_lowercase();
    
    if lower.contains("\\run") || lower.contains("\\runonce") {
        "startup".to_string()
    } else if lower.contains("\\services\\") {
        "services".to_string()
    } else if lower.contains("clsid") || lower.contains("shell extensions") {
        "com".to_string()
    } else if lower.contains("\\uninstall\\") {
        "uninstall".to_string()
    } else {
        "other".to_string()
    }
}

/// Classify safety level for a change
fn classify_safety(path: &str, bucket: &str) -> SafetyLevel {
    let lower = path.to_lowercase();
    
    // Uninstall entries are generally safe to clean up after uninstall
    if bucket == "uninstall" {
        return SafetyLevel::Safe;
    }
    
    // Startup entries need review - could be malware or legit
    if bucket == "startup" {
        return SafetyLevel::Aggressive;
    }
    
    // Services are risky
    if bucket == "services" {
        return SafetyLevel::Nuclear;
    }
    
    // COM/CLSID can break things
    if bucket == "com" {
        // Shell extensions are very risky
        if lower.contains("shell extensions") {
            return SafetyLevel::Nuclear;
        }
        return SafetyLevel::Aggressive;
    }
    
    // Default to review
    SafetyLevel::Aggressive
}

// Non-Windows stub
#[cfg(not(target_os = "windows"))]
pub fn scan_registry(
    _roots: &[String],
    _hive_mode: &RegistryHiveMode,
    _budget_ms: Option<u32>,
    _max_depth: Option<u32>,
) -> Result<(SnapshotData, SnapshotStats), String> {
    Err("Registry scanning is only available on Windows".to_string())
}

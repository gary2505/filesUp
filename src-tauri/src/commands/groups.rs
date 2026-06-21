/*
 * ====================================================================
 * FilesUP - Dynamic Column Grouping
 * ====================================================================
 *
 * PURPOSE: Generate dynamic grouping buckets based on actual folder data
 * USED BY: Frontend grouping/filtering UI (TableHeaders chevron menus)
 *
 * TRIGGER: User clicks chevron "v" icon on column header
 *
 * EVENT FLOW:
 * 1. Frontend calls get_group_buckets(folder_path, column)
 * 2. Backend reads folder items via list_dir()
 * 3. Assigns each item to appropriate bucket based on column type
 * 4. Returns only buckets that contain items with counts
 *
 * FUNCTIONS:
 * - get_group_buckets(): Main command returning dynamic bucket list
 * - date_bucket_*(): Date-based grouping (last hour, today, last week, etc.)
 * - name_bucket_*(): Alphabetical range grouping (A-C, C-P, P-X, etc.)
 * - size_bucket_*(): Size range grouping (0-100KB, 100KB-1MB, etc.)
 * - type_bucket_*(): File extension grouping (txt, jpg, pdf, etc.)
 *
 * ====================================================================
 */

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use chrono::{Local, Duration, TimeZone};

use crate::commands::fs::list_dir;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GroupColumn {
    Name,
    DateModified,
    Size,
    Type,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupBucket {
    pub id: String,
    pub label: String,
    pub order: i32,
    pub count: u32,
}

// ========== DATE GROUPING ==========

fn date_bucket_id(mtime_millis: Option<i64>) -> &'static str {
    if mtime_millis.is_none() {
        return "older";
    }
    
    let millis = mtime_millis.unwrap();
    let dt = match Local.timestamp_millis_opt(millis) {
        chrono::LocalResult::Single(dt) => dt,
        _ => return "older",
    };
    
    let now = Local::now();
    let diff = now.signed_duration_since(dt);

    // Last hour
    if diff <= Duration::hours(1) {
        return "lastHour";
    }

    // Today (same calendar day)
    if now.date_naive() == dt.date_naive() {
        return "today";
    }

    // Last week (within 7 days)
    if diff <= Duration::days(7) {
        return "lastWeek";
    }

    // Last month (within 30 days)
    if diff <= Duration::days(30) {
        return "lastMonth";
    }

    // Last year (within 365 days)
    if diff <= Duration::days(365) {
        return "lastYear";
    }

    // A long time ago
    "older"
}

fn date_bucket_label(id: &str) -> &'static str {
    match id {
        "lastHour" => "Last hour",
        "today" => "Today",
        "lastWeek" => "Last week",
        "lastMonth" => "Last month",
        "lastYear" => "Last year",
        "older" => "A long time ago",
        _ => "Unknown",
    }
}

fn date_bucket_order(id: &str) -> i32 {
    match id {
        "lastHour" => 0,
        "today" => 1,
        "lastWeek" => 2,
        "lastMonth" => 3,
        "lastYear" => 4,
        "older" => 5,
        _ => 100,
    }
}

// ========== NAME GROUPING ==========

fn name_bucket_id(name: &str) -> &'static str {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return "other";
    }

    let first = trimmed.chars().next().unwrap().to_ascii_uppercase();

    match first {
        'A'..='C' => "A-C",
        'D'..='F' => "D-F",
        'G'..='I' => "G-I",
        'J'..='L' => "J-L",
        'M'..='O' => "M-O",
        'P'..='R' => "P-R",
        'S'..='U' => "S-U",
        'V'..='X' => "V-X",
        'Y'..='Z' => "Y-Z",
        '0'..='9' => "#",
        _ => "other",
    }
}

fn name_bucket_label(id: &str) -> &'static str {
    match id {
        "A-C" => "A – C",
        "D-F" => "D – F",
        "G-I" => "G – I",
        "J-L" => "J – L",
        "M-O" => "M – O",
        "P-R" => "P – R",
        "S-U" => "S – U",
        "V-X" => "V – X",
        "Y-Z" => "Y – Z",
        "#" => "# 0–9",
        "other" => "Other",
        _ => "Other",
    }
}

fn name_bucket_order(id: &str) -> i32 {
    match id {
        "#" => -1,
        "A-C" => 0,
        "D-F" => 1,
        "G-I" => 2,
        "J-L" => 3,
        "M-O" => 4,
        "P-R" => 5,
        "S-U" => 6,
        "V-X" => 7,
        "Y-Z" => 8,
        "other" => 999,
        _ => 1000,
    }
}

// ========== SIZE GROUPING ==========

fn size_bucket_id(size_bytes: Option<u64>) -> &'static str {
    match size_bytes {
        Some(0) => "empty",
        Some(size) => {
            // Use decimal boundaries (base 1000) to match frontend exactly
            if size < 10_000 {
                "tiny"
            } else if size < 100_000 {
                "small"
            } else if size < 1_000_000 {
                "medium"
            } else if size < 10_000_000 {
                "large"
            } else if size < 100_000_000 {
                "veryLarge"
            } else if size < 1_000_000_000 {
                "huge"
            } else {
                "massive"
            }
        }
        None => {
            eprintln!("[groups.rs] ⚠️ Item has size=None");
            "unspecified"
        }
    }
}

fn size_bucket_label(id: &str) -> &'static str {
    match id {
        "empty" => "Empty (0 B)",
        "tiny" => "Tiny (0–10 KB)",
        "small" => "Small (10–100 KB)",
        "medium" => "Medium (100 KB–1 MB)",
        "large" => "Large (1–10 MB)",
        "veryLarge" => "Very large (10–100 MB)",
        "huge" => "Huge (100 MB–1 GB)",
        "massive" => "Massive (>1 GB)",
        "unspecified" => "Unspecified",
        _ => "Unknown",
    }
}

fn size_bucket_order(id: &str) -> i32 {
    match id {
        "empty" => 0,
        "tiny" => 1,
        "small" => 2,
        "medium" => 3,
        "large" => 4,
        "veryLarge" => 5,
        "huge" => 6,
        "massive" => 7,
        "unspecified" => 99,
        _ => 100,
    }
}

// ========== TYPE GROUPING ==========

fn type_bucket_id(kind: &str, ext: Option<&str>) -> String {
    if kind == "folder" {
        return "(folder)".to_string();
    }
    
    match ext {
        Some(e) if !e.is_empty() => e.to_lowercase(),
        _ => "(no extension)".to_string(),
    }
}

// ========== MAIN COMMAND ==========

#[tauri::command]
#[allow(non_snake_case)]
pub async fn get_group_buckets(
    folderPath: String,
    column: GroupColumn,
    onlyFiles: Option<bool>,
    folderSizes: Option<HashMap<String, u64>>,
) -> Result<Vec<GroupBucket>, String> {
    let only_files = onlyFiles.unwrap_or(false);
    eprintln!("📊 [Groups] Fetching buckets for {:?} in: {} (onlyFiles: {}, folderSizes: {})", 
        column, folderPath, only_files, folderSizes.as_ref().map(|m| m.len()).unwrap_or(0));
    
    // Log folder sizes if provided
    if let Some(ref sizes) = folderSizes {
        eprintln!("📊 [Groups] Folder sizes map:");
        for (path, size) in sizes.iter() {
            eprintln!("  - {} = {} bytes", path, size);
        }
    }
    
    eprintln!("📊 [Groups] folderPath length: {}, is_empty: {}", folderPath.len(), folderPath.is_empty());

    if folderPath.is_empty() {
        eprintln!("📊 [Groups] ERROR: folderPath is empty!");
        return Err("folderPath is empty".to_string());
    }

    // Read all items in folder using existing list_dir command
    let mut items = list_dir(
        folderPath.clone(),
        None,
        Some(only_files),
        None,
        None,
        None,
        None,
        None
    )
        .await
        .map_err(|e| {
            eprintln!("📊 [Groups] ERROR: list_dir failed: {}", e);
            format!("Failed to list directory: {}", e)
        })?;

    // Filter out folders if onlyFiles is true
    if only_files {
        let original_count = items.len();
        items.retain(|item| item.kind != "folder");
        eprintln!("📊 [Groups] Filtered folders: {} -> {} items", original_count, items.len());
    }
    
    eprintln!("📊 [Groups] Items to process: {}", items.len());
    for item in items.iter() {
        eprintln!("  - {} (kind: {})", item.name, item.kind);
    }

    let mut map: HashMap<String, GroupBucket> = HashMap::new();

    for item in items.iter() {
        let (id, label, order) = match column {
            GroupColumn::DateModified => {
                let bucket_id = date_bucket_id(item.mtime);
                (
                    bucket_id.to_string(),
                    date_bucket_label(bucket_id).to_string(),
                    date_bucket_order(bucket_id),
                )
            }
            GroupColumn::Name => {
                let bucket_id = name_bucket_id(&item.name);
                (
                    bucket_id.to_string(),
                    name_bucket_label(bucket_id).to_string(),
                    name_bucket_order(bucket_id),
                )
            }
            GroupColumn::Size => {
                // ✅ Use cached folder size if available
                let item_size = if item.kind == "folder" {
                    folderSizes.as_ref()
                        .and_then(|map| map.get(&item.path))
                        .copied()
                        .or(item.size)
                } else {
                    item.size
                };
                
                eprintln!(
                    "[groups.rs] 📏 SIZE BUCKETING: name='{}', kind='{}', size={:?} (cached: {})",
                    item.name, item.kind, item_size,
                    item.kind == "folder" && item_size.is_some() && item.size.is_none()
                );
                
                let bucket_id = size_bucket_id(item_size);
                
                eprintln!(
                    "[groups.rs] 📏 → Assigned bucket: '{}' ({})",
                    bucket_id, size_bucket_label(bucket_id)
                );
                
                (
                    bucket_id.to_string(),
                    size_bucket_label(bucket_id).to_string(),
                    size_bucket_order(bucket_id),
                )
            }
            GroupColumn::Type => {
                let bucket_id = type_bucket_id(&item.kind, item.ext.as_deref());
                // For type, label = id with proper formatting
                let label = if bucket_id == "(folder)" {
                    "Folder".to_string()
                } else if bucket_id == "(no extension)" {
                    "No extension".to_string()
                } else {
                    bucket_id.to_uppercase()
                };
                (bucket_id.clone(), label, 0)
            }
        };

        let entry = map.entry(id.clone()).or_insert(GroupBucket {
            id,
            label,
            order,
            count: 0,
        });

        entry.count += 1;
    }

    let mut buckets: Vec<GroupBucket> = map.into_values().collect();
    
    eprintln!("📊 [Groups] Created {} buckets:", buckets.len());
    for b in buckets.iter() {
        eprintln!("  - id='{}', label='{}', count={}, order={}", b.id, b.label, b.count, b.order);
    }

    // For Type, sort alphabetically by label
    if matches!(column, GroupColumn::Type) {
        buckets.sort_by(|a, b| {
            // Folders first, then alphabetical
            match (a.id.as_str(), b.id.as_str()) {
                ("(folder)", _) => std::cmp::Ordering::Less,
                (_, "(folder)") => std::cmp::Ordering::Greater,
                ("(no extension)", _) => std::cmp::Ordering::Greater,
                (_, "(no extension)") => std::cmp::Ordering::Less,
                _ => a.label.to_lowercase().cmp(&b.label.to_lowercase()),
            }
        });
        for (idx, b) in buckets.iter_mut().enumerate() {
            b.order = idx as i32;
        }
    } else {
        buckets.sort_by(|a, b| a.order.cmp(&b.order));
    }

    eprintln!("📊 [Groups] Found {} buckets with items", buckets.len());
    Ok(buckets)
}

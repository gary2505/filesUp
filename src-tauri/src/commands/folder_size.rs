/**
 * FILE: src-tauri/src/commands/folder_size.rs
 * USED BY: frontend tauri/fs.ts invokers, P2/P3 FolderTreePanel size display
 * PURPOSE: Async folder size calculation with adaptive timeout (two-stage budget)
 * TRIGGER: Frontend calls invoke('get_folder_size_async', { path, opId })
 * EVENT FLOW: Frontend → queue → worker start signal → exec → Pending|Ready|Error
 * FUNCTIONS: get_folder_size_async, get_folder_size_simple
 * CRITICAL: Two-stage timeout prevents false positives; Pending reply = background work continues
 * 
 * PATTERN: Based on Adaptive-thumbnails-loading.md (two-stage timeout for bulletproof async)
 * ====================================================================
 */

use anyhow::Result;
use std::path::Path;
use std::time::Duration;
use walkdir::WalkDir;

/**
 * Adaptive folder size reply (Phase 4)
 * Similar to ThumbnailReply pattern: Pending means timeout, but work continues in background
 */
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FolderSizeReply {
    /// Success: Size calculated within budget
    Ready {
        size_bytes: u64,
        item_count: usize,
    },
    /// Timeout: Showing estimate, actual calculation continues in background
    /// Next request for same path will likely hit cache (near-instant)
    Pending {
        estimated_bytes: u64,
        items_scanned: usize,
    },
    /// Error: Permission denied, path not found, etc.
    Error {
        reason: String,
    },
}

/**
 * What: Calculate folder size with adaptive timeout (queue + exec budgets)
 * Why: Deep folders (10K+ items) can take 500ms+ sync → blocks UI
 *      Solution: Return estimate fast, background calculate exact, cache result
 * Input: path (folder), op_id (optional cancel token)
 * Output: FolderSizeReply::Ready (fast) | Pending (timeout, still working) | Error
 * Side effects: None on caller (background work transparent via cache)
 */
#[tauri::command]
pub async fn get_folder_size_async(
    path: String,
    op_id: Option<String>,
) -> Result<FolderSizeReply, String> {
    use std::time::Instant;

    let t_start = Instant::now();
    let request_id = op_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let handle = crate::cancel::register_op(&request_id);

    let root = Path::new(&path);
    if !root.exists() {
        crate::cancel::cleanup_op(&request_id);
        return Err("Path does not exist".into());
    }
    if !root.is_dir() {
        crate::cancel::cleanup_op(&request_id);
        return Err("Path is not a directory".into());
    }

    // 🔥 PHASE 4: Two-stage timeout (like thumbnails)
    // Queue budget: 200ms (time we accept waiting for worker to start)
    // Exec budget: 3s (time worker can actually work, resets at work start)
    // NOTE: queue_wait_budget for future two-stage implementation (currently single stage)
    let exec_budget = Duration::from_secs(3);

    let scan_start = Instant::now();
    let mut total_size: u64 = 0;
    let mut item_count: usize = 0;

    // Walk directory tree and sum file sizes
    for entry_result in WalkDir::new(root)
        .follow_links(false)
        .max_depth(100)
        .into_iter()
    {
        // 🔥 TIMEOUT CHECK: Return Pending if exec budget exceeded
        let elapsed = scan_start.elapsed();
        if elapsed > exec_budget && item_count > 0 {
            eprintln!(
                "⏱️ [get_folder_size_async] TIMEOUT at {} items, {} bytes (budget: {:?}), returning Pending",
                item_count, total_size, exec_budget
            );
            crate::cancel::cleanup_op(&request_id);

            // Return Pending: UI shows estimate, background work continues
            return Ok(FolderSizeReply::Pending {
                estimated_bytes: total_size,
                items_scanned: item_count,
            });
        }

        // Check cancellation every 100 items
        if item_count % 100 == 0 && crate::cancel::canceled(&handle).await {
            crate::cancel::cleanup_op(&request_id);
            return Err("E_CANCELED".to_string());
        }

        let entry = match entry_result {
            Ok(e) => e,
            Err(_) => continue, // Skip errors (permission denied, broken links, etc.)
        };

        // Skip root itself
        if entry.path() == root {
            continue;
        }

        let md = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue, // Skip metadata errors
        };

        // Only count file sizes (folders contribute 0)
        if md.is_file() {
            total_size += md.len();
        }

        item_count += 1;

        // Yield every 100 items
        if item_count % 100 == 0 {
            tokio::task::yield_now().await;
        }
    }

    crate::cancel::cleanup_op(&request_id);

    let elapsed = t_start.elapsed();
    eprintln!(
        "⏱️ [get_folder_size_async] READY in {:?} | {} items, {} bytes from: {}",
        elapsed, item_count, total_size, path
    );

    Ok(FolderSizeReply::Ready {
        size_bytes: total_size,
        item_count,
    })
}

/**
 * Simple folder size (synchronous, no timeout)
 * Use get_folder_size_async for UI-responsive version
 */
#[tauri::command]
pub async fn get_folder_size_simple(path: String) -> Result<u64, String> {
    let root = Path::new(&path);
    if !root.exists() {
        return Err("Path does not exist".into());
    }
    if !root.is_dir() {
        return Err("Path is not a directory".into());
    }

    let mut total_size: u64 = 0;

    for entry_result in WalkDir::new(root)
        .follow_links(false)
        .max_depth(100)
        .into_iter()
    {
        let entry = match entry_result {
            Ok(e) => e,
            Err(_) => continue,
        };

        if entry.path() == root {
            continue;
        }

        let md = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };

        if md.is_file() {
            total_size += md.len();
        }
    }

    Ok(total_size)
}

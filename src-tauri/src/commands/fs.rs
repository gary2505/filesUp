/*
 * ====================================================================
 * FilesUP - Core File System Operations
 * ====================================================================
 *
 * PURPOSE: Basic directory listing with accurate date/time handling
 * USED BY:
 *   - src/lib/components/folderTree/parts/loadFolderContents.ts
 *   - src/lib/utils/fs.wrapped.ts (getDirectoryContents - FIXED VERSION)
 *   - src/lib/P3/SimpleFileList.svelte (CONVERTED)
 *
 * TRIGGER: Frontend calls invoke('list_dir', { path })
 *
 * EVENT FLOW:
 * 1. Frontend requests directory listing
 * 2. list_dir() reads filesystem metadata
 * 3. Extracts mtime/ctime with proper millisecond precision
 * 4. Returns FileItem[] with accurate date fields
 *
 * FUNCTIONS:
 * - list_dir(path: String): Primary directory listing command
 * - guess_mime(path, ext, is_dir): MIME type detection for files
 *
 * KEY FEATURES:
 * ✅ Proper date handling: mtime/ctime as Option<u64> milliseconds
 * ✅ Debug logging: [DATE-DEBUG] for date extraction diagnostics
 * ✅ Cross-platform: Windows/Unix attribute handling
 * ✅ File classification: size, mime type, hidden/system flags
 *
 * STATUS: ✅ ACTIVE (Preferred for accurate dates)
 * DUPLICATIONS: ⚠️ Overlaps with basic.rs::get_directory_contents()
 * ISSUES: None - This is the CORRECT implementation for dates
 *
 * NOTE: This should be the standard for directory listing due to
 * proper date format handling (milliseconds vs seconds string)
 * ====================================================================
 */

use anyhow::Result;
use mime_guess::MimeGuess;
use std::{fs, path::Path, sync::{Arc, Mutex}};
use walkdir::WalkDir;
use rayon::prelude::*; // ⚡ PERF: Parallel directory scan

use crate::{model::{FileItem, RecursiveListResult}, util::to_millis};

// 🔍 SEARCH: "p2-backend-lru" - Cached sorted entry list per directory+sort key.
// CRITICAL for next agent: entry is (path, name, is_dir) — no stat, just Phase 1b output.
// Cache key = "path:sortKey:asc|desc" so sort changes get automatic cache misses.
// Capacity = 64 path+sort combinations; each entry is Arc-shared across pages.
#[derive(Clone, Debug)]
pub struct CachedEntry {
    pub path: std::path::PathBuf,
    pub name: String,
    pub is_dir: bool,
}

/// Per-folder sorted entry list LRU (Phase 1 + sort result).
/// Stored in Tauri app state so it survives across requests.
pub struct DirListCache(pub Mutex<lru::LruCache<String, Arc<Vec<CachedEntry>>>>);

impl DirListCache {
    pub fn new() -> Self {
        // 64 slots = up to 64 unique path+sort combos kept in memory
        DirListCache(Mutex::new(lru::LruCache::new(
            std::num::NonZeroUsize::new(64).unwrap(),
        )))
    }
}

pub fn guess_mime(path: &Path, ext: Option<&str>, is_dir: bool) -> Option<String> {
    if is_dir {
        return None;
    }
    let by_path: MimeGuess = mime_guess::from_path(path);
    if let Some(m) = by_path.first() {
        return Some(m.essence_str().to_string());
    }
    if let Some(e) = ext {
        // fallback: by extension
        let by_ext = mime_guess::from_ext(e);
        if let Some(m) = by_ext.first() {
            return Some(m.essence_str().to_string());
        }
    }
    None
}

#[tauri::command]
pub async fn list_dir(
    path: String,
    op_id: Option<String>,
    only_files: Option<bool>,
    show_hidden_files: Option<bool>,
    show_hidden_folders: Option<bool>,
    show_system_files: Option<bool>,
    show_protected_system_folders: Option<bool>,
    show_dot_folders: Option<bool>,
) -> Result<Vec<FileItem>, String> {
    use std::time::Instant;
    let _t_start = Instant::now();

    // ⚡ BULLETPROOF: Register for cooperative cancellation if op_id provided
    let request_id = op_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let only_files = only_files.unwrap_or(false);
    let show_hidden_files = show_hidden_files.unwrap_or(false);
    let show_hidden_folders = show_hidden_folders.unwrap_or(false);
    let show_system_files = show_system_files.unwrap_or(false);
    let show_protected_system_folders = show_protected_system_folders.unwrap_or(false);
    let show_dot_folders = show_dot_folders.unwrap_or(false);

    log::info!("[list_dir] 🔍 FILTER SETTINGS: path={}, show_hidden_folders={}, show_dot_folders={}, show_hidden_files={}, show_system_files={}", 
      path, show_hidden_folders, show_dot_folders, show_hidden_files, show_system_files);

    let handle = crate::cancel::register_op(&request_id);

    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt as _;
    #[cfg(windows)]
    use std::os::windows::fs::MetadataExt;

    fn attrs(_path: &Path, md: &fs::Metadata, _name: &str) -> (bool, bool, bool) {
        #[cfg(target_os = "windows")]
        {
            const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
            const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
            const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
            let fa = md.file_attributes();
            let hidden = (fa & FILE_ATTRIBUTE_HIDDEN) != 0;
            let system = (fa & FILE_ATTRIBUTE_SYSTEM) != 0;
            let symlink = (fa & FILE_ATTRIBUTE_REPARSE_POINT) != 0 || md.file_type().is_symlink();
            return (hidden, system, symlink);
        }
        #[cfg(not(target_os = "windows"))]
        {
            let hidden = _name.starts_with('.') && _name != "." && _name != "..";
            let system = false;
            let symlink = md.file_type().is_symlink();
            return (hidden, system, symlink);
        }
    }

    // println!("🔍 [FS-DEBUG] list_dir CALLED for path: {}", path);

    let dir = Path::new(&path);
    let t_readdir = Instant::now();
    let rd = fs::read_dir(dir).map_err(|e| e.to_string())?;

    // ⚡ PERF: Collect all entries first for parallel processing
    let entries: Vec<_> = rd.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
    log::info!("[list_dir] T_READDIR_COLLECT path={} count={} dt={}ms", path, entries.len(), t_readdir.elapsed().as_millis());

    let t_parallel = Instant::now();
    // ⚡ PERF: Process entries in parallel using rayon
    let mut out: Vec<FileItem> = entries
        .par_iter()
        .filter_map(|entry| {
            let p = entry.path();
            let name_os = entry.file_name();
            let name = name_os.to_string_lossy().to_string();

            // use symlink_metadata so we can know if this entry is a symlink without following it
            let md_link = match fs::symlink_metadata(&p) {
                Ok(m) => m,
                Err(_) => return None,
            };
            let is_dir_link = md_link.is_dir();
            let (hidden, system, symlink) = attrs(&p, &md_link, &name);

            // decide kind/size/time (do not follow symlinks in simple list_dir)
            let kind = if is_dir_link {
                "folder".into()
            } else {
                "file".into()
            };
            
            // ⚡ Filter: Skip folders if only_files flag is true
            if only_files && is_dir_link {
                return None;
            }

            // 🔍 DEBUG: Log dot-folder detection
            if is_dir_link && name.starts_with('.') {
                log::info!("[list_dir] 🔍 DOT-FOLDER FOUND: {} | hidden={} | show_dot_folders={} | show_hidden_folders={}", 
                    name, hidden, show_dot_folders, show_hidden_folders);
            }

            // ⚡ Filter: Hidden files (names starting with .)
            if hidden && !name.starts_with('.') && !show_hidden_files && !is_dir_link {
                return None;
            }

            // ⚡ Filter: Dot-folders (.git, .svn, .hg, etc.)
            // Note: show_hidden_folders also shows dot-folders since they're conceptually hidden
            if is_dir_link && name.starts_with('.') && !show_dot_folders && !show_hidden_folders {
                log::info!("[list_dir] ❌ FILTERING OUT DOT-FOLDER: {}", name);
                return None;
            }

            // ⚡ Filter: Hidden folders (Windows hidden attribute or Unix dot-folders)
            if is_dir_link && hidden && !show_hidden_folders {
                log::info!("[list_dir] ❌ FILTERING OUT HIDDEN FOLDER: {}", name);
                return None;
            }

            // ⚡ Filter: System files/folders
            if system && !show_system_files && !show_protected_system_folders {
                return None;
            }

            // ⚡ Filter: Skip hidden folders if show_hidden_folders is false
            if !show_hidden_folders && hidden && is_dir_link {
                return None;
            }

            let size = if is_dir_link {
                None
            } else {
                Some(md_link.len())
            };
            let mtime = md_link.modified().ok().and_then(to_millis);
            let ctime = md_link.created().ok().and_then(to_millis).or(mtime);

            // 🔍 SEARCH: "list_dir lazy emptiness" - per-folder fs::read_dir peek removed
            // CRITICAL for next agent: previously every subfolder opened its own read_dir
            // here to compute is_empty/has_subfolders. On large parent folders with many
            // subfolders this caused 10+ second hangs (cold cache). Frontend should now
            // call a dedicated command (e.g. on hover/expand) to fetch these flags.
            let (is_empty, has_subfolders): (Option<bool>, Option<bool>) = (None, None);

            let ext = Path::new(&name)
                .extension()
                .map(|e| e.to_string_lossy().to_string().to_lowercase());
            let mime = guess_mime(&p, ext.as_deref(), is_dir_link);

            let id = p.to_string_lossy().to_string();
            Some(FileItem {
                id: id.clone(),
                path: id,
                name: name.clone(),
                kind,
                size,
                mtime,
                ctime,
                ext,
                mime,
                tags: None,
                authors: None,
                title: None,
                hidden: Some(hidden),
                system: Some(system),
                symlink: Some(symlink),
                link_target: None,
                broken_link: None,
                is_empty,
                has_subfolders,
            })
        })
        .collect();
    log::info!("[list_dir] T_PARALLEL_MAP path={} kept={} dt={}ms", path, out.len(), t_parallel.elapsed().as_millis());

    let t_sort = Instant::now();
    // ⚡ PERF: Sort in Rust — folders first, then natural name order.
    // Uses rayon par_sort for 10K+ items (5ms vs 50ms in JS localeCompare).
    // natord::compare_ignore_case matches JS localeCompare({ numeric: true, sensitivity: 'base' })
    out.par_sort_unstable_by(|a, b| {
        let a_is_folder = a.kind == "folder";
        let b_is_folder = b.kind == "folder";
        match (a_is_folder, b_is_folder) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => natord::compare_ignore_case(&a.name, &b.name),
        }
    });
    log::info!("[list_dir] T_SORT path={} dt={}ms total={}ms", path, t_sort.elapsed().as_millis(), _t_start.elapsed().as_millis());

    // ⚡ BULLETPROOF: Check for cancellation after parallel processing
    if crate::cancel::canceled(&handle).await {
        crate::cancel::cleanup_op(&request_id);
        return Err("E_CANCELED".to_string());
    }

    // Cleanup operation from registry
    crate::cancel::cleanup_op(&request_id);

    Ok(out)
}

// ====================================================================
// Paginated Directory Listing (Added 2025-10-24)
// ====================================================================

/**
 * List directory with pagination and backend pre-sorting
 *
 * USED BY: AdaptiveSortManager.ts, ProgressiveLoader.ts
 * PURPOSE: Return sorted, paginated results for progressive loading
 * TRIGGER: Frontend requests first N items of large folder
 *
 * FEATURES:
 * ✅ Backend pre-sorting (natural sort for names, folders-first)
 * ✅ Pagination (skip/take) for progressive loading
 * ✅ Cancellation support
 * ✅ Returns total count for UI feedback
 *
 * EXAMPLES:
 * - First page (0-250):  { skip: 0, take: 250 }
 * - Second page (250-500): { skip: 250, take: 250 }
 * - Third page (500-1000): { skip: 500, take: 500 }
 *
 * STATUS: ✅ Active (Progressive Loading System)
 */
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaginatedListOptions {
    pub skip: usize,
    pub take: usize,
    pub sort_key: Option<String>, // "name", "size", "modified", "created"
    pub direction: Option<String>, // "asc", "desc"
    pub folders_first: Option<bool>,
    pub op_id: Option<String>,
    /// Optional name substring filter (case-insensitive). Applied after sort, before pagination.
    /// 🔍 SEARCH: "p2-backend-filter" - TODO-18 backend filter for huge folders
    pub filter_text: Option<String>,
    /// Optional kind filter: "file" = only files, "folder" = only folders, None = both
    pub filter_kind: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaginatedListResult {
    pub items: Vec<FileItem>,
    pub total: usize,
    pub has_more: bool,
    /// true = total is exact count from full enumeration; false = estimate
    pub total_known: bool,
    /// "complete" = full directory scanned; "scanning" = background scan still running
    pub scan_status: String,
}

#[tauri::command]
pub async fn list_dir_paginated(
    path: String,
    options: PaginatedListOptions,
    cache: tauri::State<'_, DirListCache>,
) -> Result<PaginatedListResult, String> {
    use std::time::Instant;
    let t_start = Instant::now();

    // Register for cooperative cancellation
    let request_id = options
        .op_id
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let _handle = crate::cancel::register_op(&request_id);

    let skip = options.skip;
    let take = options.take;
    // 🔍 SEARCH: "p2-backend-sort" - backend sort params (used when caller passes sort key)
    let sort_key = options.sort_key.unwrap_or_else(|| "name".to_string());
    let direction_asc = options
        .direction
        .unwrap_or_else(|| "asc".to_string())
        .to_lowercase()
        != "desc";
    let folders_first = options.folders_first.unwrap_or(true);
    // 🔍 SEARCH: "p2-backend-filter" - TODO-18: name substring + kind filter for huge folders
    let filter_text = options.filter_text.map(|s| s.to_lowercase());
    let filter_kind = options.filter_kind; // "file" | "folder" | None

    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt as _;
    #[cfg(windows)]
    use std::os::windows::fs::MetadataExt;

    fn attrs(_path: &Path, md: &fs::Metadata, _name: &str) -> (bool, bool, bool) {
        #[cfg(target_os = "windows")]
        {
            const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
            const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
            const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
            let fa = md.file_attributes();
            let hidden = (fa & FILE_ATTRIBUTE_HIDDEN) != 0;
            let system = (fa & FILE_ATTRIBUTE_SYSTEM) != 0;
            let symlink = (fa & FILE_ATTRIBUTE_REPARSE_POINT) != 0 || md.file_type().is_symlink();
            return (hidden, system, symlink);
        }
        #[cfg(not(target_os = "windows"))]
        {
            let hidden = _name.starts_with('.') && _name != "." && _name != "..";
            let system = false;
            let symlink = md.file_type().is_symlink();
            return (hidden, system, symlink);
        }
    }

    let dir = Path::new(&path);

    // ─────────────────────────────────────────────────────────────
    // PHASE 1 + 1b: Fast enumeration + sort — results are LRU-cached per (path, sort_key, dir).
    //   Cache key = "path:sortKey:asc|desc" so sort changes auto-miss.
    //   On cache hit: skip Phase 1+1b entirely (saves 10-100ms on 10K folders).
    //   On cache miss: enumerate, sort, store in LRU (capacity=64 slots).
    //   NOTE: filter_text / filter_kind are NOT in the cache key — applied AFTER cache lookup
    //   so filtered pages share the same sorted-entry cache as unfiltered pages.
    // 🔍 SEARCH: "p2-backend-lru" - LRU cache for Phase 1b sorted entry list
    // 🔍 SEARCH: "p2-two-phase-scan" - O(N) fast pass then O(take) stat pass
    // CRITICAL for next agent: CachedEntry has no stat — Phase 2 still stats each entry
    // ─────────────────────────────────────────────────────────────
    let cache_key = format!("{}:{}:{}", path, sort_key, if direction_asc { "asc" } else { "desc" });

    // Try cache hit first (hold lock briefly, clone the Arc)
    let cached_opt: Option<Arc<Vec<CachedEntry>>> = {
        let mut lock = cache.0.lock().unwrap_or_else(|p| p.into_inner());
        lock.get(&cache_key).cloned()
    };

    let sorted_entries: Arc<Vec<CachedEntry>> = if let Some(hit) = cached_opt {
        eprintln!("⏱️ [PERF] phase1 CACHE HIT {} entries for key={}", hit.len(), &cache_key[..cache_key.len().min(80)]);
        hit
    } else {
        // Cache miss — enumerate directory
        let rd = fs::read_dir(dir).map_err(|e| e.to_string())?;
        let mut raw: Vec<std::fs::DirEntry> = Vec::new();
        let mut phase1_count: usize = 0;

        for entry_res in rd {
            if phase1_count % 500 == 0 && crate::cancel::canceled(&_handle).await {
                crate::cancel::cleanup_op(&request_id);
                return Err("E_CANCELED".to_string());
            }
            if let Ok(entry) = entry_res {
                raw.push(entry);
            }
            phase1_count += 1;
            if phase1_count % 500 == 0 {
                tokio::task::yield_now().await;
            }
        }
        let t_phase1 = t_start.elapsed();
        eprintln!("⏱️ [PERF] phase1 enumerated {} entries: {:?}", raw.len(), t_phase1);

        // ─────────────────────────────────────────────────────────────
        // PHASE 1b: Sort entries (name-based, no stat required).
        //   file_type() from DirEntry is free on NTFS/ext4 (no extra stat).
        //   Folders-first uses is_dir() from file_type().
        // 🔍 SEARCH: "p2-backend-sort" - sort before paginating so pages are stable
        // ─────────────────────────────────────────────────────────────
        if sort_key == "name" {
            if folders_first {
                raw.sort_by(|a, b| {
                    let a_is_dir = a.file_type().map_or(false, |ft| ft.is_dir());
                    let b_is_dir = b.file_type().map_or(false, |ft| ft.is_dir());
                    match (a_is_dir, b_is_dir) {
                        (true, false) => std::cmp::Ordering::Less,
                        (false, true) => std::cmp::Ordering::Greater,
                        _ => {
                            let an = a.file_name().to_string_lossy().to_lowercase();
                            let bn = b.file_name().to_string_lossy().to_lowercase();
                            let ord = natord::compare(&an, &bn);
                            if direction_asc { ord } else { ord.reverse() }
                        }
                    }
                });
            } else {
                raw.sort_by(|a, b| {
                    let an = a.file_name().to_string_lossy().to_lowercase();
                    let bn = b.file_name().to_string_lossy().to_lowercase();
                    let ord = natord::compare(&an, &bn);
                    if direction_asc { ord } else { ord.reverse() }
                });
            }
        }
        // NOTE: for sort_key != "name" (e.g. "size", "modified"), sorting requires stat.
        // Frontend AdaptiveSortManager handles those cases in JS. Backend sort only for name.

        let t_sort = t_start.elapsed();
        eprintln!("⏱️ [PERF] phase1b sorted {} entries: {:?}", raw.len(), t_sort - t_phase1);

        // Convert to CachedEntry (extract path, name, is_dir — no stat)
        let converted: Vec<CachedEntry> = raw
            .into_iter()
            .map(|e| {
                let is_dir = e.file_type().map_or(false, |ft| ft.is_dir());
                let name = e.file_name().to_string_lossy().to_string();
                CachedEntry { path: e.path(), name, is_dir }
            })
            .collect();

        let arc = Arc::new(converted);
        // Store in LRU cache (evicts oldest if full)
        {
            let mut lock = cache.0.lock().unwrap_or_else(|p| p.into_inner());
            lock.put(cache_key.clone(), arc.clone());
        }
        arc
    };

    // ─────────────────────────────────────────────────────────────
    // PHASE 1c: Apply filter_text / filter_kind (optional).
    //   Runs AFTER sort so the filtered subset preserves sort order.
    //   Uses the cached sorted entries (no extra I/O).
    //   'total' returned to frontend is the POST-filter count so pagination is correct.
    // 🔍 SEARCH: "p2-backend-filter" - TODO-18: filter applied after sort, before pagination
    // ─────────────────────────────────────────────────────────────
    let filtered_entries: std::borrow::Cow<Vec<CachedEntry>> = if filter_text.is_some() || filter_kind.is_some() {
        let ft = filter_text.as_deref();
        let fk = filter_kind.as_deref();
        let filtered: Vec<CachedEntry> = sorted_entries
            .iter()
            .filter(|e| {
                // Kind filter
                if let Some(kind) = fk {
                    match kind {
                        "file" if e.is_dir => return false,
                        "folder" if !e.is_dir => return false,
                        _ => {}
                    }
                }
                // Name substring filter (case-insensitive — filter_text already lowercased)
                if let Some(text) = ft {
                    if !e.name.to_lowercase().contains(text) {
                        return false;
                    }
                }
                true
            })
            .cloned()
            .collect();
        std::borrow::Cow::Owned(filtered)
    } else {
        std::borrow::Cow::Borrowed(&*sorted_entries)
    };

    let total = filtered_entries.len();
    let t_phase1_done = t_start.elapsed();

    // ─────────────────────────────────────────────────────────────
    // PHASE 2: Stat only the requested page window.
    //   skip..skip+take entries get full metadata (stat + subfolder check).
    //   This is O(take) stat calls instead of O(total).
    // 🔍 SEARCH: "p2-two-phase-scan" - only stat the page, not all N items
    // ─────────────────────────────────────────────────────────────
    let window: Vec<CachedEntry> = filtered_entries
        .iter()
        .skip(skip)
        .take(take)
        .cloned()
        .collect();

    let _ = t_phase1_done; // used in eprintln above

    // ⚡ PERF: Phase 2 parallel stat — rayon par_iter over the page window.
    // 🔍 SEARCH: "p2-phase2-parallel" - stat only take=256 entries in parallel
    // CRITICAL for next agent: window is already small (≤256); par_iter distributes
    // symlink_metadata() calls across CPU cores (~2-5ms vs ~15ms serial on 256 entries).
    // Cancellation check moved to before this block (can't await inside par_iter).
    if crate::cancel::canceled(&_handle).await {
        crate::cancel::cleanup_op(&request_id);
        return Err("E_CANCELED".to_string());
    }

    let items: Vec<FileItem> = window
        .par_iter()
        .filter_map(|entry| {
            let p = &entry.path;
            let name = entry.name.clone();

            let md_link = match fs::symlink_metadata(p) {
                Ok(m) => m,
                Err(_) => return None,
            };
            let is_dir_link = entry.is_dir;
            let (hidden, system, symlink) = attrs(p, &md_link, &name);

            let kind = if is_dir_link { "folder".into() } else { "file".into() };
            let size = if is_dir_link { None } else { Some(md_link.len()) };
            let mtime = md_link.modified().ok().and_then(to_millis);
            let ctime = md_link.created().ok().and_then(to_millis).or(mtime);

            // 🔍 SEARCH: "p2-paginated-lazy-emptiness" - DO NOT open subfolder read_dir here.
            // CRITICAL for next agent: opening read_dir per subfolder costs ~10-15ms each on cold
            // Windows NTFS. For a folder with 157 subfolders that was ~1940ms of the 1970ms total.
            // Same fix already applied to list_dir above. Frontend requests emptiness on hover/expand.
            let (is_empty, has_subfolders): (Option<bool>, Option<bool>) = (None, None);

            let ext = Path::new(&name)
                .extension()
                .map(|e| e.to_string_lossy().to_string().to_lowercase());
            let mime = guess_mime(p, ext.as_deref(), is_dir_link);

            let id = p.to_string_lossy().to_string();
            Some(FileItem {
                id: id.clone(),
                path: id,
                name,
                kind,
                size,
                mtime,
                ctime,
                ext,
                mime,
                tags: None,
                authors: None,
                title: None,
                hidden: Some(hidden),
                system: Some(system),
                symlink: Some(symlink),
                link_target: None,
                broken_link: None,
                is_empty,
                has_subfolders,
            })
        })
        .collect();

    let has_more = (skip + items.len()) < total;
    let t_total = t_start.elapsed();
    eprintln!("⏱️ [PERF] list_dir_paginated DONE: total={} skip={} take={} returned={} hasMore={} dt={:?}", 
        total, skip, take, items.len(), has_more, t_total);

    crate::cancel::cleanup_op(&request_id);

    Ok(PaginatedListResult {
        items,
        total,
        has_more,
        total_known: true,
        scan_status: "complete".to_string(),
    })
}

// ====================================================================
// Smart Path Resolution Commands (Added 2025-10-23)
// ====================================================================

/// Invalidate all LRU cache entries whose key starts with `path:`.
/// Call this after a directory changes on disk (rename, delete, new file, sort change reload).
/// 🔍 SEARCH: "p2-backend-lru" - cache invalidation IPC
#[tauri::command]
pub fn invalidate_dir_cache(
    path: String,
    cache: tauri::State<'_, DirListCache>,
) {
    let mut lock = cache.0.lock().unwrap_or_else(|p| p.into_inner());
    let prefix = format!("{}:", path);
    let keys_to_remove: Vec<String> = lock
        .iter()
        .filter(|(k, _)| k.starts_with(&prefix))
        .map(|(k, _)| k.clone())
        .collect();
    for k in keys_to_remove {
        lock.pop(&k);
    }
    eprintln!("[LRU] invalidate_dir_cache: removed entries for path={}", path);
}

/**
 * Expand environment variables in path
 *
 * USED BY: pathResolver.ts (smart path resolution)
 * PURPOSE: Expand %VAR% syntax to actual values
 * TRIGGER: User enters path with environment variables (e.g., "%USERPROFILE%\Desktop")
 *
 * EXAMPLES:
 * - "%USERPROFILE%\Desktop" → "C:\Users\John\Desktop"
 * - "%TEMP%\myfile.txt" → "C:\Users\John\AppData\Local\Temp\myfile.txt"
 * - "%APPDATA%\Config" → "C:\Users\John\AppData\Roaming\Config"
 *
 * IMPLEMENTATION: Uses std::env (no plugins, standard library only)
 * STATUS: ✅ Active
 */
#[tauri::command]
pub fn expand_env_vars(path: String) -> Result<String, String> {
    let mut result = path.clone();

    // Simple approach: find %VAR% patterns and replace
    // Loop until no more % pairs found
    while let Some(start) = result.find('%') {
        if let Some(end) = result[start + 1..].find('%') {
            let var_name = &result[start + 1..start + 1 + end];

            // Get environment variable value, or keep original if not found
            let var_value = std::env::var(var_name).unwrap_or_else(|_| format!("%{}%", var_name));

            // Replace %VAR% with value
            result = result[..start].to_string() + &var_value + &result[start + 2 + end..];
        } else {
            break; // No closing %, return as-is
        }
    }

    Ok(result)
}

/**
 * Resolve shell shortcuts to actual paths
 *
 * USED BY: pathResolver.ts (smart path resolution)
 * PURPOSE: Map shell:xxx shortcuts to real filesystem paths
 * TRIGGER: User enters shell shortcut (e.g., "shell:downloads")
 *
 * SUPPORTED SHORTCUTS:
 * - shell:desktop      → %USERPROFILE%\Desktop
 * - shell:documents    → %USERPROFILE%\Documents
 * - shell:downloads    → %USERPROFILE%\Downloads
 * - shell:pictures     → %USERPROFILE%\Pictures
 * - shell:music        → %USERPROFILE%\Music
 * - shell:videos       → %USERPROFILE%\Videos
 * - shell:appdata      → %APPDATA%
 * - shell:localappdata → %LOCALAPPDATA%
 * - shell:programfiles → %PROGRAMFILES%
 * - shell:windows      → %WINDIR%
 *
 * IMPLEMENTATION: Maps to environment variables (simpler than Windows API)
 * STATUS: ✅ Active
 * NOTE: Does NOT use PIDL/Shell Namespace API (see Option B documentation)
 */
#[tauri::command]
pub fn resolve_shell_shortcut(shortcut: String) -> Result<String, String> {
    // Map shell shortcuts to environment variables
    let result = match shortcut.to_lowercase().as_str() {
        "shell:desktop" => std::env::var("USERPROFILE").map(|p| format!("{}\\Desktop", p)),

        "shell:documents" | "shell:mydocuments" => {
            std::env::var("USERPROFILE").map(|p| format!("{}\\Documents", p))
        }

        "shell:downloads" => std::env::var("USERPROFILE").map(|p| format!("{}\\Downloads", p)),

        "shell:pictures" | "shell:mypictures" => {
            std::env::var("USERPROFILE").map(|p| format!("{}\\Pictures", p))
        }

        "shell:music" | "shell:mymusic" => {
            std::env::var("USERPROFILE").map(|p| format!("{}\\Music", p))
        }

        "shell:videos" | "shell:myvideos" => {
            std::env::var("USERPROFILE").map(|p| format!("{}\\Videos", p))
        }

        "shell:appdata" => std::env::var("APPDATA"),

        "shell:localappdata" => std::env::var("LOCALAPPDATA"),

        "shell:programfiles" => std::env::var("PROGRAMFILES"),

        "shell:windows" => std::env::var("WINDIR"),

        _ => return Err(format!("Unknown shell shortcut: {}", shortcut)),
    };

    result.map_err(|e| format!("Failed to resolve {}: {}", shortcut, e))
}

/*
 * ====================================================================
 * Fast Same-Volume Move (Cut-Paste Optimization)
 * ====================================================================
 *
 * PURPOSE: Instant metadata-only move for cut-paste on same drive
 * TRIGGER: Cut file on C:\ → Paste to C:\folder (same volume)
 *
 * BEHAVIOR:
 * - Same volume (C: → C:): Use fs::rename (instant, metadata-only)
 * - Cross volume handled separately by copy+delete workflow
 *
 * Returns: { success: Vec<String>, failed: Vec<{path, error}> }
 * ====================================================================
 */

use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
pub struct MoveItem {
    pub source: String,
    pub dest: String,
}

#[derive(Debug, Serialize)]
pub struct MoveItemError {
    pub path: String,
    pub error: String,
}

#[derive(Debug, Serialize)]
pub struct SameVolumeMoveResult {
    pub success: Vec<String>,
    pub failed: Vec<MoveItemError>,
}

#[tauri::command]
pub fn fs_move_same_volume(items: Vec<MoveItem>) -> Result<SameVolumeMoveResult, String> {
    let mut success = Vec::new();
    let mut failed = Vec::new();

    for item in items {
        let src = Path::new(&item.source);
        let dst = Path::new(&item.dest);

        // Attempt instant rename/move
        match fs::rename(src, dst) {
            Ok(_) => {
                success.push(item.source.clone());
                eprintln!("✅ [SameVolumeMove] Moved: {} → {}", item.source, item.dest);
            }
            Err(e) => {
                failed.push(MoveItemError {
                    path: item.source.clone(),
                    error: e.to_string(),
                });
                eprintln!("❌ [SameVolumeMove] Failed: {} → {}: {}", item.source, item.dest, e);
            }
        }
    }

    Ok(SameVolumeMoveResult { success, failed })
}

// ====================================================================
// Recursive Directory Listing (Added 2026-01-17)
// ====================================================================

/**
 * List directory recursively - returns flat list of all files and folders
 * from root path and all nested subfolders.
 *
 * USED BY: +Tree feature in sort-group-control (groupRecursive mode)
 * PURPOSE: Get all items from folder tree for grouping by date/type
 * TRIGGER: Frontend checks +Tree checkbox in group mode
 *
 * Features:
 * - Uses walkdir for efficient recursive traversal
 * - Cooperative cancellation via op_id
 * - Skips reparse points/junctions (Windows)
 * - Returns same FileItem structure as list_dir
 */
#[tauri::command]
pub async fn list_dir_recursive(
    path: String,
    op_id: Option<String>,
) -> Result<RecursiveListResult, String> {
    use std::time::Instant;
    let t_start = Instant::now();

    // Register for cooperative cancellation if op_id provided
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

    #[cfg(windows)]
    fn is_reparse_point(meta: &fs::Metadata) -> bool {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0
    }

    #[cfg(not(windows))]
    fn is_reparse_point(_meta: &fs::Metadata) -> bool {
        false
    }

    #[cfg(windows)]
    fn get_attrs(md: &fs::Metadata) -> (bool, bool, bool) {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        let fa = md.file_attributes();
        let hidden = (fa & FILE_ATTRIBUTE_HIDDEN) != 0;
        let system = (fa & FILE_ATTRIBUTE_SYSTEM) != 0;
        let symlink = (fa & FILE_ATTRIBUTE_REPARSE_POINT) != 0 || md.file_type().is_symlink();
        (hidden, system, symlink)
    }

    #[cfg(not(windows))]
    fn get_attrs(md: &fs::Metadata, name: &str) -> (bool, bool, bool) {
        let hidden = name.starts_with('.') && name != "." && name != "..";
        let system = false;
        let symlink = md.file_type().is_symlink();
        (hidden, system, symlink)
    }

    let mut folders: Vec<FileItem> = Vec::new();
    let mut files: Vec<FileItem> = Vec::new();
    let mut count: usize = 0;
    const MAX_DEPTH: usize = 100; // Reasonable limit
    
    // 🔥 PHASE 3: Adaptive timeout (like thumbnails pattern)
    // Budget: 3s for folder scan (tunable based on folder size)
    let exec_budget = std::time::Duration::from_secs(3);
    let scan_start = Instant::now();

    for entry_result in WalkDir::new(root)
        .follow_links(false)
        .max_depth(MAX_DEPTH)
        .into_iter()
    {
        // 🔥 TIMEOUT CHECK: Return partial results if budget exceeded
        if scan_start.elapsed() > exec_budget && count > 0 {
            let folder_count = folders.len();
            let file_count = files.len();
            eprintln!("⏱️ [list_dir_recursive] TIMEOUT at {} items (budget: {:?}), returning partial results",
                count, exec_budget);
            crate::cancel::cleanup_op(&request_id);
            // Return what we have - frontend shows partial, loads rest async
            return Ok(RecursiveListResult {
                folders,
                files,
                total_count: count, // What we scanned so far
                folder_count,
                file_count,
            });
        }

        // Check cancellation every 500 items
        if count % 500 == 0 && crate::cancel::canceled(&handle).await {
            crate::cancel::cleanup_op(&request_id);
            return Err("E_CANCELED".to_string());
        }

        let entry = match entry_result {
            Ok(e) => e,
            Err(_) => continue, // Skip errors (permission denied, etc.)
        };

        // Skip the root directory itself
        if entry.path() == root {
            continue;
        }

        let entry_path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();

        let md = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue, // Skip metadata errors
        };

        // Skip reparse points/junctions
        if is_reparse_point(&md) {
            continue;
        }

        let is_dir = md.is_dir();
        let kind = if is_dir { "folder" } else { "file" };

        #[cfg(windows)]
        let (hidden, system, symlink) = get_attrs(&md);
        #[cfg(not(windows))]
        let (hidden, system, symlink) = get_attrs(&md, &name);

        let size = if is_dir { None } else { Some(md.len()) };
        let mtime = md.modified().ok().and_then(to_millis);
        let ctime = md.created().ok().and_then(to_millis).or(mtime);

        let ext = Path::new(&name)
            .extension()
            .map(|e| e.to_string_lossy().to_string().to_lowercase());
        let mime = guess_mime(entry_path, ext.as_deref(), is_dir);

        let id = entry_path.to_string_lossy().to_string();
        let item = FileItem {
            id: id.clone(),
            path: id,
            name,
            kind: kind.into(),
            size,
            mtime,
            ctime,
            ext,
            mime,
            tags: None,
            authors: None,
            title: None,
            hidden: Some(hidden),
            system: Some(system),
            symlink: Some(symlink),
            link_target: None,
            broken_link: None,
            is_empty: None, // Don't compute for recursive listing (performance)
            has_subfolders: None, // Don't compute for recursive listing (performance)
        };

        // Separate folders and files into different vectors
        if is_dir {
            folders.push(item);
        } else {
            files.push(item);
        }
        count += 1;

        // Yield every 500 items
        if count % 500 == 0 {
            tokio::task::yield_now().await;
        }
    }

    // Cleanup operation
    crate::cancel::cleanup_op(&request_id);

    let elapsed = t_start.elapsed();
    let folder_count = folders.len();
    let file_count = files.len();
    let total_count = folder_count + file_count;
    
    eprintln!("[list_dir_recursive] ⏱️ Completed in {:?} | {} folders, {} files (total: {}) from: {}", 
        elapsed, folder_count, file_count, total_count, path);
    
    Ok(RecursiveListResult {
        folders,
        files,
        total_count,
        folder_count,
        file_count,
    })
}

// Force recompile 2025-12-02

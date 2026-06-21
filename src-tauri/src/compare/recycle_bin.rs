//! PURPOSE: Scan Windows Recycle Bin to find deleted original paths.
//! Used by compare engine to detect if L+/R+ items were deleted vs. newly added.

use std::collections::HashSet;
use std::path::Path;

/// Parse a `$I` metadata file from the Recycle Bin.
/// Returns the original absolute path of the deleted item, or None on failure.
fn parse_i_file(path: &Path) -> Option<String> {
    let data = std::fs::read(path).ok()?;
    if data.len() < 28 {
        return None;
    }

    let version = u64::from_le_bytes(data[0..8].try_into().ok()?);

    match version {
        2 => {
            // Version 2 (Windows 10+)
            // Offset 24: path length in UTF-16 chars (u32)
            // Offset 28: UTF-16LE null-terminated path
            if data.len() < 28 {
                return None;
            }
            let path_len_chars = u32::from_le_bytes(data[24..28].try_into().ok()?) as usize;
            let need = 28 + path_len_chars.saturating_mul(2);
            if data.len() < need {
                return None;
            }
            let utf16: Vec<u16> = (0..path_len_chars)
                .map(|i| u16::from_le_bytes([data[28 + i * 2], data[28 + i * 2 + 1]]))
                .collect();
            let end = utf16.iter().position(|&c| c == 0).unwrap_or(utf16.len());
            Some(String::from_utf16_lossy(&utf16[..end]))
        }
        1 => {
            // Version 1 (Windows Vista/7/8)
            // Offset 24: 520 bytes = 260 UTF-16LE chars fixed
            if data.len() < 24 + 520 {
                return None;
            }
            let utf16: Vec<u16> = (0..260)
                .map(|i| u16::from_le_bytes([data[24 + i * 2], data[24 + i * 2 + 1]]))
                .collect();
            let end = utf16.iter().position(|&c| c == 0).unwrap_or(utf16.len());
            Some(String::from_utf16_lossy(&utf16[..end]))
        }
        _ => None,
    }
}

/// Normalize a path for comparison: lowercase, backslashes, trim trailing separator.
fn normalize_for_lookup(p: &str) -> String {
    let s = p.replace('/', "\\").to_lowercase();
    s.trim_end_matches('\\').to_string()
}

/// Scan the Recycle Bin on the given drive letters and return a set of
/// normalized original paths that are currently in the bin.
///
/// # Arguments
/// * `drives` – e.g. `['C', 'D']`
pub fn scan_recycle_bin_paths(drives: &[char]) -> HashSet<String> {
    let mut paths = HashSet::new();

    for drive in drives {
        let recycle_root = format!("{}:\\$Recycle.Bin", drive);
        let recycle_dir = Path::new(&recycle_root);
        if !recycle_dir.exists() {
            continue;
        }

        // Enumerate SID subdirectories (e.g. S-1-5-21-…)
        let sid_dirs = match std::fs::read_dir(recycle_dir) {
            Ok(rd) => rd,
            Err(_) => continue,
        };

        for sid_entry in sid_dirs.flatten() {
            let sid_path = sid_entry.path();
            if !sid_path.is_dir() {
                continue;
            }

            // Enumerate $I* files inside the SID directory
            let files = match std::fs::read_dir(&sid_path) {
                Ok(rd) => rd,
                Err(_) => continue,
            };

            for file_entry in files.flatten() {
                let fname = file_entry.file_name();
                let fname_str = fname.to_string_lossy();
                if !fname_str.starts_with("$I") {
                    continue;
                }
                if let Some(orig) = parse_i_file(&file_entry.path()) {
                    paths.insert(normalize_for_lookup(&orig));
                }
            }
        }
    }

    paths
}

/// Extract unique drive letters from paths. Returns uppercase chars.
pub fn extract_drives(paths: &[&str]) -> Vec<char> {
    let mut drives = HashSet::new();
    for p in paths {
        let norm = p.replace('/', "\\");
        if norm.len() >= 2 && norm.as_bytes()[1] == b':' {
            drives.insert(norm.as_bytes()[0].to_ascii_uppercase() as char);
        }
    }
    drives.into_iter().collect()
}

/// Check which `rel_paths` (joined with `root`) are found in the recycled set.
/// Returns a HashSet of rel_path keys that match.
pub fn find_recycled_rel_paths(
    root: &str,
    rel_paths: &[&str],
    recycled: &HashSet<String>,
) -> HashSet<String> {
    let mut found = HashSet::new();
    let norm_root = normalize_for_lookup(root);

    for rp in rel_paths {
        // rel_path uses "/" separators, convert to backslash for matching
        let rel_backslash = rp.replace('/', "\\");
        let abs = format!("{}\\{}", norm_root, rel_backslash).to_lowercase();
        let abs_trimmed = abs.trim_end_matches('\\').to_string();
        if recycled.contains(&abs_trimmed) {
            found.insert(rp.to_string());
        }
    }
    found
}

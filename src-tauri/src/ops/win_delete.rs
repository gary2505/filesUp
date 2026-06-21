// =====================================================================================
// Windows-only: BULLETPROOF permanent delete for deep + long paths
// Post-order, iterative traversal using Win32 API with \\?\ extended paths
// =====================================================================================
//
// USED BY:
//   - fs_ops.rs: delete_permanent() on Windows
//
// PURPOSE:
//   Handle deletion of deeply nested folders (1000+ levels) that exceed:
//   - Windows MAX_PATH (260 chars)
//   - Standard Rust fs::remove_dir_all limitations
//   - tokio::fs::remove_dir_all limitations
//
// KEY FEATURES:
//   ✅ Uses \\?\ extended path prefix for long paths (up to 32,767 chars)
//   ✅ Post-order iterative traversal (no recursion = no stack overflow)
//   ✅ Skips reparse points (junctions/symlinks) - deletes link, not target
//   ✅ Clears readonly/hidden/system attributes before delete
//   ✅ Cooperative cancellation via AtomicBool
//   ✅ Returns count of processed items for progress tracking
//
// FUNCTIONS:
//   - delete_tree(root, cancel) -> io::Result<u64>
//     Main entry point. Deletes folder tree, returns items processed.
//   - to_extended_wide(path) -> Vec<u16>
//     Converts Path to \\?\... UTF-16 for Win32 API
//   - delete_file_direct(path) -> io::Result<()>
//     Deletes single file using DeleteFileW (PUBLIC)
//   - remove_dir_direct(path) -> io::Result<()>
//     Removes empty directory using RemoveDirectoryW (PUBLIC)
//   - list_dir(dir) -> io::Result<Vec<PathBuf>>
//     Lists directory contents using FindFirstFileW/FindNextFileW
//
// STATUS: ✅ NEW (Windows deep delete implementation)
// =====================================================================================

#![cfg(windows)]

use std::{
    ffi::OsString,
    io,
    os::windows::ffi::{OsStrExt, OsStringExt},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

use winapi::{
    shared::{
        minwindef::DWORD,
        winerror::{ERROR_FILE_NOT_FOUND, ERROR_NO_MORE_FILES, ERROR_PATH_NOT_FOUND},
    },
    um::{
        errhandlingapi::GetLastError,
        fileapi::{
            DeleteFileW, FindClose, FindFirstFileW, FindNextFileW, GetFileAttributesW,
            RemoveDirectoryW, SetFileAttributesW, INVALID_FILE_ATTRIBUTES,
        },
        handleapi::INVALID_HANDLE_VALUE,
        minwinbase::WIN32_FIND_DATAW,
        winnt::{
            FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_READONLY,
            FILE_ATTRIBUTE_REPARSE_POINT, FILE_ATTRIBUTE_SYSTEM,
        },
    },
};

/// Check if filename is "." or ".."
#[inline]
fn is_dot_or_dotdot(name: &[u16]) -> bool {
    if name.is_empty() || name[0] == 0 {
        return false;
    }
    // "."
    if name[0] == b'.' as u16 && name.get(1).copied().unwrap_or(0) == 0 {
        return true;
    }
    // ".."
    if name[0] == b'.' as u16
        && name.get(1).copied().unwrap_or(0) == b'.' as u16
        && name.get(2).copied().unwrap_or(0) == 0
    {
        return true;
    }
    false
}

/// Convert Path to extended-length Win32 path (\\?\...) as UTF-16, NUL-terminated.
/// - Keeps existing \\?\ or \\.\ prefixes unchanged
/// - Converts UNC \\server\share\... => \\?\UNC\server\share\...
pub fn to_extended_wide(path: &Path) -> Vec<u16> {
    let mut w: Vec<u16> = path.as_os_str().encode_wide().collect();

    // If already has \\?\ or \\.\ prefix, just NUL-terminate
    if w.len() >= 4
        && w[0] == b'\\' as u16
        && w[1] == b'\\' as u16
        && (w[2] == b'?' as u16 || w[2] == b'.' as u16)
        && w[3] == b'\\' as u16
    {
        w.push(0);
        return w;
    }

    // UNC path: \\server\share\...
    if w.len() >= 2 && w[0] == b'\\' as u16 && w[1] == b'\\' as u16 {
        let mut out: Vec<u16> = OsString::from(r"\\?\UNC\").encode_wide().collect();
        // skip leading "\\" in original
        out.extend_from_slice(&w[2..]);
        out.push(0);
        return out;
    }

    // Regular absolute path: C:\...
    let mut out: Vec<u16> = OsString::from(r"\\?\").encode_wide().collect();
    out.extend_from_slice(&w);
    out.push(0);
    out
}

/// Get last Win32 error as io::Error
#[inline]
fn last_err_io() -> io::Error {
    unsafe { io::Error::from_raw_os_error(GetLastError() as i32) }
}

/// Get file attributes using extended path
fn get_attrs(path: &Path) -> io::Result<DWORD> {
    let w = to_extended_wide(path);
    let a = unsafe { GetFileAttributesW(w.as_ptr()) };
    if a == INVALID_FILE_ATTRIBUTES {
        Err(last_err_io())
    } else {
        Ok(a)
    }
}

/// Set file attributes using extended path
fn set_attrs(path: &Path, attrs: DWORD) -> io::Result<()> {
    let w = to_extended_wide(path);
    let ok = unsafe { SetFileAttributesW(w.as_ptr(), attrs) };
    if ok == 0 {
        Err(last_err_io())
    } else {
        Ok(())
    }
}

/// Clear attributes that commonly block deletes (readonly, system, hidden)
fn clear_delete_blocking_attrs(path: &Path, attrs: DWORD) -> io::Result<DWORD> {
    let mut new_attrs = attrs;
    new_attrs &= !(FILE_ATTRIBUTE_READONLY | FILE_ATTRIBUTE_SYSTEM | FILE_ATTRIBUTE_HIDDEN);
    if new_attrs != attrs {
        set_attrs(path, new_attrs)?;
    }
    Ok(new_attrs)
}

/// Delete a single file using Win32 DeleteFileW with extended path
/// PUBLIC: Used by delete_engine for permanent delete
/// IDEMPOTENT: Returns Ok(()) if file already deleted (NotFound)
pub fn delete_file_direct(path: &Path) -> io::Result<()> {
    // 🔍 SEARCH: "idempotent delete" - treat NotFound as success
    let attrs = match get_attrs(path) {
        Ok(a) => a,
        Err(e) if matches!(e.raw_os_error(), Some(x) if x == ERROR_FILE_NOT_FOUND as i32 || x == ERROR_PATH_NOT_FOUND as i32) => {
            return Ok(()); // Already deleted
        }
        Err(e) => return Err(e),
    };
    let _ = clear_delete_blocking_attrs(path, attrs)?;
    let w = to_extended_wide(path);
    let ok = unsafe { DeleteFileW(w.as_ptr()) };
    if ok == 0 {
        let e = last_err_io();
        // Treat NotFound as success (idempotent)
        if matches!(e.raw_os_error(), Some(x) if x == ERROR_FILE_NOT_FOUND as i32 || x == ERROR_PATH_NOT_FOUND as i32) {
            return Ok(());
        }
        eprintln!("[win_delete] ERR DeleteFileW: {} - {}", path.display(), e);
        Err(e)
    } else {
        Ok(())
    }
}

/// Remove an empty directory using Win32 RemoveDirectoryW with extended path
/// PUBLIC: Used by delete_engine for permanent delete
/// IDEMPOTENT: Returns Ok(()) if dir already deleted (NotFound)
pub fn remove_dir_direct(path: &Path) -> io::Result<()> {
    // 🔍 SEARCH: "idempotent delete" - treat NotFound as success
    let attrs = match get_attrs(path) {
        Ok(a) => a,
        Err(e) if matches!(e.raw_os_error(), Some(x) if x == ERROR_FILE_NOT_FOUND as i32 || x == ERROR_PATH_NOT_FOUND as i32) => {
            return Ok(()); // Already deleted
        }
        Err(e) => return Err(e),
    };
    let _ = clear_delete_blocking_attrs(path, attrs)?;
    let w = to_extended_wide(path);
    let ok = unsafe { RemoveDirectoryW(w.as_ptr()) };
    if ok == 0 {
        let e = last_err_io();
        // Treat NotFound as success (idempotent)
        if matches!(e.raw_os_error(), Some(x) if x == ERROR_FILE_NOT_FOUND as i32 || x == ERROR_PATH_NOT_FOUND as i32) {
            return Ok(());
        }
        eprintln!("[win_delete] ERR RemoveDirectoryW: {} - {}", path.display(), e);
        Err(e)
    } else {
        Ok(())
    }
}

/// List directory contents using Win32 FindFirstFileW/FindNextFileW
fn list_dir(dir: &Path) -> io::Result<Vec<PathBuf>> {
    // Pattern: <dir>\*
    let mut pat = dir.to_path_buf();
    pat.push("*");

    let wpat = to_extended_wide(&pat);

    let mut data: WIN32_FIND_DATAW = unsafe { std::mem::zeroed() };
    let h = unsafe { FindFirstFileW(wpat.as_ptr(), &mut data) };
    if h == INVALID_HANDLE_VALUE {
        let err = last_err_io();
        // Empty directory or no access
        if err.raw_os_error() == Some(ERROR_FILE_NOT_FOUND as i32) {
            return Ok(Vec::new());
        }
        return Err(err);
    }

    let mut out = Vec::new();
    loop {
        if !is_dot_or_dotdot(&data.cFileName) {
            // cFileName is NUL-terminated UTF-16
            let len = data
                .cFileName
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(data.cFileName.len());
            let name = OsString::from_wide(&data.cFileName[..len]);
            out.push(dir.join(name));
        }

        let ok = unsafe { FindNextFileW(h, &mut data) };
        if ok == 0 {
            let e = last_err_io();
            unsafe { FindClose(h) };
            // ERROR_NO_MORE_FILES (18) means we're done
            let raw = e.raw_os_error().unwrap_or(0);
            if raw == ERROR_NO_MORE_FILES as i32 {
                return Ok(out);
            }
            return Err(e);
        }
    }
}

/// Post-order, iterative delete of a tree (or a single file).
/// - Does NOT traverse into reparse points (junction/symlink): deletes the link itself.
/// - Uses \\?\ extended paths for every Win32 call.
/// - Returns count of items processed (for progress tracking)
///
/// # Arguments
/// * `root` - Path to delete (file or directory)
/// * `cancel` - AtomicBool to check for cancellation
///
/// # Returns
/// * `Ok(count)` - Number of items deleted
/// * `Err(io::Error)` - If deletion fails or cancelled
pub fn delete_tree(root: &Path, cancel: &AtomicBool) -> io::Result<u64> {
    const CANCEL_CHECK_EVERY: u64 = 2048;
    const LOG_MILESTONE: u64 = 10000; // Log every 10k items

    eprintln!("[win_delete] START {}", root.display());
    let start = std::time::Instant::now();

    let mut processed: u64 = 0;
    let mut max_depth: usize = 0;
    // Stack: (path, visited_flag)
    // visited_flag=false: first visit, need to explore children
    // visited_flag=true: second visit, children deleted, can delete this dir
    let mut stack: Vec<(PathBuf, bool)> = vec![(root.to_path_buf(), false)];

    while let Some((p, visited)) = stack.pop() {
        processed += 1;

        // Track max stack depth (indicates folder nesting)
        if stack.len() > max_depth {
            max_depth = stack.len();
        }

        // Log milestone progress (every 10k items)
        if processed % LOG_MILESTONE == 0 && processed > 0 {
            eprintln!("[win_delete] ... {}k items, depth={}", processed / 1000, max_depth);
        }

        // Check for cancellation periodically
        if processed % CANCEL_CHECK_EVERY == 0 && cancel.load(Ordering::Relaxed) {
            eprintln!("[win_delete] CANCELLED at {} items", processed);
            return Err(io::Error::new(io::ErrorKind::Interrupted, "E_CANCELED"));
        }

        // Get attributes
        let attrs = match get_attrs(&p) {
            Ok(a) => a,
            Err(e) => {
                // Missing path: treat as non-fatal for tree walk
                if matches!(e.raw_os_error(), Some(x) if x == ERROR_FILE_NOT_FOUND as i32 || x == ERROR_PATH_NOT_FOUND as i32)
                {
                    continue;
                }
                eprintln!("[win_delete] ERR get_attrs: {} - {}", p.display(), e);
                return Err(e);
            }
        };

        let is_dir = (attrs & FILE_ATTRIBUTE_DIRECTORY) != 0;
        let is_reparse = (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0;

        // If it's a file, just delete it
        if !is_dir {
            delete_file_direct(&p)?;
            continue;
        }

        // Reparse dir (junction/symlink/mount point): delete link as leaf, don't traverse
        if is_reparse {
            remove_dir_direct(&p)?;
            continue;
        }

        // Regular directory
        if !visited {
            // First visit: push back with visited=true, then push children
            stack.push((p.clone(), true));
            let children = list_dir(&p)?;
            for c in children {
                stack.push((c, false));
            }
        } else {
            // Second visit: all children deleted, remove this dir
            remove_dir_direct(&p)?;
        }
    }

    let elapsed = start.elapsed();
    eprintln!("[win_delete] DONE {} items, max_depth={}, {:.1}s", processed, max_depth, elapsed.as_secs_f32());
    Ok(processed)
}

/// Async wrapper for delete_tree using spawn_blocking
/// Integrates with AbortFlags for cancellation
pub async fn delete_tree_async(
    target: PathBuf,
    cancel_flag: std::sync::Arc<AtomicBool>,
) -> Result<u64, String> {
    let res = tokio::task::spawn_blocking(move || delete_tree(&target, &cancel_flag))
        .await
        .map_err(|e| format!("delete task join failed: {e}"))?;

    match res {
        Ok(count) => Ok(count),
        Err(e) => {
            if e.kind() == io::ErrorKind::Interrupted {
                Err("Operation cancelled".into())
            } else {
                Err(e.to_string())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_to_extended_wide_regular_path() {
        let path = Path::new(r"C:\Users\Test\file.txt");
        let wide = to_extended_wide(path);
        // Should start with \\?\
        let prefix: Vec<u16> = r"\\?\".encode_utf16().collect();
        assert!(wide.starts_with(&prefix));
    }

    #[test]
    fn test_to_extended_wide_already_extended() {
        let path = Path::new(r"\\?\C:\Users\Test\file.txt");
        let wide = to_extended_wide(path);
        // Should not double-prefix
        let double_prefix: Vec<u16> = r"\\?\\\?\".encode_utf16().collect();
        assert!(!wide.starts_with(&double_prefix));
    }

    #[test]
    fn test_is_dot_or_dotdot() {
        let dot: Vec<u16> = ".".encode_utf16().chain(std::iter::once(0)).collect();
        let dotdot: Vec<u16> = "..".encode_utf16().chain(std::iter::once(0)).collect();
        let normal: Vec<u16> = "file.txt".encode_utf16().chain(std::iter::once(0)).collect();

        assert!(is_dot_or_dotdot(&dot));
        assert!(is_dot_or_dotdot(&dotdot));
        assert!(!is_dot_or_dotdot(&normal));
    }
}

// src-tauri/src/commands/mypc.rs
use serde::Serialize;

#[cfg(target_os = "windows")]
#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetLogicalDrives() -> u32;
}

/// Returns drive paths (e.g. "C:\\") using WinAPI bitmask — instant, no I/O probes
#[cfg(target_os = "windows")]
fn get_windows_drive_paths() -> Vec<String> {
    let mask = unsafe { GetLogicalDrives() };
    if mask == 0 {
        return Vec::new();
    }
    (0u8..26)
        .filter_map(|bit| {
            if (mask & (1 << bit)) != 0 {
                Some(format!("{}:\\", (b'A' + bit) as char))
            } else {
                None
            }
        })
        .collect()
}

/// Sort drives with C: first, then alphabetically
#[cfg(target_os = "windows")]
fn sort_windows_drives<T, F>(drives: &mut [T], path_of: F)
where
    F: Fn(&T) -> &str,
{
    drives.sort_by(|a, b| match (path_of(a), path_of(b)) {
        ("C:\\", _) => std::cmp::Ordering::Less,
        (_, "C:\\") => std::cmp::Ordering::Greater,
        (a_path, b_path) => a_path.cmp(b_path),
    });
}

/// Standard DriveInfo struct that matches frontend expectations
#[derive(Serialize)]
pub struct DriveInfo {
    pub name: String,
    pub path: String,
    pub drive_type: String,
}

/// Legacy struct for list_roots compatibility
#[derive(Serialize)]
pub struct LegacyDriveInfo {
    pub label: String,
    pub path: String,
}

/// Compatibility struct for frontend that expects {name, path, drive_type}
#[derive(Serialize)]
#[allow(dead_code)]
pub struct DriveInfoV2 {
    pub name: String,
    pub path: String,
    pub drive_type: String,
}

/// List all available system drives/roots (legacy format with label/path)
/// Handles platform-specific requirements and edge cases
#[tauri::command]
pub fn list_roots() -> Vec<LegacyDriveInfo> {
    list_roots_impl()
}

/// Internal implementation that can be called from blocking context
fn list_roots_impl() -> Vec<LegacyDriveInfo> {
    #[cfg(target_os = "windows")]
    {
        // ✅ OPTIMIZED: Single GetLogicalDrives() WinAPI call — no I/O, no thread spawns
        let mut drives: Vec<_> = get_windows_drive_paths()
            .into_iter()
            .map(|path| {
                let label = get_windows_drive_label(&path);
                LegacyDriveInfo { label, path }
            })
            .collect();

        sort_windows_drives(&mut drives, |d| &d.path);
        drives
    }

    #[cfg(target_os = "macos")]
    {
        let mut drives = Vec::new();

        // Add root volume first
        drives.push(LegacyDriveInfo {
            label: "Macintosh HD".to_string(),
            path: "/".to_string(),
        });

        // Check /Volumes for mounted drives, avoid duplicates
        if let Ok(volumes) = std::fs::read_dir("/Volumes") {
            for entry in volumes.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    let path_str = path.to_string_lossy().to_string();

                    // Skip root volume (already added) and system volumes
                    if path_str != "/" && !is_system_volume(&path_str) {
                        let label = path
                            .file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .to_string();

                        drives.push(LegacyDriveInfo {
                            label,
                            path: path_str,
                        });
                    }
                }
            }
        }

        drives
    }

    #[cfg(target_os = "linux")]
    {
        let mut drives = Vec::new();
        let mut seen_paths = std::collections::HashSet::new();

        // Add root filesystem first
        drives.push(LegacyDriveInfo {
            label: "Root".to_string(),
            path: "/".to_string(),
        });
        seen_paths.insert("/".to_string());

        // Parse /proc/mounts for additional filesystems
        if let Ok(mounts) = std::fs::read_to_string("/proc/mounts") {
            for line in mounts.lines() {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() >= 3 {
                    let mount_point = parts[1];
                    let fs_type = parts[2];

                    // Filter for user-relevant filesystems and avoid duplicates
                    if is_user_filesystem(fs_type)
                        && !seen_paths.contains(mount_point)
                        && mount_point != "/"
                        && is_accessible(mount_point)
                    {
                        let label = create_linux_drive_label(mount_point);

                        drives.push(LegacyDriveInfo {
                            label,
                            path: mount_point.to_string(),
                        });

                        seen_paths.insert(mount_point.to_string());
                    }
                }
            }
        }

        // Sort by mount point for consistent ordering
        drives[1..].sort_by(|a, b| a.path.cmp(&b.path));

        drives
    }
}

/// Standard get_drives command that returns {name, path, drive_type} format
/// ✅ Enhanced with non-blocking execution and proper timeouts
#[tauri::command]
pub async fn get_drives() -> Result<Vec<DriveInfo>, String> {
    use tokio::time::{timeout, Duration};

    // println!("[Rust mypc.rs] get_drives command called!");

    // ✅ Put a hard cap; frontend may also set its own timeout
    let result = timeout(Duration::from_secs(14), enumerate_drives_blocking()).await;

    match result {
        Ok(Ok(drives)) => {
            // println!("[Rust mypc.rs] get_drives returning {} drives", drives.len());
            // for drive in &drives {
            //     println!("[Rust mypc.rs] Drive: name='{}', path='{}', type='{}'", drive.name, drive.path, drive.drive_type);
            // }
            Ok(drives)
        }
        Ok(Err(e)) => {
            // println!("[Rust mypc.rs] get_drives enumeration error: {}", e);
            Err(format!("enumeration error: {}", e))
        }
        Err(_) => {
            // println!("[Rust mypc.rs] get_drives enumeration timeout after 14s");
            Err("enumeration timeout".into())
        }
    }
}

/// ✅ Do real disk/OS queries on a blocking thread pool to avoid starving the runtime
async fn enumerate_drives_blocking(
) -> Result<Vec<DriveInfo>, Box<dyn std::error::Error + Send + Sync>> {
    let drives = tokio::task::spawn_blocking(move || {
        // Reuse existing list_roots() implementation but adapt to new format
        let roots = list_roots_impl(); // returns Vec<LegacyDriveInfo { label, path }>
        // println!("[Rust mypc.rs] list_roots_impl returned {} items", roots.len());

        // Map {label, path} -> {name, path, drive_type}
        let mut out = Vec::with_capacity(roots.len());
        for r in roots {
            // println!("[Rust mypc.rs] Processing drive: label='{}', path='{}'", r.label, r.path);
            out.push(DriveInfo {
                name: r.label,
                path: r.path,
                drive_type: "unknown".to_string(),
            });
        }

        // Fallback: reuse GetLogicalDrives (no .exists() probes)
        #[cfg(target_os = "windows")]
        if out.is_empty() {
            out = get_windows_drive_paths()
                .into_iter()
                .map(|path| DriveInfo {
                    name: get_windows_drive_label(&path),
                    path,
                    drive_type: "unknown".into(),
                })
                .collect();
            sort_windows_drives(&mut out, |d| &d.path);
        }

        out // Return Vec<DriveInfo> directly, no Result wrapper in closure
    })
    .await
    .map_err(|e| Box::new(e) as Box<dyn std::error::Error + Send + Sync>)?;

    Ok(drives)
}

/// Resolve known folder tokens like %DESKTOP%, %DOCUMENTS%, etc.
#[tauri::command]
pub fn expand_known_folder(token: &str) -> Option<String> {
    match token {
        "%DESKTOP%" => get_desktop_dir(),
        "%DOCUMENTS%" => get_documents_dir(),
        "%DOWNLOADS%" => get_downloads_dir(),
        "%MUSIC%" => get_music_dir(),
        "%PICTURES%" => get_pictures_dir(),
        "%VIDEOS%" => get_videos_dir(),
        "%HOME%" => get_home_dir(),
        _ => None,
    }
}

// Helper functions for cross-platform directory resolution

fn get_desktop_dir() -> Option<String> {
    dirs::home_dir()
        .map(|home| home.join("Desktop"))
        .filter(|path| path.exists())
        .map(|path| path.to_string_lossy().to_string())
}

fn get_documents_dir() -> Option<String> {
    dirs::document_dir()
        .or_else(|| dirs::home_dir().map(|home| home.join("Documents")))
        .filter(|path| path.exists())
        .map(|path| path.to_string_lossy().to_string())
}

fn get_downloads_dir() -> Option<String> {
    dirs::download_dir()
        .or_else(|| dirs::home_dir().map(|home| home.join("Downloads")))
        .filter(|path| path.exists())
        .map(|path| path.to_string_lossy().to_string())
}

fn get_music_dir() -> Option<String> {
    dirs::audio_dir()
        .or_else(|| dirs::home_dir().map(|home| home.join("Music")))
        .filter(|path| path.exists())
        .map(|path| path.to_string_lossy().to_string())
}

fn get_pictures_dir() -> Option<String> {
    dirs::picture_dir()
        .or_else(|| dirs::home_dir().map(|home| home.join("Pictures")))
        .filter(|path| path.exists())
        .map(|path| path.to_string_lossy().to_string())
}

fn get_videos_dir() -> Option<String> {
    dirs::video_dir()
        .or_else(|| {
            dirs::home_dir().map(|home| {
                // Try common video folder names
                let candidates = ["Videos", "Movies"];
                for candidate in &candidates {
                    let path = home.join(candidate);
                    if path.exists() {
                        return path;
                    }
                }
                home.join("Videos") // Default fallback
            })
        })
        .filter(|path| path.exists())
        .map(|path| path.to_string_lossy().to_string())
}

fn get_home_dir() -> Option<String> {
    dirs::home_dir().map(|path| path.to_string_lossy().to_string())
}

// Platform-specific helper functions

#[cfg(target_os = "windows")]
fn get_windows_drive_label(drive_path: &str) -> String {
    // Enhanced Windows drive labeling
    let drive_letter = drive_path.chars().next().unwrap_or('?');

    match drive_letter {
        'A' | 'B' => format!("Floppy Disk ({}:)", drive_letter),
        'C' => "Local Disk (C:)".to_string(),
        'D'..='Z' => {
            // TODO: In production, use Windows API to get actual volume labels
            // For now, provide generic labels
            format!("Local Disk ({}:)", drive_letter)
        }
        _ => format!("Drive ({}:)", drive_letter),
    }
}

#[cfg(target_os = "macos")]
fn is_system_volume(path: &str) -> bool {
    // Filter out system volumes that users typically don't need to see
    matches!(
        path,
        "/Volumes/Preboot" | "/Volumes/Recovery" | "/Volumes/VM" | "/Volumes/Update"
    )
}

#[cfg(target_os = "linux")]
fn create_linux_drive_label(mount_point: &str) -> String {
    if mount_point.starts_with("/media/") || mount_point.starts_with("/mnt/") {
        // Extract the last part for removable media
        mount_point
            .split('/')
            .last()
            .unwrap_or(mount_point)
            .to_string()
    } else if mount_point.starts_with("/home") {
        "Home".to_string()
    } else if mount_point.starts_with("/boot") {
        "Boot".to_string()
    } else {
        mount_point.to_string()
    }
}

#[cfg(target_os = "linux")]
fn is_user_filesystem(fs_type: &str) -> bool {
    matches!(
        fs_type,
        "ext2" | "ext3" | "ext4" | "xfs" | "btrfs" | "vfat" | "ntfs" | "exfat" | "fuse"
    )
}

#[cfg(target_os = "linux")]
fn is_accessible(mount_point: &str) -> bool {
    // Basic accessibility check - can we read the directory?
    std::fs::read_dir(mount_point).is_ok()
}

/// Get system information for MyPC panel
#[tauri::command]
pub fn get_system_info() -> SystemInfo {
    SystemInfo {
        os_name: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        family: std::env::consts::FAMILY.to_string(),
    }
}

#[derive(Serialize)]
pub struct SystemInfo {
    pub os_name: String,
    pub arch: String,
    pub family: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_list_roots() {
        let roots = list_roots();
        // Should have at least one root (/ on Unix, C:\ on Windows typically)
        assert!(!roots.is_empty());

        // Each root should have a label and path
        for root in &roots {
            assert!(!root.label.is_empty());
            assert!(!root.path.is_empty());
        }
    }

    #[test]
    fn test_expand_known_folder() {
        // Test home directory expansion
        let home = expand_known_folder("%HOME%");
        assert!(home.is_some());

        // Unknown token should return None
        let unknown = expand_known_folder("%UNKNOWN%");
        assert!(unknown.is_none());
    }
}

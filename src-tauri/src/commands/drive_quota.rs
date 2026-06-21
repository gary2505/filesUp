// src-tauri/src/commands/drive_quota.rs
// Get drive capacity and calculate Recycle Bin quota (Windows only)

use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
pub struct DriveQuotaInfo {
    pub drive_path: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub quota_bytes: u64,      // 5% of total capacity (Windows only)
    pub quota_percent: f64,    // Always 0.05 (5%) for Windows
    pub is_windows: bool,
}

/// Get drive capacity and calculate Recycle Bin quota
/// Windows: Returns 5% of drive capacity as quota
/// macOS/Linux: Returns 0 (no quota limit)
#[tauri::command]
pub async fn get_drive_quota(file_path: String) -> Result<DriveQuotaInfo, String> {
    println!("[Rust drive_quota] Getting quota for: {}", file_path);
    
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        use std::ffi::OsStr;
        use winapi::um::fileapi::GetDiskFreeSpaceExW;
        
        // Extract drive letter from path (e.g., "C:\folder\file.txt" → "C:\")
        let drive_path = extract_drive_path(&file_path);
        println!("[Rust drive_quota] Extracted drive path: {}", drive_path);
        
        // Convert to wide string for Windows API
        let wide_path: Vec<u16> = OsStr::new(&drive_path)
            .encode_wide()
            .chain(Some(0))
            .collect();
        
        let mut free_bytes_available: u64 = 0;
        let mut total_bytes: u64 = 0;
        let mut free_bytes_total: u64 = 0;
        
        unsafe {
            let result = GetDiskFreeSpaceExW(
                wide_path.as_ptr(),
                &mut free_bytes_available as *mut u64 as *mut _,
                &mut total_bytes as *mut u64 as *mut _,
                &mut free_bytes_total as *mut u64 as *mut _,
            );
            
            if result == 0 {
                let err = std::io::Error::last_os_error();
                println!("[Rust drive_quota] ❌ Failed to get disk space: {}", err);
                return Err(format!("Failed to get disk space: {}", err));
            }
        }
        
        // Windows default: 5% of total capacity
        let quota_percent = 0.05;
        let quota_bytes = (total_bytes as f64 * quota_percent) as u64;
        
        println!("[Rust drive_quota] ✅ Drive {} - Total: {} GB, Quota: {} GB ({}%)", 
            drive_path,
            total_bytes / (1024 * 1024 * 1024),
            quota_bytes / (1024 * 1024 * 1024),
            (quota_percent * 100.0)
        );
        
        Ok(DriveQuotaInfo {
            drive_path,
            total_bytes,
            available_bytes: free_bytes_available,
            quota_bytes,
            quota_percent,
            is_windows: true,
        })
    }
    
    #[cfg(not(target_os = "windows"))]
    {
        // macOS/Linux: No quota, return 0
        println!("[Rust drive_quota] Non-Windows OS detected, no quota limit");
        Ok(DriveQuotaInfo {
            drive_path: "/".to_string(),
            total_bytes: 0,
            available_bytes: 0,
            quota_bytes: 0,  // No limit
            quota_percent: 0.0,
            is_windows: false,
        })
    }
}

/// Extract drive letter from a Windows path
/// Examples:
/// "C:\Users\file.txt" → "C:\"
/// "D:\folder\" → "D:\"
/// "\\\network\share\file" → "\\\network\share\"
#[cfg(target_os = "windows")]
fn extract_drive_path(path: &str) -> String {
    let path_obj = Path::new(path);
    
    // Try to get the prefix (drive letter or UNC path)
    if let Some(prefix) = path_obj.components().next() {
        use std::path::Component;
        match prefix {
            Component::Prefix(prefix_component) => {
                // This handles both drive letters (C:) and UNC paths (\\server\share)
                let prefix_str = prefix_component.as_os_str().to_string_lossy();
                // Ensure it ends with backslash
                if prefix_str.ends_with('\\') {
                    prefix_str.to_string()
                } else {
                    format!("{}\\", prefix_str)
                }
            }
            _ => {
                // Fallback to C:\ if can't determine
                println!("[Rust drive_quota] ⚠️ Could not extract drive prefix, defaulting to C:\\");
                "C:\\".to_string()
            }
        }
    } else {
        // No components found, default to C:\
        println!("[Rust drive_quota] ⚠️ No path components found, defaulting to C:\\");
        "C:\\".to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    
    #[test]
    #[cfg(target_os = "windows")]
    fn test_extract_drive_path() {
        assert_eq!(extract_drive_path("C:\\Users\\file.txt"), "C:\\");
        assert_eq!(extract_drive_path("D:\\folder\\subfolder\\"), "D:\\");
        assert_eq!(extract_drive_path("E:\\"), "E:\\");
    }
}


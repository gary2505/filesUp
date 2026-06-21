// Enhanced Rust command for folder renaming
// Based on best practices: atomic, secure, cross-platform

use serde::{Deserialize, Serialize};
use crate::commands::name_policy::ensure_portable_name;
use std::{
    fs, io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Debug, Serialize, Deserialize)]
pub struct RenameResult {
    pub success: bool,
    pub message: String,
    pub old_path: String,
    pub new_path: String,
}

#[tauri::command]
pub fn rename_folder(
    from: String,
    new_name: String,
    overwrite: Option<bool>,
) -> Result<RenameResult, String> {
    let overwrite = overwrite.unwrap_or(false);
    let from_path = PathBuf::from(&from);

    // 1) Pre-checks
    if !from_path.exists() {
        return Err("Source folder not found".into());
    }
    let meta = fs::metadata(&from_path).map_err(io_to_msg)?;
    if !meta.is_dir() {
        return Err("Source path is not a directory".into());
    }

    // 2) Validate the *name*, not a path
    let validated_name = match ensure_portable_name(&new_name) {
        Ok(name) => name,
        Err(err) => {
            return Ok(RenameResult {
                success: false,
                message: err.message().to_string(),
                old_path: from,
                new_path: String::new(),
            });
        }
    };

    // 3) Ensure same parent (rename, not move)
    let parent = match from_path.parent() {
        Some(p) => p,
        None => {
            return Ok(RenameResult {
                success: false,
                message: "Cannot rename root item.".into(),
                old_path: from,
                new_path: String::new(),
            });
        }
    };
    let to_path = parent.join(&validated_name);

    // Prevent no-op (same exact path)
    if same_path(&from_path, &to_path) {
        return Ok(RenameResult {
            success: true,
            message: "No changes needed".to_string(),
            old_path: from.clone(),
            new_path: to_path.to_string_lossy().to_string(),
        });
    }

    // Disallow overwrite unless opted in
    if to_path.exists() && !overwrite {
        return Ok(RenameResult {
            success: false,
            message: "Target already exists".into(),
            old_path: from.clone(),
            new_path: to_path.to_string_lossy().to_string(),
        });
    }

    // 4) Windows case-only rename workaround
    #[cfg(target_os = "windows")]
    {
        let from_name = from_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        let case_only = from_name.eq_ignore_ascii_case(&validated_name) && from_name != validated_name;

        if case_only {
            // rename -> temp -> final
            let tmp = parent.join(format!(
                ".renaming-{}",
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::rename(&from_path, &tmp).map_err(io_to_msg)?;
            let final_res = fs::rename(&tmp, &to_path);
            if let Err(e) = final_res {
                // try to rollback
                let _ = fs::rename(&tmp, &from_path);
                return Ok(RenameResult {
                    success: false,
                    message: io_to_msg(e),
                    old_path: from,
                    new_path: String::new(),
                });
            }
            return Ok(RenameResult {
                success: true,
                message: format!("Folder renamed from '{}' to '{}'", from_name, validated_name),
                old_path: from,
                new_path: to_path.to_string_lossy().to_string(),
            });
        }
    }

    // 5) Simple atomic rename
    match fs::rename(&from_path, &to_path) {
        Ok(_) => {}
        Err(e) => {
            use io::ErrorKind::*;
            let msg = match e.kind() {
                NotFound => "Source not found",
                PermissionDenied => "Permission denied",
                AlreadyExists => "Target already exists",
                InvalidInput => "Invalid input",
                _ => "I/O error during rename",
            };
            return Ok(RenameResult {
                success: false,
                message: msg.into(),
                old_path: from,
                new_path: to_path.to_string_lossy().to_string(),
            });
        }
    }

    let old_name = from_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("unknown");
    Ok(RenameResult {
        success: true,
        message: format!("Folder renamed from '{}' to '{}'", old_name, validated_name),
        old_path: from,
        new_path: to_path.to_string_lossy().to_string(),
    })
}

fn io_to_msg(e: io::Error) -> String {
    use io::ErrorKind::*;
    match e.kind() {
        NotFound => "Source not found".into(),
        PermissionDenied => "Permission denied".into(),
        AlreadyExists => "Target already exists".into(),
        InvalidInput => "Invalid input".into(),
        _ => format!("IO error: {}", e),
    }
}

#[cfg(not(target_os = "windows"))]
fn same_path(a: &Path, b: &Path) -> bool {
    a == b
}

#[cfg(target_os = "windows")]
fn same_path(a: &Path, b: &Path) -> bool {
    // Windows is usually case-insensitive; approximate by lowercase compare
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

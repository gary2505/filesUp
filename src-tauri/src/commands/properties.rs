use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Debug, Serialize, Deserialize)]
pub struct FileProperties {
    pub size: u64,
    pub created: Option<i64>,
    pub modified: Option<i64>,
    pub accessed: Option<i64>,
    #[serde(rename = "isReadonly")]
    pub is_readonly: bool,
    #[serde(rename = "isHidden")]
    pub is_hidden: bool,
    #[serde(rename = "isSystem")]
    pub is_system: bool,
}

#[tauri::command]
pub fn get_file_properties(path: String) -> Result<FileProperties, String> {
    let path_buf = Path::new(&path);
    
    if !path_buf.exists() {
        return Err(format!("Path does not exist: {}", path));
    }

    let metadata = fs::metadata(path_buf)
        .map_err(|e| format!("Failed to get metadata: {}", e))?;

    let size = metadata.len();

    // Get timestamps (platform-specific)
    let created = metadata.created().ok().and_then(|t| {
        t.duration_since(std::time::UNIX_EPOCH)
            .ok()
            .map(|d| d.as_millis() as i64)
    });

    let modified = metadata.modified().ok().and_then(|t| {
        t.duration_since(std::time::UNIX_EPOCH)
            .ok()
            .map(|d| d.as_millis() as i64)
    });

    let accessed = metadata.accessed().ok().and_then(|t| {
        t.duration_since(std::time::UNIX_EPOCH)
            .ok()
            .map(|d| d.as_millis() as i64)
    });

    // Get attributes (platform-specific)
    #[cfg(windows)]
    let (is_readonly, is_hidden, is_system) = {
        use std::os::windows::fs::MetadataExt;
        let attrs = metadata.file_attributes();
        const FILE_ATTRIBUTE_READONLY: u32 = 0x1;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
        
        (
            (attrs & FILE_ATTRIBUTE_READONLY) != 0,
            (attrs & FILE_ATTRIBUTE_HIDDEN) != 0,
            (attrs & FILE_ATTRIBUTE_SYSTEM) != 0,
        )
    };

    #[cfg(not(windows))]
    let (is_readonly, is_hidden, is_system) = {
        use std::os::unix::fs::PermissionsExt;
        let is_readonly = metadata.permissions().readonly();
        let is_hidden = path_buf
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n.starts_with('.'))
            .unwrap_or(false);
        (is_readonly, is_hidden, false)
    };

    Ok(FileProperties {
        size,
        created,
        modified,
        accessed,
        is_readonly,
        is_hidden,
        is_system,
    })
}

/// Read a file and return its contents as a base64-encoded string.
/// CRITICAL: Returns String (base64) NOT Vec<u8>.
///   Vec<u8> serialises as a JSON number array [12,34,...] which is enormous for large PDFs
///   and causes "Unexpected end of JSON input" when Tauri falls back to postMessage IPC.
///   Base64 string is ~33% larger but serialises cleanly over any IPC transport.
#[tauri::command]
pub async fn read_file_bytes(path: String) -> Result<String, String> {
    use base64::Engine as _;
    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|e| format!("read_file_bytes failed: {e}"))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
}


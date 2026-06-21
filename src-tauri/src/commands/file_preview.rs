// src-tauri/src/commands/file_preview.rs
use std::fs;
use std::io::{BufReader, Read};
use std::path::Path;
use std::time::SystemTime;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use tauri::{command, AppHandle};

#[derive(serde::Serialize)]
pub struct FileInfo {
    pub size: u64,
}

#[derive(serde::Serialize)]
pub struct FileMetadata {
    pub size: u64,
    pub modified: Option<String>,
    pub created: Option<String>,
    pub dpi: Option<f64>,
}

#[derive(serde::Serialize)]
pub struct DirectoryItem {
    pub name: String,
    pub path: String,
    pub is_directory: bool,
    pub size: Option<u64>,
}

#[command]
pub async fn read_text_file(path: String) -> Result<String, String> {
    // Use tokio for async I/O to avoid blocking
    tokio::fs::read_to_string(&path)
        .await
        .map_err(|e| e.to_string())
}

/// Read entire file and return as base64-encoded string.
/// Used by docx-preview and other binary file viewers in the frontend.
#[command]
pub async fn read_file_bytes_base64(path: String) -> Result<String, String> {
    let bytes = tokio::fs::read(&path).await.map_err(|e| e.to_string())?;
    Ok(STANDARD.encode(&bytes))
}

#[command]
pub async fn read_text_slice(path: String, max_bytes: usize) -> Result<String, String> {
    let f = fs::File::open(&path).map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(f);
    let mut buf = vec![0u8; max_bytes];
    let n = reader.read(&mut buf).map_err(|e| e.to_string())?;
    // naive UTF-8 fallback: replace invalids
    let s = String::from_utf8_lossy(&buf[..n]).to_string();
    Ok(s)
}

#[command]
pub async fn get_file_info(path: String) -> Result<FileInfo, String> {
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    Ok(FileInfo { size: meta.len() })
}

fn system_time_to_iso(time: SystemTime) -> String {
    let datetime: chrono::DateTime<chrono::Utc> = time.into();
    datetime.to_rfc3339()
}

/// Read DPI from JPEG JFIF APP0 segment if present.
fn read_jpeg_dpi(path: &str) -> Option<f64> {
    let bytes = fs::read(path).ok()?;
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return None;
    }

    let mut i = 2usize;
    while i + 4 <= bytes.len() {
        if bytes[i] != 0xFF {
            i += 1;
            continue;
        }
        let marker = bytes[i + 1];
        if marker == 0xD9 || marker == 0xDA {
            break;
        }
        if i + 4 > bytes.len() {
            break;
        }
        let seg_len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
        if seg_len < 2 || i + 2 + seg_len > bytes.len() {
            break;
        }

        if marker == 0xE0 {
            let start = i + 4;
            let end = i + 2 + seg_len;
            let seg = &bytes[start..end];
            if seg.len() >= 14 && &seg[0..5] == b"JFIF\0" {
                let units = seg[7];
                let x_density = u16::from_be_bytes([seg[8], seg[9]]) as f64;
                let y_density = u16::from_be_bytes([seg[10], seg[11]]) as f64;
                let base = if y_density > 0.0 { (x_density + y_density) / 2.0 } else { x_density };
                return match units {
                    1 => Some(base),
                    2 => Some(base * 2.54),
                    _ => None,
                };
            }
        }

        i += 2 + seg_len;
    }
    None
}

/// Read DPI from PNG pHYs chunk if present and unit is meter.
fn read_png_dpi(path: &str) -> Option<f64> {
    const PNG_SIG: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
    let bytes = fs::read(path).ok()?;
    if bytes.len() < 8 || &bytes[0..8] != PNG_SIG {
        return None;
    }

    let mut i = 8usize;
    while i + 12 <= bytes.len() {
        let len = u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]) as usize;
        let ctype = &bytes[i + 4..i + 8];
        let data_start = i + 8;
        let data_end = data_start + len;
        let crc_end = data_end + 4;
        if crc_end > bytes.len() {
            break;
        }

        if ctype == b"pHYs" && len == 9 {
            let x_ppm = u32::from_be_bytes([
                bytes[data_start],
                bytes[data_start + 1],
                bytes[data_start + 2],
                bytes[data_start + 3],
            ]) as f64;
            let y_ppm = u32::from_be_bytes([
                bytes[data_start + 4],
                bytes[data_start + 5],
                bytes[data_start + 6],
                bytes[data_start + 7],
            ]) as f64;
            let unit = bytes[data_start + 8];
            if unit == 1 {
                let ppm = if y_ppm > 0.0 { (x_ppm + y_ppm) / 2.0 } else { x_ppm };
                return Some(ppm * 0.0254);
            }
            return None;
        }

        i = crc_end;
    }

    None
}

fn read_image_dpi(path: &str) -> Option<f64> {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        return read_jpeg_dpi(path);
    }
    if lower.ends_with(".png") {
        return read_png_dpi(path);
    }
    None
}

#[command]
pub async fn get_file_metadata(path: String) -> Result<FileMetadata, String> {
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    
    let modified = meta.modified().ok().map(system_time_to_iso);
    let created = meta.created().ok().map(system_time_to_iso);
    
    Ok(FileMetadata {
        size: meta.len(),
        modified,
        created,
        dpi: read_image_dpi(&path),
    })
}

#[command]
pub async fn read_directory(path: String) -> Result<Vec<DirectoryItem>, String> {
    let dir_path = Path::new(&path);

    if !dir_path.exists() {
        return Err(format!("Directory does not exist: {}", path));
    }

    if !dir_path.is_dir() {
        return Err(format!("Path is not a directory: {}", path));
    }

    let entries = fs::read_dir(dir_path).map_err(|e| e.to_string())?;
    let mut items = Vec::new();

    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Unknown")
            .to_string();

        let is_directory = path.is_dir();
        let size = if is_directory {
            None
        } else {
            path.metadata().ok().map(|m| m.len())
        };

        items.push(DirectoryItem {
            name,
            path: path.to_string_lossy().to_string(),
            is_directory,
            size,
        });
    }

    // Sort: directories first, then by name
    items.sort_by(|a, b| match (a.is_directory, b.is_directory) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });

    Ok(items)
}

#[command]
pub async fn write_text_file(path: String, contents: String) -> Result<(), String> {
    // Ensure parent directory exists
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    
    fs::write(&path, contents).map_err(|e| e.to_string())
}

#[command]
pub async fn get_app_data_dir(_app: AppHandle) -> Result<String, String> {
    dirs::config_dir()
        .map(|mut p| { p.push("filesUP"); p })
        .ok_or_else(|| "Cannot resolve config dir".to_string())
        .map(|p| p.to_string_lossy().to_string())
}

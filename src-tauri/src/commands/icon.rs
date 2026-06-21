/*
 * ====================================================================
 * FilesUP - OS Native Icon Commands
 * ====================================================================
 *
 * PURPOSE: Get native operating system icons for files and extensions
 * USED BY: IconService frontend (Phase 4 - OS native icons)
 *
 * TRIGGER: Frontend calls get_os_icon(path_or_ext, size)
 *
 * EVENT FLOW:
 * 1. Frontend requests icon for file path or extension
 * 2. Windows: Use Shell32 SHGetFileInfo API
 * 3. macOS: Use NSWorkspace/UTType (future)
 * 4. Linux: Use MIME type icon lookup (future)
 * 5. Return base64-encoded PNG image
 *
 * PLATFORMS:
 * - Windows: ✅ Implemented (Shell32 API)
 * - macOS: ⏳ Placeholder (needs Objective-C/Swift)
 * - Linux: ⏳ Placeholder (needs freedesktop.org lookup)
 *
 * STATUS: ✅ Windows Complete, Other platforms placeholder
 * ====================================================================
 */

use base64::{engine::general_purpose, Engine as _};

/// Get OS-native icon for a file path or extension
/// Returns base64-encoded PNG data URI
#[tauri::command]
pub async fn get_os_icon(path_or_ext: String, size: u32) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        get_windows_icon(path_or_ext, size).await
    }

    #[cfg(target_os = "macos")]
    {
        get_macos_icon(path_or_ext, size).await
    }

    #[cfg(target_os = "linux")]
    {
        get_linux_icon(path_or_ext, size).await
    }
}

// ============================================================================
// WINDOWS IMPLEMENTATION
// ============================================================================

#[cfg(target_os = "windows")]
async fn get_windows_icon(path_or_ext: String, size: u32) -> Result<String, String> {
    use std::mem::size_of;
    use winapi::um::shellapi::{
        SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON, SHGFI_SMALLICON,
        SHGFI_USEFILEATTRIBUTES,
    };
    use winapi::um::wingdi::DeleteObject;
    use winapi::um::winuser::{DestroyIcon, GetIconInfo, ICONINFO};

    use winapi::um::winnt::FILE_ATTRIBUTE_NORMAL;

    // Determine icon size flag
    let size_flag = if size >= 32 {
        SHGFI_LARGEICON
    } else {
        SHGFI_SMALLICON
    };

    // Try multiple strategies to get the icon
    let paths_to_try = if path_or_ext.contains('\\') || path_or_ext.contains('/') {
        // Full path provided - try both path and extension with multiple variations
        let ext = std::path::Path::new(&path_or_ext)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("");

        // Get just the filename for additional attempts
        let filename = std::path::Path::new(&path_or_ext)
            .file_name()
            .and_then(|f| f.to_str())
            .unwrap_or("");

        vec![
            path_or_ext.clone(),     // 1. Full path
            format!(".{}", ext),     // 2. Extension only (.pdf)
            format!("file.{}", ext), // 3. Generic filename (file.pdf)
            format!("test.{}", ext), // 4. Alternative filename (test.pdf)
            filename.to_string(),    // 5. Just filename
        ]
    } else if path_or_ext.starts_with('.') {
        // Extension provided (e.g., ".txt")
        vec![
            path_or_ext.clone(),
            format!("file{}", path_or_ext),
            format!("test{}", path_or_ext),
        ]
    } else {
        // Filename or extension without dot
        vec![path_or_ext.clone()]
    };

    let mut hicon = std::ptr::null_mut();
    let mut last_error = String::new();

    for (idx, path_attempt) in paths_to_try.iter().enumerate() {
        let wide_path: Vec<u16> = path_attempt
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let mut shfi: SHFILEINFOW = unsafe { std::mem::zeroed() };

        // Get file icon using Shell32 API with FILE_ATTRIBUTE_NORMAL
        let result = unsafe {
            SHGetFileInfoW(
                wide_path.as_ptr(),
                FILE_ATTRIBUTE_NORMAL,
                &mut shfi,
                size_of::<SHFILEINFOW>() as u32,
                SHGFI_ICON | SHGFI_USEFILEATTRIBUTES | size_flag,
            )
        };

        if result != 0 && !shfi.hIcon.is_null() {
            hicon = shfi.hIcon;
            break;
        } else {
            last_error = format!("Attempt {}: Failed for '{}'", idx + 1, path_attempt);
        }
    }

    if hicon.is_null() {
        return Err(format!(
            "Could not get icon for: {} (last attempt: {})",
            path_or_ext, last_error
        ));
    }

    // Get icon info to extract bitmap
    let mut icon_info: ICONINFO = unsafe { std::mem::zeroed() };
    let info_result = unsafe { GetIconInfo(hicon, &mut icon_info) };

    if info_result == 0 {
        unsafe { DestroyIcon(hicon) };
        return Err("Failed to get icon info".to_string());
    }

    // Convert HBITMAP to PNG bytes
    let png_bytes = match bitmap_to_png(icon_info.hbmColor, size) {
        Ok(bytes) => bytes,
        Err(e) => {
            unsafe {
                DeleteObject(icon_info.hbmColor as *mut _);
                DeleteObject(icon_info.hbmMask as *mut _);
                DestroyIcon(hicon);
            }
            return Err(e);
        }
    };

    // Clean up
    unsafe {
        DeleteObject(icon_info.hbmColor as *mut _);
        DeleteObject(icon_info.hbmMask as *mut _);
        DestroyIcon(hicon);
    }

    // Encode as base64 data URI
    let base64_data = general_purpose::STANDARD.encode(&png_bytes);
    Ok(format!("data:image/png;base64,{}", base64_data))
}

#[cfg(target_os = "windows")]
fn bitmap_to_png(hbitmap: winapi::shared::windef::HBITMAP, _size: u32) -> Result<Vec<u8>, String> {
    use std::mem::size_of;
    use std::ptr::null_mut;
    use winapi::um::wingdi::{
        CreateCompatibleDC, DeleteDC, GetDIBits, GetObjectW, BITMAP, BITMAPINFO, BITMAPINFOHEADER,
        BI_RGB, DIB_RGB_COLORS,
    };

    if hbitmap.is_null() {
        return Err("Bitmap handle is null".to_string());
    }

    // Get bitmap information
    let mut bm: BITMAP = unsafe { std::mem::zeroed() };
    let result = unsafe {
        GetObjectW(
            hbitmap as *mut _,
            size_of::<BITMAP>() as i32,
            &mut bm as *mut _ as *mut _,
        )
    };

    if result == 0 {
        return Err("Failed to get bitmap object".to_string());
    }

    let width = bm.bmWidth;
    let height = bm.bmHeight;

    // Create device context
    let hdc = unsafe { CreateCompatibleDC(null_mut()) };
    if hdc.is_null() {
        return Err("Failed to create device context".to_string());
    }

    // Prepare bitmap info
    let mut bmi: BITMAPINFO = unsafe { std::mem::zeroed() };
    bmi.bmiHeader.biSize = size_of::<BITMAPINFOHEADER>() as u32;
    bmi.bmiHeader.biWidth = width;
    bmi.bmiHeader.biHeight = -height; // Negative for top-down DIB
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32; // RGBA
    bmi.bmiHeader.biCompression = BI_RGB;

    // Allocate buffer for pixel data
    let buffer_size = (width * height * 4) as usize;
    let mut buffer: Vec<u8> = vec![0; buffer_size];

    // Get bitmap bits
    let result = unsafe {
        GetDIBits(
            hdc,
            hbitmap,
            0,
            height as u32,
            buffer.as_mut_ptr() as *mut _,
            &mut bmi,
            DIB_RGB_COLORS,
        )
    };

    unsafe { DeleteDC(hdc) };

    if result == 0 {
        return Err("Failed to get bitmap bits".to_string());
    }

    // Convert BGRA to RGBA
    for i in (0..buffer.len()).step_by(4) {
        buffer.swap(i, i + 2); // Swap B and R
    }

    // Encode as PNG using image crate
    let img = match image::RgbaImage::from_raw(width as u32, height as u32, buffer) {
        Some(img) => img,
        None => return Err("Failed to create image from raw data".to_string()),
    };

    let mut png_bytes = Vec::new();
    let encoder = image::codecs::png::PngEncoder::new(&mut png_bytes);

    match img.write_with_encoder(encoder) {
        Ok(_) => Ok(png_bytes),
        Err(e) => Err(format!("Failed to encode PNG: {}", e)),
    }
}

// ============================================================================
// macOS IMPLEMENTATION (Placeholder)
// ============================================================================

#[cfg(target_os = "macos")]
async fn get_macos_icon(_path_or_ext: String, _size: u32) -> Result<String, String> {
    // TODO: Implement using NSWorkspace or UTType
    // This requires Objective-C/Swift bridge
    Err("macOS icon support not yet implemented".to_string())
}

// ============================================================================
// LINUX IMPLEMENTATION (Placeholder)
// ============================================================================

#[cfg(target_os = "linux")]
async fn get_linux_icon(_path_or_ext: String, _size: u32) -> Result<String, String> {
    // TODO: Implement using freedesktop.org MIME type icon lookup
    // Look in /usr/share/icons or ~/.local/share/icons
    Err("Linux icon support not yet implemented".to_string())
}

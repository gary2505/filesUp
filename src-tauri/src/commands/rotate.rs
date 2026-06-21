// ============================================================
// FILE: src-tauri/src/commands/rotate.rs
// USED BY: src-tauri/src/lib.rs (invoke_handler), P3Preview.svelte
// PURPOSE: Rotate an image file (90°/180°/270° CW).
//          Backs up original to .filesUp-tmp/crop/ before overwriting (same dir as crop).
//          JPEG: re-encoded at quality 95 (no lossless-JPEG lib available).
//          PNG/WebP/BMP/TIFF/GIF: fully lossless re-encode.
//          Animated GIF/WebP: rejected (same as crop).
// CRITICAL:
//   - Always write to .filesup_tmp first, then atomic replace
//   - Check free disk space before backup (warn but don't block)
//   - Animated GIF/WebP: return error "animated_not_supported"
// ============================================================

use std::{
    fs,
    io::BufWriter,
    path::{Path, PathBuf},
};
use image::{DynamicImage, ImageFormat, imageops};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

// ── Request / Response ────────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct RotateRequest {
    /// Absolute path to the image file.
    pub path: String,
    /// Clockwise degrees: 90 | 180 | 270.  -90 is normalised to 270.
    pub degrees: i32,
}

#[derive(Debug, Serialize)]
pub struct RotateResult {
    /// Path of the saved output file (same as input for overwrite).
    pub output_path: String,
    /// Path of the backup file created before overwrite (empty if skipped).
    pub backup_path: String,
    /// "no_space_for_backup" | "animated_not_supported" | ""
    pub warning: String,
}

// ── Shared helpers (mirrored from crop.rs) ────────────────────────────────────

/// Detect animated GIF (multiple frames) or animated WebP.
fn is_animated(path: &Path) -> bool {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if ext == "gif" {
        if let Ok(data) = fs::read(path) {
            let frame_count = data.windows(1).filter(|w| w[0] == 0x2C).count();
            return frame_count > 1;
        }
    }
    if ext == "webp" {
        if let Ok(data) = fs::read(path) {
            return data.windows(4).any(|w| w == b"ANIM");
        }
    }
    false
}

/// Free bytes on the disk containing `path`.
/// Uses Windows API directly to avoid the slow sysinfo disk enumeration.
#[cfg(windows)]
fn free_bytes_for(path: &Path) -> u64 {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            directory: *const u16,
            free_bytes_available: *mut u64,
            total_bytes: *mut u64,
            total_free_bytes: *mut u64,
        ) -> i32;
    }
    let root = path
        .components()
        .next()
        .map(|c| { let mut p = PathBuf::from(c.as_os_str()); p.push(""); p })
        .unwrap_or_else(|| PathBuf::from(".\\"));
    let wide: Vec<u16> = root.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let mut free_bytes: u64 = 0;
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut free_bytes, std::ptr::null_mut(), std::ptr::null_mut()) };
    if ok == 0 { 0 } else { free_bytes }
}

#[cfg(not(windows))]
fn free_bytes_for(path: &Path) -> u64 {
    use sysinfo::{DiskExt, System, SystemExt};
    let mut sys = System::new();
    sys.refresh_disks_list();
    sys.refresh_disks();
    let path_str = path.to_string_lossy().to_uppercase();
    for disk in sys.disks() {
        let mount = disk.mount_point().to_string_lossy().to_uppercase();
        if path_str.starts_with(&mount) {
            return disk.available_space();
        }
    }
    0
}

/// Find or create `.filesUp-tmp/crop` backup directory on the same volume root.
fn ensure_rotate_backup_dir(file_path: &Path) -> std::io::Result<PathBuf> {
    let root = file_path
        .components()
        .next()
        .map(|c| PathBuf::from(c.as_os_str()))
        .unwrap_or_else(|| PathBuf::from("."));
    // Reuse the same directory as crop backups for consistency
    let backup_dir = root.join(".filesUp-tmp").join("crop");
    fs::create_dir_all(&backup_dir)?;
    #[cfg(windows)]
    {
        let tmp_dir = root.join(".filesUp-tmp");
        let _ = std::process::Command::new("attrib")
            .args(["+H", &tmp_dir.to_string_lossy()])
            .output();
    }
    Ok(backup_dir)
}

/// Copy file to backup dir as `<stem>.<timestamp>.<ext>`, write sidecar JSON.
fn backup_original(file_path: &Path) -> std::io::Result<PathBuf> {
    let backup_dir = ensure_rotate_backup_dir(file_path)?;
    let stem = file_path.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
    let ext  = file_path.extension().and_then(|s| s.to_str()).unwrap_or("dat");
    let ts   = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
    let backup_name = format!("{}.{}.{}", stem, ts, ext);
    let backup_path = backup_dir.join(&backup_name);
    fs::copy(file_path, &backup_path)?;
    // Sidecar JSON
    let sidecar = backup_dir.join(format!("{}.{}.meta.json", stem, ts));
    let meta = serde_json::json!({
        "original_path": file_path.to_string_lossy(),
        "backup_path":   backup_path.to_string_lossy(),
        "timestamp":     chrono::Local::now().to_rfc3339(),
        "app": "filesUp",
        "operation": "rotate"
    });
    let _ = fs::write(&sidecar, meta.to_string());
    Ok(backup_path)
}

/// Map file extension → ImageFormat.
fn format_for_ext(ext: &str) -> Option<ImageFormat> {
    match ext.to_lowercase().as_str() {
        "jpg" | "jpeg" => Some(ImageFormat::Jpeg),
        "png"          => Some(ImageFormat::Png),
        "webp"         => Some(ImageFormat::WebP),
        "bmp"          => Some(ImageFormat::Bmp),
        "tiff" | "tif" => Some(ImageFormat::Tiff),
        "gif"          => Some(ImageFormat::Gif),
        _              => None,
    }
}

/// Normalise degrees to one of 90 | 180 | 270.  Returns Err for 0 / invalid.
fn normalise_degrees(deg: i32) -> Result<u32, String> {
    let d = ((deg % 360) + 360) % 360;  // wrap to 0-359
    match d {
        90  => Ok(90),
        180 => Ok(180),
        270 => Ok(270),
        0   => Err("degrees_zero: nothing to rotate".into()),
        _   => Err(format!("degrees_invalid: {} is not 90/180/270", deg)),
    }
}

// ── Main command ──────────────────────────────────────────────────────────────

#[tauri::command]
pub fn rotate_image(_app: AppHandle, req: RotateRequest) -> Result<RotateResult, String> {
    let src = PathBuf::from(&req.path);

    if !src.exists() {
        return Err(format!("File not found: {}", req.path));
    }

    // Reject animated images
    if is_animated(&src) {
        return Err("animated_not_supported".into());
    }

    let degrees = normalise_degrees(req.degrees)?;

    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let fmt = format_for_ext(&ext).ok_or_else(|| format!("unsupported_format: .{}", ext))?;

    // Load the image (EXIF orientation is NOT applied by the image crate, which is
    // correct here — we want the raw pixel data so our explicit rotation is correct).
    let img = image::open(&src).map_err(|e| format!("load_failed: {}", e))?;

    // Apply rotation (all operate on RGBA internally, result is DynamicImage)
    let rotated: DynamicImage = match degrees {
        90  => DynamicImage::ImageRgba8(imageops::rotate90(&img)),
        180 => DynamicImage::ImageRgba8(imageops::rotate180(&img)),
        270 => DynamicImage::ImageRgba8(imageops::rotate270(&img)),
        _   => unreachable!(),
    };

    let file_size = src.metadata().map(|m| m.len()).unwrap_or(0);
    let mut backup_path = String::new();
    let mut warning = String::new();

    // Backup original if there is enough free space
    let free = free_bytes_for(&src);
    if free > file_size + 1024 * 1024 {
        match backup_original(&src) {
            Ok(bp) => backup_path = bp.to_string_lossy().into_owned(),
            Err(e) => warning = format!("backup_failed: {}", e),
        }
    } else {
        warning = "no_space_for_backup".into();
    }

    // Atomic write: → .filesup_tmp → rename to src
    let tmp_path = src.with_extension("filesup_tmp");
    {
        let file = fs::File::create(&tmp_path)
            .map_err(|e| format!("write_failed: {}", e))?;
        let mut writer = BufWriter::new(file);
        match fmt {
            ImageFormat::Jpeg => {
                // Re-encode at quality 95 — EXIF orientation tag is dropped, which
                // is correct (the pixels are now physically rotated).
                let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(
                    &mut writer,
                    95,
                );
                encoder
                    .encode_image(&rotated)
                    .map_err(|e| format!("encode_failed: {}", e))?;
            }
            _ => {
                rotated
                    .write_to(&mut writer, fmt)
                    .map_err(|e| format!("encode_failed: {}", e))?;
            }
        }
    }
    fs::rename(&tmp_path, &src).map_err(|e| format!("rename_failed: {}", e))?;

    Ok(RotateResult {
        output_path: src.to_string_lossy().into_owned(),
        backup_path,
        warning,
    })
}

// ── TransformRequest / transform_image ──────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct TransformRequest {
    /// Absolute path to the image file.
    pub path: String,
    /// Clockwise degrees to bake in: 0 | 90 | 180 | 270.
    pub rotate_degrees: i32,
    /// Fine straighten angle in degrees: -45.0 .. +45.0.
    pub straighten_degrees: f32,
    pub flip_h: bool,
    pub flip_v: bool,
}

/// Apply all transforms (flip H/V, 90°/180°/270° CW, fine straighten) atomically.
/// Backup logic: replace the existing backup if the source has changed since last session.
#[tauri::command]
pub fn transform_image(_app: AppHandle, req: TransformRequest) -> Result<RotateResult, String> {
    use imageproc::geometric_transformations::{rotate_about_center, Interpolation};
    use image::Rgba;

    let src = PathBuf::from(&req.path);
    if !src.exists() {
        return Err(format!("File not found: {}", req.path));
    }
    if is_animated(&src) {
        return Err("animated_not_supported".into());
    }

    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let fmt = format_for_ext(&ext).ok_or_else(|| format!("unsupported_format: .{}", ext))?;

    // ── 1. Load ───────────────────────────────────────────────────────────────
    let img = image::open(&src).map_err(|e| format!("load_failed: {}", e))?;
    let mut rgba = img.into_rgba8();

    // ── 2. Flip ───────────────────────────────────────────────────────────────
    if req.flip_h { imageops::flip_horizontal_in_place(&mut rgba); }
    if req.flip_v { imageops::flip_vertical_in_place(&mut rgba); }

    // ── 3. 90°/180°/270° rotation ─────────────────────────────────────────────
    let degrees_cw = ((req.rotate_degrees % 360) + 360) % 360;
    let rotated_rgba = match degrees_cw {
        90  => imageops::rotate90(&rgba),
        180 => imageops::rotate180(&rgba),
        270 => imageops::rotate270(&rgba),
        _   => rgba,
    };

    // ── 4. Straighten (arbitrary angle via imageproc) ─────────────────────────
    let final_img: DynamicImage = if req.straighten_degrees.abs() > 0.001 {
        let angle_rad = req.straighten_degrees.to_radians();
        // rotate_about_center expects CCW radians; our convention is CCW too
        // (positive straighten = rotate left to correct CW lean)
        let default_pixel = Rgba([0u8, 0u8, 0u8, 0u8]);
        let straight = rotate_about_center(&rotated_rgba, -angle_rad, Interpolation::Bilinear, default_pixel);
        DynamicImage::ImageRgba8(straight)
    } else {
        DynamicImage::ImageRgba8(rotated_rgba)
    };

    // ── 5. Backup ─────────────────────────────────────────────────────────────
    let file_size = src.metadata().map(|m| m.len()).unwrap_or(0);
    let mut backup_path = String::new();
    let mut warning = String::new();

    let free = free_bytes_for(&src);
    if free > file_size + 1024 * 1024 {
        // Check if there is already a valid backup we can reuse.
        // We always create a fresh backup here; the caller holds undo info.
        match backup_original(&src) {
            Ok(bp)  => backup_path = bp.to_string_lossy().into_owned(),
            Err(e)  => warning = format!("backup_failed: {}", e),
        }
    } else {
        warning = "no_space_for_backup".into();
    }

    // ── 6. Atomic write ────────────────────────────────────────────────────────
    let tmp_path = src.with_extension("filesup_tmp");
    {
        let file = fs::File::create(&tmp_path).map_err(|e| format!("write_failed: {}", e))?;
        let mut writer = BufWriter::new(file);
        match fmt {
            ImageFormat::Jpeg => {
                let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut writer, 95);
                encoder.encode_image(&final_img).map_err(|e| format!("encode_failed: {}", e))?;
            }
            _ => {
                final_img.write_to(&mut writer, fmt).map_err(|e| format!("encode_failed: {}", e))?;
            }
        }
    }
    fs::rename(&tmp_path, &src).map_err(|e| format!("rename_failed: {}", e))?;

    Ok(RotateResult {
        output_path: src.to_string_lossy().into_owned(),
        backup_path,
        warning,
    })
}

// ── Undo command ──────────────────────────────────────────────────────────────

/// Restore original file from backup (identical to crop_undo).
#[tauri::command]
pub fn rotate_undo(original_path: String, backup_path: String) -> Result<(), String> {
    let src  = PathBuf::from(&original_path);
    let bak  = PathBuf::from(&backup_path);

    if !bak.exists() {
        return Err(format!("Backup not found: {}", backup_path));
    }

    let tmp = src.with_extension("filesup_tmp");
    fs::copy(&bak, &tmp).map_err(|e| format!("restore_copy_failed: {}", e))?;
    fs::rename(&tmp, &src).map_err(|e| format!("restore_rename_failed: {}", e))?;

    Ok(())
}

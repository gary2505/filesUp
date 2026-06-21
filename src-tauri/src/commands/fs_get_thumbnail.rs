use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use image::GenericImageView;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Manager};
use thiserror::Error;

// 🔥 Day 6-7: Windows thumbnail cache integration
use crate::commands::thumbnail_cache;

// 🔥 Day 9: Thread pool for CPU-intensive thumbnail generation
use once_cell::sync::Lazy;
use threadpool::ThreadPool;
use tokio::sync::oneshot;

/// Global thread pool for thumbnail generation (16 workers)
/// Keeps thumbnail generation off the Tokio runtime to prevent IPC slowdown
static THUMB_POOL: Lazy<ThreadPool> = Lazy::new(|| ThreadPool::new(16));

#[derive(Debug, Error, Serialize)]
pub enum ThumbnailError {
    #[error("File not found: {0}")]
    FileNotFound(String),

    #[error("Unsupported file format: {0}")]
    UnsupportedFormat(String),

    #[error("Image processing error: {0}")]
    ImageError(String),

    #[error("IO error: {0}")]
    IoError(String),

    #[error("Cache error: {0}")]
    CacheError(String),

    #[error("File is too large: {size} bytes (max: {max} bytes)")]
    FileTooLarge { size: u64, max: u64 },
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ThumbnailResult {
    pub cached_path: String,
    pub base64_png: String,
    pub width: u32,
    pub height: u32,
    pub is_video: bool,
}

#[derive(Debug, Deserialize)]
pub struct ThumbnailOptions {
    #[serde(default = "default_max_side")]
    pub max_side: u32,

    #[serde(default = "default_timeout_ms")]
    #[allow(dead_code)] // TODO: Implement timeout functionality in Phase 2
    pub timeout_ms: u64,
}

fn default_max_side() -> u32 {
    256
}
fn default_timeout_ms() -> u64 {
    5000
}

// Supported image formats (same as plan)
const SUPPORTED_IMAGE_FORMATS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "tiff", "tif", "pnm", "pbm", "pgm", "ppm",
    "tga", "dds", "hdr",
];

// Max file size for processing (50MB)
const MAX_FILE_SIZE: u64 = 50 * 1024 * 1024;
// TIFF files are often much larger; allow higher ceiling for fallback preview generation.
const MAX_TIFF_FILE_SIZE: u64 = 512 * 1024 * 1024;

fn max_file_size_for(path: &Path) -> u64 {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if ext == "tiff" || ext == "tif" {
        MAX_TIFF_FILE_SIZE
    } else {
        MAX_FILE_SIZE
    }
}

impl Default for ThumbnailOptions {
    fn default() -> Self {
        Self {
            max_side: default_max_side(),
            timeout_ms: default_timeout_ms(),
        }
    }
}

/// Generate cache key from file path, modification time, size, and thumbnail options
fn generate_cache_key(
    path: &Path,
    metadata: &fs::Metadata,
    max_side: u32,
) -> Result<String, ThumbnailError> {
    let mtime = metadata
        .modified()
        .map_err(|e| ThumbnailError::IoError(format!("Failed to get mtime: {}", e)))?
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_err(|e| ThumbnailError::IoError(format!("Invalid mtime: {}", e)))?
        .as_secs();

    let size = metadata.len();
    let path_str = path.to_string_lossy();

    // Create content for hashing: path + mtime + size + max_side
    let content = format!("{}:{}:{}:{}", path_str, mtime, size, max_side);

    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    let hash = hasher.finalize();

    Ok(hex::encode(hash))
}

/// Get or create the thumbnail cache directory
fn get_cache_dir(app_handle: &AppHandle) -> Result<PathBuf, ThumbnailError> {
    let app_dir = app_handle
        .path()
        .app_cache_dir()
        .map_err(|e| ThumbnailError::CacheError(format!("Failed to get app cache dir: {}", e)))?;

    let cache_dir = app_dir.join("thumbnails");

    if !cache_dir.exists() {
        fs::create_dir_all(&cache_dir).map_err(|e| {
            ThumbnailError::CacheError(format!("Failed to create cache dir: {}", e))
        })?;
    }

    Ok(cache_dir)
}

/// Check if file format is supported for thumbnailing
fn is_supported_format(path: &Path) -> bool {
    if let Some(ext) = path.extension() {
        if let Some(ext_str) = ext.to_str() {
            return SUPPORTED_IMAGE_FORMATS.contains(&ext_str.to_lowercase().as_str());
        }
    }
    false
}

/// Calculate adaptive timeout based on file size
/// - Small files (< 1MB): 1 second
/// - Medium files (1-5MB): 2 seconds
/// - Big files (5-20MB): 5 seconds
/// - Huge files (> 20MB): 10 seconds
fn get_adaptive_timeout(file_size: u64) -> Duration {
    match file_size {
        0..=1_048_575 => Duration::from_secs(1),           // < 1MB
        1_048_576..=5_242_879 => Duration::from_secs(2),   // 1-5MB
        5_242_880..=20_971_519 => Duration::from_secs(5),  // 5-20MB
        _ => Duration::from_secs(10),                       // > 20MB
    }
}

/// Generate thumbnail for image file
fn generate_image_thumbnail(
    image_path: &Path,
    max_side: u32,
) -> Result<image::DynamicImage, ThumbnailError> {
    // Check file size first
    let metadata = fs::metadata(image_path)
        .map_err(|e| ThumbnailError::IoError(format!("Failed to read metadata: {}", e)))?;

    let max_allowed = max_file_size_for(image_path);
    if metadata.len() > max_allowed {
        return Err(ThumbnailError::FileTooLarge {
            size: metadata.len(),
            max: max_allowed,
        });
    }

    // Load and decode image
    let img = image::open(image_path)
        .map_err(|e| ThumbnailError::ImageError(format!("Failed to open image: {}", e)))?;

    // Calculate thumbnail dimensions while preserving aspect ratio
    let (orig_width, orig_height) = img.dimensions();
    let (thumb_width, thumb_height) = if orig_width > orig_height {
        let height = (max_side * orig_height) / orig_width;
        (max_side, height.max(1))
    } else {
        let width = (max_side * orig_width) / orig_height;
        (width.max(1), max_side)
    };

    // Resize using fast Triangle filter (Lanczos3 is 3-5x slower)
    let thumbnail = img.resize(
        thumb_width,
        thumb_height,
        image::imageops::FilterType::Triangle,
    );

    Ok(thumbnail)
}

/// Save thumbnail as PNG and encode as base64
fn save_and_encode_thumbnail(
    thumbnail: &image::DynamicImage,
    cache_path: &Path,
) -> Result<String, ThumbnailError> {
    // Save as PNG to cache
    thumbnail
        .save(cache_path)
        .map_err(|e| ThumbnailError::ImageError(format!("Failed to save thumbnail: {}", e)))?;

    // Read back and encode as base64
    let png_data = fs::read(cache_path)
        .map_err(|e| ThumbnailError::IoError(format!("Failed to read cached thumbnail: {}", e)))?;

    Ok(BASE64.encode(&png_data))
}

/// Main thumbnail generation command
/// 🔥 Day 9: Now uses dedicated thread pool to avoid blocking Tokio runtime
#[tauri::command]
pub async fn fs_get_thumbnail(
    app_handle: AppHandle,
    path: String,
    max_side: Option<u32>,
) -> Result<ThumbnailResult, ThumbnailError> {
    // 🔇 Silenced: Called with path log (too noisy)
    // Only log errors to keep console clean

    let opts = ThumbnailOptions {
        max_side: max_side.unwrap_or(default_max_side()),
        timeout_ms: default_timeout_ms(),
    };
    let file_path = Path::new(&path);

    // Validate file exists
    if !file_path.exists() {
        // Keep error logs for debugging
        eprintln!("❌ [fs_get_thumbnail] File not found: {}", path);
        return Err(ThumbnailError::FileNotFound(path));
    }

    // Check if format is supported
    if !is_supported_format(file_path) {
        let ext = file_path
            .extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or("unknown")
            .to_string();
        // 🔇 Silenced: Unsupported format is expected for folders/unknown files (too noisy)
        return Err(ThumbnailError::UnsupportedFormat(ext));
    }

    // 🔇 Silenced: Processing supported file log (too noisy)

    // Get file metadata
    let metadata = fs::metadata(file_path)
        .map_err(|e| ThumbnailError::IoError(format!("Failed to read file metadata: {}", e)))?;

    // Generate cache key
    let cache_key = generate_cache_key(file_path, &metadata, opts.max_side)?;

    // Get cache directory and build cache path
    let cache_dir = get_cache_dir(&app_handle)?;
    let cache_path = cache_dir.join(format!("{}.png", cache_key));

    // 🚀 SUPER FAST PATH: Try Windows thumbnail cache first (Day 6-7)
    // This is instant (<10ms) if Windows has already cached the thumbnail
    #[cfg(target_os = "windows")]
    {
        match thumbnail_cache::get_windows_thumbnail(&path, opts.max_side).await {
            Ok(thumb_bytes) => {
                // Got thumbnail from Windows cache! Save to our cache too for consistency
                if let Err(e) = fs::write(&cache_path, &thumb_bytes) {
                    // Log but don't fail - we have the thumbnail
                    if cfg!(debug_assertions) {
                        eprintln!(
                            "⚠️ [fs_get_thumbnail] Failed to save Windows thumb to cache: {}",
                            e
                        );
                    }
                }

                // Return the thumbnail immediately
                let base64_png = BASE64.encode(&thumb_bytes);

                // Try to get dimensions (fallback to 256 if we can't read)
                let (width, height) = match image::load_from_memory(&thumb_bytes) {
                    Ok(img) => img.dimensions(),
                    Err(_) => (256, 256), // Default assumption
                };

                return Ok(ThumbnailResult {
                    cached_path: cache_path.to_string_lossy().to_string(),
                    base64_png,
                    width,
                    height,
                    is_video: false,
                });
            }
            Err(_) => {
                // Windows cache miss, continue to our app cache check
                // (This is expected for many file types, not an error)
            }
        }
    }

    // ✅ FAST PATH: Check if cached thumbnail exists in our app cache
    if cache_path.exists() {
        // 🔇 Silenced: Using cached thumbnail log (too noisy)
        // Return existing cached thumbnail immediately
        let png_data = fs::read(&cache_path).map_err(|e| {
            ThumbnailError::IoError(format!("Failed to read cached thumbnail: {}", e))
        })?;
        let base64_png = BASE64.encode(&png_data);

        let cached_img = image::open(&cache_path).map_err(|e| {
            ThumbnailError::ImageError(format!("Failed to read cached image dimensions: {}", e))
        })?;
        let (width, height) = cached_img.dimensions();

        return Ok(ThumbnailResult {
            cached_path: cache_path.to_string_lossy().to_string(),
            base64_png,
            width,
            height,
            is_video: false,
        });
    }

    // 🔥 SLOW PATH: Generate on thread pool (non-blocking)
    // Clone values for moving into thread pool closure
    let path_clone = path.clone();
    let cache_path_clone = cache_path.clone();

    // Create channel for result
    let (tx, rx) = oneshot::channel();

    // Dispatch to thread pool (keeps Tokio runtime free for IPC)
    THUMB_POOL.execute(move || {
        let result = generate_thumbnail_sync(&path_clone, opts.max_side, &cache_path_clone);
        let _ = tx.send(result); // Ignore send errors (channel might be dropped due to timeout)
    });

    // ⏱️ Wait with adaptive timeout based on file size
    let adaptive_timeout = get_adaptive_timeout(metadata.len());
    match tokio::time::timeout(adaptive_timeout, rx).await {
        Ok(Ok(Ok(thumbnail_result))) => {
            // Success!
            Ok(thumbnail_result)
        }
        Ok(Ok(Err(e))) => {
            // Thread pool returned error
            if cfg!(debug_assertions) {
                eprintln!(
                    "⚠️ [fs_get_thumbnail] Generation failed for {}: {}",
                    path, e
                );
            }
            Err(e)
        }
        Ok(Err(_)) => {
            // Channel error (unlikely)
            eprintln!("❌ [fs_get_thumbnail] Channel error for: {}", path);
            Err(ThumbnailError::ImageError(
                "Internal communication error".into(),
            ))
        }
        Err(_) => {
            // Timeout (image too large or corrupted)
            let timeout_secs = adaptive_timeout.as_secs();
            if cfg!(debug_assertions) {
                eprintln!("⏱️ [fs_get_thumbnail] Timeout ({}s) for: {}", timeout_secs, path);
            }
            Err(ThumbnailError::ImageError(
                format!("Thumbnail generation timeout ({}s)", timeout_secs).into(),
            ))
        }
    }
}

/// Synchronous thumbnail generation (runs on thread pool)
/// Combines all CPU-intensive work into one blocking function
fn generate_thumbnail_sync(
    path: &str,
    max_side: u32,
    cache_path: &Path,
) -> Result<ThumbnailResult, ThumbnailError> {
    let file_path = Path::new(path);

    // Generate thumbnail
    let thumbnail = generate_image_thumbnail(file_path, max_side)?;

    // Save to cache
    let base64_png = save_and_encode_thumbnail(&thumbnail, cache_path)?;

    // Get dimensions
    let (width, height) = thumbnail.dimensions();

    Ok(ThumbnailResult {
        cached_path: cache_path.to_string_lossy().to_string(),
        base64_png,
        width,
        height,
        is_video: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_supported_format() {
        assert!(is_supported_format(Path::new("test.jpg")));
        assert!(is_supported_format(Path::new("test.png")));
        assert!(is_supported_format(Path::new("test.gif")));
        assert!(is_supported_format(Path::new("Test.JPEG")));
        assert!(!is_supported_format(Path::new("test.txt")));
        assert!(!is_supported_format(Path::new("test")));
    }

    #[test]
    fn test_cache_key_generation() {
        // This would require a real file, so we'll test the logic
        let metadata = fs::metadata(".").unwrap(); // Use current dir for testing
        let result = generate_cache_key(Path::new("test.jpg"), &metadata, 256);
        assert!(result.is_ok());
        assert_eq!(result.unwrap().len(), 64); // SHA256 hex string length
    }
}

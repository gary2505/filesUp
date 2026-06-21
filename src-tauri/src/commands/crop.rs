// ============================================================
// FILE: src-tauri/src/commands/crop.rs
// USED BY: src-tauri/src/lib.rs (invoke_handler), P3Preview.svelte
// PURPOSE: Crop an image file at natural-pixel coordinates.
//          Backs up original to .filesUp-tmp/crop/ before overwriting.
//          Supports: png, jpg/jpeg, webp, bmp, tiff, gif (static only).
// CRITICAL:
//   - Always write to .filesup_tmp first, then atomic replace
//   - Check free disk space before backup (warn but don't block)
//   - Animated GIF/WebP: return error code, not panic
// ============================================================

use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
    io::Write,
    fs::OpenOptions,
    path::{Path, PathBuf},
    thread,
    time::Duration,
    time::Instant,
};
use image::{DynamicImage, ImageEncoder, ImageFormat};
use image::codecs::png::{CompressionType as PngCompressionType, FilterType as PngFilterType, PngEncoder};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

const TX_RETRY_MAX: u8 = 3;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum CropTxState {
    Started,
    BackupMoved,
    TempWritten,
    ReadyToCommit,
    Committed,
    RolledBack,
    RecoveryPending,
    Recovered,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct CropTxTimings {
    journal_create_ms: u128,
    backup_move_ms: u128,
    decode_ms: u128,
    crop_ms: u128,
    encode_ms: u128,
    replace_ms: u128,
    rollback_ms: u128,
    recover_ms: u128,
    total_ms: u128,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CropTransaction {
    txid: String,
    original_path: String,
    backup_path: String,
    temp_path: String,
    started_at: String,
    state: CropTxState,
    source_mtime_ms: Option<u128>,
    source_size: u64,
    crop_rect: (u32, u32, u32, u32),
    output_format: String,
    error_code: Option<String>,
    error_message: Option<String>,
    ready_to_commit: bool,
    retry_count: u8,
    timings: CropTxTimings,
}

struct FileLockGuard {
    path: PathBuf,
}

impl Drop for FileLockGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

#[derive(Debug, Deserialize)]
pub struct CropRequest {
    pub path: String,
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
    /// "overwrite" | "copy" — default is "copy"
    pub mode: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct CropResult {
    /// Path of the saved output file
    pub output_path: String,
    /// Path of backup file (empty if not created)
    pub backup_path: String,
    /// Warning: no_space_for_backup | animated_not_supported | locked | ""
    pub warning: String,
}

#[derive(Debug, Serialize, Clone)]
pub struct CropJobResultEvent {
    pub job_id: String,
    pub ok: bool,
    pub result: Option<CropResult>,
    pub error: Option<String>,
}

/// Detect animated GIF (multiple frames) or animated WebP.
fn is_animated(path: &Path) -> bool {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if ext == "gif" {
        // Check if GIF has more than one frame by counting frame headers
        if let Ok(data) = fs::read(path) {
            // Each GIF frame starts with 0x2C (Image Descriptor)
            let frame_count = data.windows(1).filter(|w| w[0] == 0x2C).count();
            return frame_count > 1;
        }
    }
    if ext == "webp" {
        if let Ok(data) = fs::read(path) {
            // ANIM chunk signature in WebP
            return data.windows(4).any(|w| w == b"ANIM");
        }
    }
    false
}

/// Find or create `.filesUp-tmp/crop` on the same volume as the file.
fn ensure_crop_backup_dir(file_path: &Path) -> std::io::Result<PathBuf> {
    // Use the volume root of the file
    let root = file_path
        .components()
        .next()
        .map(|c| PathBuf::from(c.as_os_str()))
        .unwrap_or_else(|| PathBuf::from("."));
    let backup_dir = root.join(".filesUp-tmp").join("crop");
    fs::create_dir_all(&backup_dir)?;
    // Make folder hidden on Windows
    #[cfg(windows)]
    {
        let tmp_dir = root.join(".filesUp-tmp");
        let _ = std::process::Command::new("attrib")
            .args(["+H", &tmp_dir.to_string_lossy()])
            .output();
    }
    Ok(backup_dir)
}

fn file_mtime_ms(meta: &fs::Metadata) -> Option<u128> {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
}

fn path_hash(s: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    s.hash(&mut hasher);
    hasher.finish()
}

fn tx_now_id() -> String {
    chrono::Local::now().format("%Y%m%d_%H%M%S_%3f").to_string()
}

fn journal_path_for(backup_dir: &Path, txid: &str) -> PathBuf {
    backup_dir.join(format!("{}.json", txid))
}

fn lock_path_for(backup_dir: &Path, original: &Path) -> PathBuf {
    let key = path_hash(&original.to_string_lossy());
    backup_dir.join(format!("crop_{:x}.lock", key))
}

fn write_journal(path: &Path, tx: &CropTransaction) -> Result<(), String> {
    let mut file = fs::File::create(path).map_err(|e| format!("journal_create_failed: {}", e))?;
    let data = serde_json::to_vec(tx).map_err(|e| format!("journal_serialize_failed: {}", e))?;
    file.write_all(&data).map_err(|e| format!("journal_write_failed: {}", e))?;
    file.sync_all().map_err(|e| format!("journal_sync_failed: {}", e))?;
    Ok(())
}

fn update_tx_state(
    tx: &mut CropTransaction,
    journal_path: &Path,
    state: CropTxState,
    error_code: Option<&str>,
    error_message: Option<String>,
) -> Result<(), String> {
    tx.state = state;
    tx.error_code = error_code.map(|s| s.to_string());
    tx.error_message = error_message;
    write_journal(journal_path, tx)
}

fn acquire_file_lock(lock_path: &Path) -> Result<FileLockGuard, String> {
    OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(lock_path)
        .map_err(|e| format!("locked: {}", e))?;
    Ok(FileLockGuard { path: lock_path.to_path_buf() })
}

fn bounded_rollback_restore(backup_path: &Path, original_path: &Path) -> (bool, u128, u8) {
    let t0 = Instant::now();
    let mut tries: u8 = 0;
    while tries < TX_RETRY_MAX {
        tries += 1;
        if fs::rename(backup_path, original_path).is_ok() {
            return (true, t0.elapsed().as_millis(), tries);
        }
        thread::sleep(Duration::from_millis(40));
    }
    (false, t0.elapsed().as_millis(), tries)
}

fn rollback_if_needed(tx: &mut CropTransaction, journal_path: &Path) {
    let backup = PathBuf::from(&tx.backup_path);
    let original = PathBuf::from(&tx.original_path);
    if !backup.exists() {
        let _ = update_tx_state(tx, journal_path, CropTxState::RecoveryPending, Some("backup_missing"), Some("backup file missing during rollback".to_string()));
        return;
    }
    let (ok, ms, tries) = bounded_rollback_restore(&backup, &original);
    tx.timings.rollback_ms = ms;
    tx.retry_count = tries;
    if ok {
        let _ = update_tx_state(tx, journal_path, CropTxState::RolledBack, None, None);
    } else {
        let _ = update_tx_state(tx, journal_path, CropTxState::RecoveryPending, Some("rollback_failed"), Some("bounded retry exhausted".to_string()));
    }
}

fn should_recover_state(state: &CropTxState) -> bool {
    matches!(
        state,
        CropTxState::Started
            | CropTxState::BackupMoved
            | CropTxState::TempWritten
            | CropTxState::ReadyToCommit
            | CropTxState::RecoveryPending
    )
}

fn crop_recovery_dirs() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        let mut dirs = Vec::new();
        for d in b'A'..=b'Z' {
            let root = format!("{}:\\", d as char);
            let dir = PathBuf::from(root).join(".filesUp-tmp").join("crop");
            if dir.exists() {
                dirs.push(dir);
            }
        }
        dirs
    }
    #[cfg(not(windows))]
    {
        let mut dirs = Vec::new();
        let local = PathBuf::from(".filesUp-tmp").join("crop");
        if local.exists() {
            dirs.push(local);
        }
        dirs
    }
}

pub fn recover_crop_transactions_startup() {
    for dir in crop_recovery_dirs() {
        if let Ok(entries) = fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|e| e.to_str()) == Some("lock") {
                    let _ = fs::remove_file(&p);
                    continue;
                }
                if p.extension().and_then(|e| e.to_str()) != Some("json") {
                    continue;
                }
                let t0 = Instant::now();
                let content = match fs::read_to_string(&p) {
                    Ok(c) => c,
                    Err(_) => continue,
                };
                let mut tx: CropTransaction = match serde_json::from_str(&content) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                if !should_recover_state(&tx.state) {
                    continue;
                }

                let original = PathBuf::from(&tx.original_path);
                let backup = PathBuf::from(&tx.backup_path);
                let temp = PathBuf::from(&tx.temp_path);

                let recovered = if original.exists() {
                    true
                } else if backup.exists() {
                    fs::rename(&backup, &original).is_ok()
                } else if temp.exists() {
                    // Idempotent and safe fallback: keep original name present if possible by committing temp.
                    fs::rename(&temp, &original).is_ok()
                } else {
                    false
                };

                tx.timings.recover_ms = t0.elapsed().as_millis();
                if recovered {
                    let _ = update_tx_state(&mut tx, &p, CropTxState::Recovered, None, None);
                    log::info!("[crop_recover] recovered txid={} original={}", tx.txid, tx.original_path);
                } else {
                    let _ = update_tx_state(
                        &mut tx,
                        &p,
                        CropTxState::Failed,
                        Some("recover_failed"),
                        Some("unable to restore original path from backup/temp".to_string()),
                    );
                    log::error!("[crop_recover] failed txid={} original={}", tx.txid, tx.original_path);
                }
            }
        }
    }
}

/// Map file extension to image::ImageFormat.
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

fn write_cropped_image(path: &Path, cropped: &DynamicImage, fmt: ImageFormat) -> Result<(), String> {
    let mut out = fs::File::create(path)
        .map_err(|e| format!("locked: {}", e))?;

    if matches!(fmt, ImageFormat::Png) {
        // Faster PNG path for crop overwrite responsiveness.
        let rgba = cropped.to_rgba8();
        let encoder = PngEncoder::new_with_quality(
            std::io::BufWriter::new(&mut out),
            PngCompressionType::Fast,
            PngFilterType::NoFilter,
        );
        encoder
            .write_image(
                rgba.as_raw(),
                rgba.width(),
                rgba.height(),
                image::ExtendedColorType::Rgba8,
            )
            .map_err(|e| format!("encode_failed: {}", e))?;
    } else {
        cropped
            .write_to(&mut std::io::BufWriter::new(&mut out), fmt)
            .map_err(|e| format!("encode_failed: {}", e))?;
    }

    Ok(())
}

#[tauri::command]
pub async fn crop_image(_app: AppHandle, req: CropRequest) -> Result<CropResult, String> {
    tauri::async_runtime::spawn_blocking(move || crop_image_blocking(req))
        .await
        .map_err(|e| format!("crop_task_join_failed: {}", e))?
}

/// Start crop as async background job and emit a single completion event.
/// Event name: fu:crop:result:{job_id}
#[tauri::command]
pub async fn crop_image_start(app: AppHandle, req: CropRequest, job_id: String) -> Result<(), String> {
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let event_name = format!("fu:crop:result:{}", job_id);
        let payload = match tauri::async_runtime::spawn_blocking(move || crop_image_blocking(req)).await {
            Ok(Ok(result)) => CropJobResultEvent {
                job_id: job_id.clone(),
                ok: true,
                result: Some(result),
                error: None,
            },
            Ok(Err(error)) => CropJobResultEvent {
                job_id: job_id.clone(),
                ok: false,
                result: None,
                error: Some(error),
            },
            Err(join_error) => CropJobResultEvent {
                job_id: job_id.clone(),
                ok: false,
                result: None,
                error: Some(format!("crop_task_join_failed: {}", join_error)),
            },
        };

        let _ = app_handle.emit(&event_name, payload);
    });

    Ok(())
}

fn crop_image_blocking(req: CropRequest) -> Result<CropResult, String> {
    let t_total = Instant::now();
    let src = PathBuf::from(&req.path);

    if !src.exists() {
        return Err(format!("File not found: {}", req.path));
    }

    // Reject animated images
    if is_animated(&src) {
        return Err("animated_not_supported".into());
    }

    let mode = req.mode.as_deref().unwrap_or("copy");
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let fmt = format_for_ext(&ext).unwrap_or(ImageFormat::Png);

    let src_meta = src.metadata().map_err(|e| format!("metadata_failed: {}", e))?;
    let src_size = src_meta.len();
    let src_mtime = file_mtime_ms(&src_meta);

    let warning = String::new();

    if mode == "overwrite" {
        let backup_dir = ensure_crop_backup_dir(&src).map_err(|e| format!("backup_dir_failed: {}", e))?;
        let lock_path = lock_path_for(&backup_dir, &src);
        let _lock = acquire_file_lock(&lock_path)?;

        let txid = tx_now_id();
        let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
        let backup_name = format!("{}.{}.{}", stem, txid, ext);
        let backup = backup_dir.join(backup_name);
        let temp = backup_dir.join(format!("{}.{}.{}.tmp", stem, txid, ext));
        let journal_path = journal_path_for(&backup_dir, &txid);

        let mut tx = CropTransaction {
            txid: txid.clone(),
            original_path: src.to_string_lossy().into_owned(),
            backup_path: backup.to_string_lossy().into_owned(),
            temp_path: temp.to_string_lossy().into_owned(),
            started_at: chrono::Local::now().to_rfc3339(),
            state: CropTxState::Started,
            source_mtime_ms: src_mtime,
            source_size: src_size,
            crop_rect: (req.x, req.y, req.w, req.h),
            output_format: ext.clone(),
            error_code: None,
            error_message: None,
            ready_to_commit: false,
            retry_count: 0,
            timings: CropTxTimings::default(),
        };

        let t_journal = Instant::now();
        write_journal(&journal_path, &tx)?;
        tx.timings.journal_create_ms = t_journal.elapsed().as_millis();

        // Fingerprint check before first destructive step.
        let pre_move_meta = src.metadata().map_err(|e| format!("metadata_recheck_failed: {}", e))?;
        let pre_move_size = pre_move_meta.len();
        let pre_move_mtime = file_mtime_ms(&pre_move_meta);
        if pre_move_size != tx.source_size || pre_move_mtime != tx.source_mtime_ms {
            let _ = update_tx_state(
                &mut tx,
                &journal_path,
                CropTxState::Failed,
                Some("fingerprint_mismatch"),
                Some("source changed before destructive step".to_string()),
            );
            return Err("fingerprint_mismatch".into());
        }

        let t_backup = Instant::now();
        fs::rename(&src, &backup).map_err(|e| {
            let _ = update_tx_state(
                &mut tx,
                &journal_path,
                CropTxState::Failed,
                Some("backup_move_failed"),
                Some(format!("{}", e)),
            );
            format!("backup_move_failed: {}", e)
        })?;
        tx.timings.backup_move_ms = t_backup.elapsed().as_millis();
        update_tx_state(&mut tx, &journal_path, CropTxState::BackupMoved, None, None)?;
        let backup_path = backup.to_string_lossy().into_owned();

        let t_decode = Instant::now();
        let img = image::open(&backup).map_err(|e| {
            update_tx_state(
                &mut tx,
                &journal_path,
                CropTxState::RecoveryPending,
                Some("load_failed"),
                Some(format!("{}", e)),
            ).ok();
            rollback_if_needed(&mut tx, &journal_path);
            format!("load_failed: {}", e)
        })?;
        tx.timings.decode_ms = t_decode.elapsed().as_millis();
        let (iw, ih) = (img.width(), img.height());
        let x = req.x.min(iw.saturating_sub(1));
        let y = req.y.min(ih.saturating_sub(1));
        let w = req.w.min(iw - x).max(1);
        let h = req.h.min(ih - y).max(1);

        let t_crop = Instant::now();
        let cropped: DynamicImage = img.crop_imm(x, y, w, h);
        tx.timings.crop_ms = t_crop.elapsed().as_millis();

        let t_encode = Instant::now();
        if let Err(e) = write_cropped_image(&temp, &cropped, fmt) {
            update_tx_state(
                &mut tx,
                &journal_path,
                CropTxState::RecoveryPending,
                Some("encode_failed"),
                Some(e.clone()),
            ).ok();
            rollback_if_needed(&mut tx, &journal_path);
            return Err(e);
        }
        tx.timings.encode_ms = t_encode.elapsed().as_millis();
        update_tx_state(&mut tx, &journal_path, CropTxState::TempWritten, None, None)?;

        tx.ready_to_commit = true;
        update_tx_state(&mut tx, &journal_path, CropTxState::ReadyToCommit, None, None)?;

        let t_replace = Instant::now();
        if let Err(e) = fs::rename(&temp, &src) {
            update_tx_state(
                &mut tx,
                &journal_path,
                CropTxState::RecoveryPending,
                Some("replace_failed"),
                Some(format!("{}", e)),
            ).ok();
            rollback_if_needed(&mut tx, &journal_path);
            return Err(format!("replace_failed: {}", e));
        }
        tx.timings.replace_ms = t_replace.elapsed().as_millis();

        tx.timings.total_ms = t_total.elapsed().as_millis();
        update_tx_state(&mut tx, &journal_path, CropTxState::Committed, None, None)?;

        // Sidecar JSON kept for undo mapping/audit.
        let sidecar = backup_dir.join(format!("{}.{}.meta.json", stem, txid));
        let meta = serde_json::json!({
            "original_path": src.to_string_lossy(),
            "backup_path":   backup.to_string_lossy(),
            "timestamp":     chrono::Local::now().to_rfc3339(),
            "app": "filesUp",
            "txid": txid,
        });
        let _ = fs::write(&sidecar, meta.to_string());

        log::info!(
            "[crop_image][tx] txid={} path={} fmt={:?} journal_create_ms={} backup_move_ms={} decode_ms={} crop_ms={} encode_ms={} replace_ms={} total_ms={} dims={}x{}",
            tx.txid,
            src.to_string_lossy(),
            fmt,
            tx.timings.journal_create_ms,
            tx.timings.backup_move_ms,
            tx.timings.decode_ms,
            tx.timings.crop_ms,
            tx.timings.encode_ms,
            tx.timings.replace_ms,
            tx.timings.total_ms,
            w,
            h
        );

        Ok(CropResult {
            output_path: src.to_string_lossy().into_owned(),
            backup_path,
            warning,
        })
    } else {
        let t_decode = Instant::now();
        let img = image::open(&src).map_err(|e| format!("load_failed: {}", e))?;
        let decode_ms = t_decode.elapsed().as_millis();
        let (iw, ih) = (img.width(), img.height());
        let x = req.x.min(iw.saturating_sub(1));
        let y = req.y.min(ih.saturating_sub(1));
        let w = req.w.min(iw - x).max(1);
        let h = req.h.min(ih - y).max(1);
        let t_crop = Instant::now();
        let cropped: DynamicImage = img.crop_imm(x, y, w, h);
        let crop_ms = t_crop.elapsed().as_millis();

        // Save As copy: generate a new filename next to original
        let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
        let parent = src.parent().unwrap_or(Path::new("."));
        let copy_name = format!("{}_cropped.{}", stem, ext);
        let copy_path = parent.join(&copy_name);

        // Find a unique name if copy already exists
        let copy_path = if copy_path.exists() {
            let ts = chrono::Local::now().format("%H%M%S").to_string();
            parent.join(format!("{}_cropped_{}.{}", stem, ts, ext))
        } else {
            copy_path
        };

        let t_encode = Instant::now();
        write_cropped_image(&copy_path, &cropped, fmt)?;
        let encode_ms = t_encode.elapsed().as_millis();

        log::info!(
            "[crop_image] copy path={} fmt={:?} decode_ms={} crop_ms={} encode_ms={} total_ms={} dims={}x{}",
            copy_path.to_string_lossy(),
            fmt,
            decode_ms,
            crop_ms,
            encode_ms,
            t_total.elapsed().as_millis(),
            w,
            h
        );

        Ok(CropResult {
            output_path: copy_path.to_string_lossy().into_owned(),
            backup_path: String::new(),
            warning,
        })
    }
}

/// Undo a crop overwrite: restore from backup via atomic replace.
#[tauri::command]
pub async fn crop_undo(original_path: String, backup_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || crop_undo_blocking(original_path, backup_path))
        .await
        .map_err(|e| format!("crop_undo_task_join_failed: {}", e))?
}

fn crop_undo_blocking(original_path: String, backup_path: String) -> Result<(), String> {
    let orig = PathBuf::from(&original_path);
    let bak  = PathBuf::from(&backup_path);

    if !bak.exists() {
        return Err("backup_not_found".into());
    }

    // Write backup to tmp first, then replace
    let ext = orig.extension().and_then(|e| e.to_str()).unwrap_or("dat");
    let tmp = orig.with_extension(format!("{}.undo_tmp", ext));
    fs::copy(&bak, &tmp).map_err(|e| format!("copy_failed: {}", e))?;
    fs::rename(&tmp, &orig).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("replace_failed: {}", e)
    })?;

    // Remove backup after successful undo
    let _ = fs::remove_file(&bak);
    // Remove sidecar
    let sidecar = bak.with_extension("meta.json");
    let _ = fs::remove_file(&sidecar);

    Ok(())
}

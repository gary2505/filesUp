// ============================================================
// FILE: src-tauri/src/commands/resize.rs
// USED BY: src/lib/P3/Preview/resize.svelte
// PURPOSE: Resize an image and save to destination path.
// NOTE: DPI argument is accepted for compatibility with frontend flow.
// ============================================================

use image::{imageops::FilterType, ImageFormat};
use printpdf::{PdfDocument, Mm, Op, PdfPage, RawImage, RawImageData, RawImageFormat, XObjectTransform, PdfSaveOptions};
use crate::debug::debug_bundle;
use std::{
    fs,
    io::BufWriter,
    path::{Path, PathBuf},
    time::Instant,
};

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in bytes {
        crc ^= b as u32;
        for _ in 0..8 {
            crc = if (crc & 1) != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

fn write_jpeg_dpi(dest: &Path, dpi: u32) -> Result<(), String> {
    let mut bytes = fs::read(dest).map_err(|e| format!("read_jpeg_failed: {}", e))?;
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return Ok(());
    }

    let d = dpi.min(u16::MAX as u32) as u16;
    let dbe = d.to_be_bytes();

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
        let seg_len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
        if seg_len < 2 || i + 2 + seg_len > bytes.len() {
            break;
        }
        if marker == 0xE0 {
            let start = i + 4;
            let end = i + 2 + seg_len;
            let seg = &mut bytes[start..end];
            if seg.len() >= 14 && &seg[0..5] == b"JFIF\0" {
                seg[7] = 1; // dots per inch
                seg[8] = dbe[0];
                seg[9] = dbe[1];
                seg[10] = dbe[0];
                seg[11] = dbe[1];
                fs::write(dest, &bytes).map_err(|e| format!("write_jpeg_failed: {}", e))?;
                return Ok(());
            }
        }
        i += 2 + seg_len;
    }

    // No APP0/JFIF found: inject one right after SOI
    let mut jfif = vec![
        0xFF, 0xE0, // APP0
        0x00, 0x10, // length = 16 bytes including these two
        b'J', b'F', b'I', b'F', 0x00,
        0x01, 0x01, // version 1.01
        0x01,       // units = DPI
        dbe[0], dbe[1],
        dbe[0], dbe[1],
        0x00, 0x00, // no thumbnail
    ];
    let mut out = Vec::with_capacity(bytes.len() + jfif.len());
    out.extend_from_slice(&bytes[..2]);
    out.append(&mut jfif);
    out.extend_from_slice(&bytes[2..]);
    fs::write(dest, &out).map_err(|e| format!("write_jpeg_failed: {}", e))?;
    Ok(())
}

fn write_png_dpi(dest: &Path, dpi: u32) -> Result<(), String> {
    const PNG_SIG: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
    let bytes = fs::read(dest).map_err(|e| format!("read_png_failed: {}", e))?;
    if bytes.len() < 8 || &bytes[..8] != PNG_SIG {
        return Ok(());
    }

    let ppm = ((dpi as f64) / 0.0254).round().max(1.0) as u32;
    let mut phys_data = Vec::with_capacity(9);
    phys_data.extend_from_slice(&ppm.to_be_bytes());
    phys_data.extend_from_slice(&ppm.to_be_bytes());
    phys_data.push(1); // unit = meter

    let mut phys_chunk = Vec::with_capacity(4 + 4 + 9 + 4);
    phys_chunk.extend_from_slice(&(9u32).to_be_bytes());
    phys_chunk.extend_from_slice(b"pHYs");
    phys_chunk.extend_from_slice(&phys_data);
    let mut crc_input = Vec::with_capacity(4 + 9);
    crc_input.extend_from_slice(b"pHYs");
    crc_input.extend_from_slice(&phys_data);
    phys_chunk.extend_from_slice(&crc32(&crc_input).to_be_bytes());

    let mut i = 8usize;
    let mut out = Vec::with_capacity(bytes.len() + phys_chunk.len());
    out.extend_from_slice(&bytes[..8]);
    let mut inserted = false;

    while i + 12 <= bytes.len() {
        let len = u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]) as usize;
        let ctype = &bytes[i + 4..i + 8];
        let chunk_end = i + 12 + len;
        if chunk_end > bytes.len() {
            break;
        }

        if ctype == b"pHYs" {
            // Replace existing pHYs
            if !inserted {
                out.extend_from_slice(&phys_chunk);
                inserted = true;
            }
        } else {
            out.extend_from_slice(&bytes[i..chunk_end]);
            if ctype == b"IHDR" && !inserted {
                // Insert pHYs right after IHDR
                out.extend_from_slice(&phys_chunk);
                inserted = true;
            }
        }

        i = chunk_end;
    }

    if i < bytes.len() {
        out.extend_from_slice(&bytes[i..]);
    }

    fs::write(dest, &out).map_err(|e| format!("write_png_failed: {}", e))?;
    Ok(())
}

fn write_dpi_metadata(dest: &Path, format: &str, dpi: Option<u32>) -> Result<(), String> {
    let Some(dpi_value) = dpi else { return Ok(()); };
    let fmt = format.trim().to_ascii_lowercase();
    if fmt == "jpg" || fmt == "jpeg" {
        return write_jpeg_dpi(dest, dpi_value);
    }
    if fmt == "png" {
        return write_png_dpi(dest, dpi_value);
    }
    // Unsupported formats: silently ignore to keep save workflow stable.
    Ok(())
}

fn parse_format(fmt: &str) -> Option<ImageFormat> {
    match fmt.trim().to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => Some(ImageFormat::Jpeg),
        "png" => Some(ImageFormat::Png),
        "webp" => Some(ImageFormat::WebP),
        "tiff" | "tif" => Some(ImageFormat::Tiff),
        "gif" => Some(ImageFormat::Gif),
        "bmp" => Some(ImageFormat::Bmp),
        _ => None,
    }
}

fn jpeg_quality(level: &str) -> u8 {
    match level.trim().to_ascii_lowercase().as_str() {
        "low" => 60,
        "medium" => 75,
        "high" => 88,
        "best" => 95,
        _ => 88,
    }
}

#[tauri::command]
#[allow(non_snake_case)]
pub fn resize_image(
    srcPath: String,
    destPath: String,
    width: u32,
    height: u32,
    format: String,
    quality: String,
    dpi: Option<u32>,
    opId: Option<String>,
) -> Result<(), String> {
    let t0 = Instant::now();
    let op_id = opId.unwrap_or_else(|| "resize-op-unknown".to_string());
    let src_for_log = Path::new(&srcPath);

    debug_bundle::log_event(
        "ResizeCmd",
        "START",
        src_for_log,
        &format!(
            "op={};dest={};width={};height={};format={};quality={};dpi={:?}",
            op_id, destPath, width, height, format, quality, dpi
        ),
    );

    if width == 0 || height == 0 {
        debug_bundle::log_event(
            "ResizeCmd",
            "INVALID_DIMS",
            src_for_log,
            &format!("op={};width={};height={}", op_id, width, height),
        );
        return Err("invalid_dimensions: width/height must be > 0".into());
    }

    let src = PathBuf::from(&srcPath);
    let dest = PathBuf::from(&destPath);

    if !src.exists() {
        debug_bundle::log_event(
            "ResizeCmd",
            "SOURCE_NOT_FOUND",
            src_for_log,
            &format!("op={}", op_id),
        );
        return Err(format!("source_not_found: {}", srcPath));
    }

    let fmt = parse_format(&format)
        .ok_or_else(|| format!("unsupported_format: {}", format))?;

    if let Some(parent) = dest.parent() {
        if !parent.as_os_str().is_empty() {
            debug_bundle::log_event(
                "ResizeCmd",
                "CREATE_DEST_DIR_START",
                parent,
                &format!("op={}", op_id),
            );
            fs::create_dir_all(parent)
                .map_err(|e| format!("create_dest_dir_failed: {}", e))?;
            debug_bundle::log_event(
                "ResizeCmd",
                "CREATE_DEST_DIR_DONE",
                parent,
                &format!("op={};dt={}ms", op_id, t0.elapsed().as_millis()),
            );
        }
    }

    debug_bundle::log_event("ResizeCmd", "LOAD_START", src_for_log, &format!("op={}", op_id));
    let img = image::open(&src).map_err(|e| format!("load_failed: {}", e))?;
    debug_bundle::log_event(
        "ResizeCmd",
        "LOAD_DONE",
        src_for_log,
        &format!("op={};dt={}ms", op_id, t0.elapsed().as_millis()),
    );

    debug_bundle::log_event(
        "ResizeCmd",
        "RESIZE_START",
        src_for_log,
        &format!("op={};target={}x{}", op_id, width, height),
    );
    let resized = img.resize_exact(width, height, FilterType::Lanczos3);
    debug_bundle::log_event(
        "ResizeCmd",
        "RESIZE_DONE",
        src_for_log,
        &format!("op={};dt={}ms", op_id, t0.elapsed().as_millis()),
    );

    debug_bundle::log_event(
        "ResizeCmd",
        "CREATE_DEST_FILE_START",
        &dest,
        &format!("op={}", op_id),
    );
    let out = fs::File::create(&dest).map_err(|e| format!("create_dest_failed: {}", e))?;
    let mut writer = BufWriter::new(out);
    debug_bundle::log_event(
        "ResizeCmd",
        "CREATE_DEST_FILE_DONE",
        &dest,
        &format!("op={};dt={}ms", op_id, t0.elapsed().as_millis()),
    );

    debug_bundle::log_event(
        "ResizeCmd",
        "ENCODE_START",
        &dest,
        &format!("op={};fmt={:?}", op_id, fmt),
    );
    match fmt {
        ImageFormat::Jpeg => {
            let quality = jpeg_quality(&quality);
            let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut writer, quality);
            encoder
                .encode_image(&resized)
                .map_err(|e| format!("encode_failed: {}", e))?;
        }
        _ => {
            resized
                .write_to(&mut writer, fmt)
                .map_err(|e| format!("encode_failed: {}", e))?;
        }
    }
    debug_bundle::log_event(
        "ResizeCmd",
        "ENCODE_DONE",
        &dest,
        &format!("op={};dt={}ms", op_id, t0.elapsed().as_millis()),
    );

    // 🔍 SEARCH: "resize dpi metadata write" - persist user DPI into standard image metadata
    // Intent: Store print density in file metadata (JPEG JFIF / PNG pHYs), not as custom app data.
    debug_bundle::log_event(
        "ResizeCmd",
        "DPI_WRITE_START",
        &dest,
        &format!("op={};dpi={:?}", op_id, dpi),
    );
    write_dpi_metadata(&dest, &format, dpi)?;
    debug_bundle::log_event(
        "ResizeCmd",
        "DPI_WRITE_DONE",
        &dest,
        &format!("op={};dt={}ms", op_id, t0.elapsed().as_millis()),
    );

    // Basic postcondition check so UI doesn't report success on zero-byte output.
    debug_bundle::log_event(
        "ResizeCmd",
        "POSTCHECK_START",
        &dest,
        &format!("op={}", op_id),
    );
    let md = fs::metadata(&dest).map_err(|e| format!("dest_metadata_failed: {}", e))?;
    if !Path::new(&dest).exists() || md.len() == 0 {
        debug_bundle::log_event(
            "ResizeCmd",
            "POSTCHECK_FAIL",
            &dest,
            &format!("op={}", op_id),
        );
        return Err("save_failed: destination file is empty".into());
    }

    debug_bundle::log_event(
        "ResizeCmd",
        "COMPLETE",
        &dest,
        &format!("op={};bytes={};total_ms={}", op_id, md.len(), t0.elapsed().as_millis()),
    );

    Ok(())
}

/// Save an image as a single-page PDF with the image embedded.
/// The image is first resized to `width`×`height`, encoded as RGB pixels,
/// then placed on a PDF page sized to match the image dimensions at the given DPI.
#[tauri::command]
#[allow(non_snake_case)]
pub fn save_image_as_pdf(
    srcPath: String,
    destPath: String,
    width: u32,
    height: u32,
    quality: String,
    dpi: Option<u32>,
    opId: Option<String>,
) -> Result<(), String> {
    let t0 = Instant::now();
    let op_id = opId.unwrap_or_else(|| "pdf-op-unknown".to_string());
    let src_for_log = Path::new(&srcPath);

    debug_bundle::log_event(
        "PdfCmd",
        "START",
        src_for_log,
        &format!(
            "op={};dest={};width={};height={};quality={};dpi={:?}",
            op_id, destPath, width, height, quality, dpi
        ),
    );

    if width == 0 || height == 0 {
        return Err("invalid_dimensions: width/height must be > 0".into());
    }

    let src = PathBuf::from(&srcPath);
    let dest = PathBuf::from(&destPath);

    if !src.exists() {
        return Err(format!("source_not_found: {}", srcPath));
    }

    if let Some(parent) = dest.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("create_dest_dir_failed: {}", e))?;
        }
    }

    // Load & resize
    let img = image::open(&src).map_err(|e| format!("load_failed: {}", e))?;
    let resized = img.resize_exact(width, height, FilterType::Lanczos3);
    let rgb = resized.to_rgb8();

    debug_bundle::log_event(
        "PdfCmd",
        "IMAGE_RESIZED",
        src_for_log,
        &format!("op={};dt={}ms", op_id, t0.elapsed().as_millis()),
    );

    // Calculate page size in mm from image pixels and DPI
    let effective_dpi = dpi.unwrap_or(150).max(1) as f32;
    let page_w_mm = Mm(( width as f32 / effective_dpi) * 25.4);
    let page_h_mm = Mm((height as f32 / effective_dpi) * 25.4);

    // Build document, add image, create page with full-page placement
    let mut doc = PdfDocument::new("Image Export");
    let raw_img = RawImage {
        pixels: RawImageData::U8(rgb.into_raw()),
        width: width as usize,
        height: height as usize,
        data_format: RawImageFormat::RGB8,
        tag: Vec::new(),
    };
    let img_id = doc.add_image(&raw_img);
    let page = PdfPage::new(page_w_mm, page_h_mm, vec![
        Op::UseXobject {
            id: img_id,
            transform: XObjectTransform {
                dpi: Some(effective_dpi),
                ..Default::default()
            },
        },
    ]);
    doc.with_pages(vec![page]);

    let mut warnings = Vec::new();
    let pdf_bytes = doc.save(&PdfSaveOptions::default(), &mut warnings);

    fs::write(&dest, &pdf_bytes)
        .map_err(|e| format!("write_pdf_failed: {}", e))?;

    // Postcondition check
    let md = fs::metadata(&dest).map_err(|e| format!("dest_metadata_failed: {}", e))?;
    if md.len() == 0 {
        return Err("save_failed: destination PDF is empty".into());
    }

    debug_bundle::log_event(
        "PdfCmd",
        "COMPLETE",
        &dest,
        &format!("op={};bytes={};total_ms={}", op_id, md.len(), t0.elapsed().as_millis()),
    );

    Ok(())
}

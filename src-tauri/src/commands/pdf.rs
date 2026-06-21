use base64::Engine as _;
use lopdf::content::{Content, Operation};
use lopdf::encryption::crypt_filters::{Aes128CryptFilter, CryptFilter};
use lopdf::{Dictionary, Document, Encoding, EncryptionState, EncryptionVersion, Object, ObjectId, Permissions, Stream};
use printpdf::{Mm, Op, PdfDocument as PrintPdfDocument, PdfPage as PrintPdfPage, PdfSaveOptions, RawImage, RawImageData, RawImageFormat, XObjectTransform};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Debug, Serialize)]
pub struct PdfInfoResult {
    pub path: String,
    pub page_count: usize,
    pub file_size_bytes: u64,
    pub version: String,
    pub is_encrypted: bool,
}

#[derive(Debug, Serialize)]
pub struct PdfMutationResult {
    pub output_path: String,
    pub page_count: usize,
}

#[derive(Debug, Serialize)]
pub struct PdfSplitResult {
    pub output_paths: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotationPointInput {
    pub x: f32,
    pub y: f32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfHighlightAnnotationInput {
    pub kind: String,
    pub page_number: u32,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub color: String,
    pub text: Option<String>,
    pub points: Option<Vec<PdfAnnotationPointInput>>,
    pub stroke_width: Option<f32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfFormFieldValueInput {
    pub name: String,
    pub page_number: u32,
    pub kind: String,
    pub value: Option<String>,
    pub values: Option<Vec<String>>,
    pub checked: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfNormalizedRectInput {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfOcrLineInput {
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfOcrPageInput {
    pub page_number: u32,
    pub lines: Vec<PdfOcrLineInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfRasterPageInput {
    pub page_number: u32,
    pub image_base64: String,
    pub dpi: f32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfNativeRedactionTextTargetInput {
    pub text: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfNativeRedactionPageInput {
    pub page_number: u32,
    pub rects: Vec<PdfNormalizedRectInput>,
    pub text_targets: Vec<PdfNativeRedactionTextTargetInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfProtectionOptionsInput {
    pub user_password: String,
    pub owner_password: Option<String>,
    pub permissions_preset: Option<String>,
}

fn load_pdf(path: &Path) -> Result<Document, String> {
    if !path.exists() {
        return Err(format!("pdf_not_found: {}", path.display()));
    }

    Document::load(path).map_err(|error| format!("pdf_load_failed: {}", error))
}

fn collect_page_numbers(doc: &Document) -> Vec<u32> {
    doc.get_pages().keys().copied().collect()
}

fn normalize_requested_pages(doc: &Document, page_numbers: &[u32]) -> Result<Vec<u32>, String> {
    if page_numbers.is_empty() {
        return Err("pdf_pages_empty".into());
    }

    let existing_pages: BTreeSet<u32> = collect_page_numbers(doc).into_iter().collect();
    let mut normalized = Vec::new();
    let mut seen = BTreeSet::new();

    for &page_number in page_numbers {
        if !existing_pages.contains(&page_number) {
            return Err(format!("pdf_page_out_of_range: {}", page_number));
        }
        if seen.insert(page_number) {
            normalized.push(page_number);
        }
    }

    Ok(normalized)
}

fn optimize_document(doc: &mut Document) {
    doc.prune_objects();
    doc.renumber_objects();
    doc.adjust_zero_pages();
    doc.compress();
}

fn save_pdf(doc: &mut Document, path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("pdf_create_parent_failed: {}", error))?;
        }
    }

    optimize_document(doc);
    doc.save(path)
        .map_err(|error| format!("pdf_save_failed: {}", error))?;

    let metadata = fs::metadata(path)
        .map_err(|error| format!("pdf_metadata_failed: {}", error))?;
    if metadata.len() == 0 {
        return Err("pdf_save_empty".into());
    }

    Ok(())
}

fn single_page_document(source: &Document, page_number: u32) -> Result<Document, String> {
    let mut doc = source.clone();
    let delete_pages: Vec<u32> = collect_page_numbers(&doc)
        .into_iter()
        .filter(|candidate| *candidate != page_number)
        .collect();

    doc.delete_pages(&delete_pages);
    optimize_document(&mut doc);
    Ok(doc)
}

// 🔍 SEARCH: "pdf merge helper" - local lopdf-based document assembler for reorder/extract/split/insert flows
// CRITICAL for next agent:
// 1) Keep this merge path as the single assembly point for custom page order operations.
// 2) Reorder/extract/split/insert all depend on this helper staying deterministic.
// 3) Do-not-break rule: preserve page iteration order from the incoming document vector.
fn merge_documents(documents: Vec<Document>) -> Result<Document, String> {
    if documents.is_empty() {
        return Err("pdf_merge_empty".into());
    }
    if documents.len() == 1 {
        return documents
            .into_iter()
            .next()
            .ok_or_else(|| "pdf_merge_empty".to_string());
    }

    let mut max_id = 1;
    let mut pages = BTreeMap::<ObjectId, Object>::new();
    let mut objects = BTreeMap::<ObjectId, Object>::new();
    let mut document = Document::with_version("1.5");

    for mut doc in documents {
        doc.renumber_objects_with(max_id);
        max_id = doc.max_id + 1;

        pages.extend(
            doc.get_pages()
                .into_iter()
                .filter_map(|(_, object_id)| doc.get_object(object_id).ok().map(|object| (object_id, object.to_owned()))),
        );
        objects.extend(doc.objects);
    }

    let mut catalog_object: Option<(ObjectId, Object)> = None;
    let mut pages_object: Option<(ObjectId, Object)> = None;

    for (object_id, object) in objects.iter() {
        match object.type_name().unwrap_or(b"") {
            b"Catalog" => {
                catalog_object = Some((
                    catalog_object.map(|(id, _)| id).unwrap_or(*object_id),
                    object.clone(),
                ));
            }
            b"Pages" => {
                if let Ok(dictionary) = object.as_dict() {
                    let mut dictionary = dictionary.clone();
                    if let Some((_, ref existing_object)) = pages_object {
                        if let Ok(existing_dictionary) = existing_object.as_dict() {
                            dictionary.extend(existing_dictionary);
                        }
                    }

                    pages_object = Some((
                        pages_object.map(|(id, _)| id).unwrap_or(*object_id),
                        Object::Dictionary(dictionary),
                    ));
                }
            }
            b"Page" | b"Outlines" | b"Outline" => {}
            _ => {
                document.objects.insert(*object_id, object.clone());
            }
        }
    }

    let catalog_object = catalog_object.ok_or_else(|| "pdf_catalog_missing".to_string())?;
    let pages_object = pages_object.ok_or_else(|| "pdf_pages_root_missing".to_string())?;

    for (object_id, object) in pages.iter() {
        if let Ok(dictionary) = object.as_dict() {
            let mut dictionary = dictionary.clone();
            dictionary.set("Parent", pages_object.0);
            document
                .objects
                .insert(*object_id, Object::Dictionary(dictionary));
        }
    }

    if let Ok(dictionary) = pages_object.1.as_dict() {
        let mut dictionary = dictionary.clone();
        dictionary.set("Count", pages.len() as u32);
        dictionary.set(
            "Kids",
            pages
                .keys()
                .map(|object_id| Object::Reference(*object_id))
                .collect::<Vec<_>>(),
        );
        document
            .objects
            .insert(pages_object.0, Object::Dictionary(dictionary));
    }

    if let Ok(dictionary) = catalog_object.1.as_dict() {
        let mut dictionary = dictionary.clone();
        dictionary.set("Pages", pages_object.0);
        dictionary.remove(b"Outlines");
        document
            .objects
            .insert(catalog_object.0, Object::Dictionary(dictionary));
    }

    document.trailer.set("Root", catalog_object.0);
    document.max_id = document.objects.len() as u32;
    optimize_document(&mut document);
    Ok(document)
}

fn build_document_for_pages(source: &Document, page_numbers: &[u32]) -> Result<Document, String> {
    let normalized_pages = normalize_requested_pages(source, page_numbers)?;
    let mut documents = Vec::with_capacity(normalized_pages.len());

    for page_number in normalized_pages {
        documents.push(single_page_document(source, page_number)?);
    }

    merge_documents(documents)
}

// 🔍 SEARCH: "pdf build pages with dupes" - like build_document_for_pages but allows duplicate page numbers (copy+paste)
fn build_document_allowing_dupes(source: &Document, page_numbers: &[u32]) -> Result<Document, String> {
    if page_numbers.is_empty() {
        return Err("pdf_pages_empty".into());
    }
    let existing_pages: BTreeSet<u32> = collect_page_numbers(source).into_iter().collect();
    for &p in page_numbers {
        if !existing_pages.contains(&p) {
            return Err(format!("pdf_page_out_of_range: {}", p));
        }
    }
    let mut documents = Vec::with_capacity(page_numbers.len());
    for &page_number in page_numbers {
        documents.push(single_page_document(source, page_number)?);
    }
    merge_documents(documents)
}

// 🔍 SEARCH: "pdf validate order with dupes" - validates page order allowing duplicates (copy+paste); all original pages must appear at least once
fn ensure_page_order_with_dupes(doc: &Document, order: &[u32]) -> Result<Vec<u32>, String> {
    if order.is_empty() {
        return Err("pdf_reorder_incomplete".into());
    }
    let existing_pages: BTreeSet<u32> = collect_page_numbers(doc).into_iter().collect();
    // All requested pages must be valid
    for &p in order {
        if !existing_pages.contains(&p) {
            return Err(format!("pdf_page_out_of_range: {}", p));
        }
    }
    // CRITICAL: deletion is allowed — we do NOT require all original pages to still be present
    Ok(order.to_vec())
}

// 🔍 SEARCH: "pdf page rotate helper" - lightweight in-place page dictionary rotation used by organizer page actions
// CRITICAL for next agent:
// 1) Rotation is metadata-based (`/Rotate`) so it stays fast and does not rebuild page content streams.
// 2) Page numbers are 1-based and must stay aligned with the frontend organizer selection.
// 3) Do-not-break rule: removing `/Rotate` when the normalized angle is 0 keeps the document clean and avoids stale inherited state.
fn rotate_pages(doc: &mut Document, page_numbers: &[u32], degrees: i32) -> Result<(), String> {
    let normalized_pages = normalize_requested_pages(doc, page_numbers)?;
    let normalized_degrees = degrees.rem_euclid(360);
    if normalized_degrees == 0 {
        return Err("pdf_rotate_zero_degrees".into());
    }

    let page_map = doc.get_pages();
    for page_number in normalized_pages {
        let object_id = *page_map
            .get(&page_number)
            .ok_or_else(|| format!("pdf_page_out_of_range: {}", page_number))?;
        let object = doc
            .get_object_mut(object_id)
            .map_err(|error| format!("pdf_page_lookup_failed: {}", error))?;
        let dictionary = object
            .as_dict_mut()
            .map_err(|error| format!("pdf_page_dict_failed: {}", error))?;

        let current_rotation = dictionary
            .get(b"Rotate")
            .ok()
            .and_then(|value| value.as_i64().ok())
            .unwrap_or(0);
        let next_rotation = (current_rotation + i64::from(normalized_degrees)).rem_euclid(360);

        if next_rotation == 0 {
            dictionary.remove(b"Rotate");
        } else {
            dictionary.set("Rotate", next_rotation);
        }
    }

    Ok(())
}

fn sanitize_stem(path: &Path) -> String {
    path.file_stem()
        .and_then(|value| value.to_str())
        .filter(|value| !value.trim().is_empty())
        .unwrap_or("document")
        .to_string()
}

fn output_directory_or_parent(source_path: &Path, output_dir: Option<String>) -> PathBuf {
    if let Some(output_dir) = output_dir {
        let trimmed = output_dir.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }

    source_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn page_label(page_numbers: &[u32]) -> String {
    page_numbers
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join("-")
}

fn derived_pdf_path(source_path: &Path, output_dir: Option<String>, suffix: &str) -> PathBuf {
    let dir = output_directory_or_parent(source_path, output_dir);
    dir.join(format!("{}.{}.pdf", sanitize_stem(source_path), suffix))
}

fn derive_annotated_pdf_path(source_path: &Path, dest_path: Option<String>) -> PathBuf {
    dest_path
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| derived_pdf_path(source_path, None, "annotated"))
}

fn derive_signed_pdf_path(source_path: &Path, dest_path: Option<String>) -> PathBuf {
    dest_path
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| derived_pdf_path(source_path, None, "signed"))
}

fn derive_copy_pdf_path(source_path: &Path, dest_path: Option<String>) -> PathBuf {
    dest_path
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| derived_pdf_path(source_path, None, "copy"))
}

fn derive_filled_pdf_path(source_path: &Path, dest_path: Option<String>) -> PathBuf {
    dest_path
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| derived_pdf_path(source_path, None, "filled"))
}

fn derive_searchable_ocr_pdf_path(source_path: &Path, dest_path: Option<String>) -> PathBuf {
    dest_path
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| derived_pdf_path(source_path, None, "ocr-searchable"))
}

fn derive_redacted_pdf_path(source_path: &Path, dest_path: Option<String>) -> PathBuf {
    dest_path
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| derived_pdf_path(source_path, None, "redacted"))
}

fn derive_native_redacted_pdf_path(source_path: &Path, dest_path: Option<String>) -> PathBuf {
    dest_path
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| derived_pdf_path(source_path, None, "redacted-native"))
}

fn derive_protected_pdf_path(source_path: &Path, dest_path: Option<String>) -> PathBuf {
    dest_path
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| derived_pdf_path(source_path, None, "protected"))
}

// 🔍 SEARCH: "pdf compress export" - non-destructive optimization/export path that rewrites the current PDF into a derived compressed file
// CRITICAL for next agent:
// 1) This flow must stay non-destructive by default so command-bar compress never silently overwrites the source PDF.
// 2) Compression currently means lopdf optimize/save (prune + renumber + compress streams), not image recompression.
// 3) Do-not-break rule: keep output naming deterministic so repeated compress runs remain predictable and user-visible.
fn derive_compressed_pdf_path(source_path: &Path, dest_path: Option<String>) -> PathBuf {
    dest_path
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| derived_pdf_path(source_path, None, "compressed"))
}

fn object_to_f32(object: &Object) -> Option<f32> {
    match object {
        Object::Integer(value) => Some(*value as f32),
        Object::Real(value) => Some(*value),
        _ => None,
    }
}

fn resolve_object<'a>(doc: &'a Document, object: &'a Object) -> Option<&'a Object> {
    let mut current = object;
    loop {
        match current {
            Object::Reference(object_id) => {
                current = doc.get_object(*object_id).ok()?;
            }
            _ => return Some(current),
        }
    }
}

fn resolve_dictionary<'a>(doc: &'a Document, object: &'a Object) -> Option<&'a Dictionary> {
    resolve_object(doc, object)?.as_dict().ok()
}

fn resolve_page_box_for_object(doc: &Document, page_object_id: ObjectId) -> Result<[f32; 4], String> {
    let mut current_object_id = page_object_id;

    loop {
        let page_object = doc
            .get_object(current_object_id)
            .map_err(|error| format!("pdf_page_lookup_failed: {}", error))?;
        let page_dict = page_object
            .as_dict()
            .map_err(|error| format!("pdf_page_dict_failed: {}", error))?;

        for key in [b"CropBox".as_slice(), b"MediaBox".as_slice()] {
            if let Ok(box_object) = page_dict.get(key) {
                if let Some(Object::Array(values)) = resolve_object(doc, box_object) {
                    if values.len() >= 4 {
                        let left = values.first().and_then(object_to_f32).unwrap_or(0.0);
                        let bottom = values.get(1).and_then(object_to_f32).unwrap_or(0.0);
                        let right = values.get(2).and_then(object_to_f32).unwrap_or(612.0);
                        let top = values.get(3).and_then(object_to_f32).unwrap_or(792.0);
                        return Ok([left, bottom, right, top]);
                    }
                }
            }
        }

        match page_dict.get(b"Parent").ok() {
            Some(Object::Reference(parent_id)) => {
                current_object_id = *parent_id;
            }
            _ => break,
        }
    }

    Ok([0.0, 0.0, 612.0, 792.0])
}

fn resolve_page_box(doc: &Document, page_dict: &Dictionary) -> [f32; 4] {
    for key in [b"CropBox".as_slice(), b"MediaBox".as_slice()] {
        if let Ok(box_object) = page_dict.get(key) {
            if let Some(Object::Array(values)) = resolve_object(doc, box_object) {
                if values.len() >= 4 {
                    let left = values.first().and_then(object_to_f32).unwrap_or(0.0);
                    let bottom = values.get(1).and_then(object_to_f32).unwrap_or(0.0);
                    let right = values.get(2).and_then(object_to_f32).unwrap_or(612.0);
                    let top = values.get(3).and_then(object_to_f32).unwrap_or(792.0);
                    return [left, bottom, right, top];
                }
            }
        }
    }

    [0.0, 0.0, 612.0, 792.0]
}

fn clone_page_annots(doc: &Document, page_dict: &Dictionary) -> Vec<Object> {
    page_dict
        .get(b"Annots")
        .ok()
        .and_then(|value| resolve_object(doc, value))
        .and_then(|value| match value {
            Object::Array(items) => Some(items.clone()),
            _ => None,
        })
        .unwrap_or_default()
}

fn clamp01(value: f32) -> f32 {
    value.max(0.0).min(1.0)
}

fn parse_annotation_color(hex: &str) -> [f32; 3] {
    let trimmed = hex.trim().trim_start_matches('#');
    if trimmed.len() == 6 {
        let red = u8::from_str_radix(&trimmed[0..2], 16).ok();
        let green = u8::from_str_radix(&trimmed[2..4], 16).ok();
        let blue = u8::from_str_radix(&trimmed[4..6], 16).ok();
        if let (Some(red), Some(green), Some(blue)) = (red, green, blue) {
            return [red as f32 / 255.0, green as f32 / 255.0, blue as f32 / 255.0];
        }
    }

    [253.0 / 255.0, 224.0 / 255.0, 71.0 / 255.0]
}

fn create_pdf_highlight_rect(annotation: &PdfHighlightAnnotationInput, page_box: [f32; 4]) -> [f32; 4] {
    let [left, bottom, right, top] = page_box;
    let page_width = (right - left).max(1.0);
    let page_height = (top - bottom).max(1.0);
    let x1 = left + clamp01(annotation.x) * page_width;
    let x2 = left + clamp01(annotation.x + annotation.width) * page_width;
    let top_y = top - clamp01(annotation.y) * page_height;
    let bottom_y = top - clamp01(annotation.y + annotation.height) * page_height;
    [x1.min(x2), bottom_y.min(top_y), x1.max(x2), bottom_y.max(top_y)]
}

// 🔍 SEARCH: "pdf ink point export" - converts normalized freehand path points into PDF page-space coordinates for Ink annotations
// CRITICAL for next agent:
// 1) Ink paths must be exported from the original normalized points, not reconstructed from the bounding box.
// 2) PDF `InkList` uses page-space coordinates in drawing order.
// 3) Do-not-break rule: reject empty/one-point ink paths or viewers may ignore the exported annotation.
fn create_pdf_ink_list(annotation: &PdfHighlightAnnotationInput, page_box: [f32; 4]) -> Result<Vec<f32>, String> {
    let points = annotation
        .points
        .as_ref()
        .filter(|points| points.len() >= 2)
        .ok_or_else(|| "pdf_annotation_points_empty".to_string())?;
    let [left, bottom, right, top] = page_box;
    let page_width = (right - left).max(1.0);
    let page_height = (top - bottom).max(1.0);

    let mut ink_points = Vec::with_capacity(points.len() * 2);
    for point in points {
        ink_points.push(left + clamp01(point.x) * page_width);
        ink_points.push(top - clamp01(point.y) * page_height);
    }

    Ok(ink_points)
}

// 🔍 SEARCH: "pdf underline quadpoints" - converts a normalized rectangle into PDF quad points for real underline annotations
// CRITICAL for next agent:
// 1) QuadPoints must follow top-left, top-right, bottom-left, bottom-right ordering for viewer compatibility.
// 2) Underline reuses the same normalized drag rectangle as highlight so export stays deterministic.
// 3) Do-not-break rule: keep quad-points derived from the exact exported rect or underline placement will drift.
fn create_pdf_annotation_quad_points(rect: [f32; 4]) -> [f32; 8] {
    [rect[0], rect[3], rect[2], rect[3], rect[0], rect[1], rect[2], rect[1]]
}

fn create_pdf_ocr_rect(line: &PdfOcrLineInput, page_box: [f32; 4]) -> [f32; 4] {
    let [left, bottom, right, top] = page_box;
    let page_width = (right - left).max(1.0);
    let page_height = (top - bottom).max(1.0);
    let x1 = left + clamp01(line.x) * page_width;
    let x2 = left + clamp01(line.x + line.width) * page_width;
    let top_y = top - clamp01(line.y) * page_height;
    let bottom_y = top - clamp01(line.y + line.height) * page_height;
    [x1.min(x2), bottom_y.min(top_y), x1.max(x2), bottom_y.max(top_y)]
}

fn create_pdf_rect_from_normalized(rect: &PdfNormalizedRectInput, page_box: [f32; 4]) -> [f32; 4] {
    let [left, bottom, right, top] = page_box;
    let page_width = (right - left).max(1.0);
    let page_height = (top - bottom).max(1.0);
    let x1 = left + clamp01(rect.x) * page_width;
    let x2 = left + clamp01(rect.x + rect.width) * page_width;
    let top_y = top - clamp01(rect.y) * page_height;
    let bottom_y = top - clamp01(rect.y + rect.height) * page_height;
    [x1.min(x2), bottom_y.min(top_y), x1.max(x2), bottom_y.max(top_y)]
}

fn normalize_annotation_kind(kind: &str) -> &str {
    if kind.eq_ignore_ascii_case("box") {
        "box"
    } else if kind.eq_ignore_ascii_case("ink") {
        "ink"
    } else if kind.eq_ignore_ascii_case("redaction") {
        "redaction"
    } else if kind.eq_ignore_ascii_case("stamp") {
        "stamp"
    } else if kind.eq_ignore_ascii_case("signature") {
        "signature"
    } else if kind.eq_ignore_ascii_case("strikeout") {
        "strikeout"
    } else if kind.eq_ignore_ascii_case("underline") {
        "underline"
    } else if kind.eq_ignore_ascii_case("note") {
        "note"
    } else {
        "highlight"
    }
}

fn escape_pdf_literal(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('(', "\\(")
        .replace(')', "\\)")
}

fn next_object_id(doc: &mut Document) -> ObjectId {
    doc.max_id += 1;
    (doc.max_id, 0)
}

fn resolve_inherited_page_resources(doc: &Document, page_object_id: ObjectId) -> Result<Dictionary, String> {
    let mut current_object_id = page_object_id;

    loop {
        let page_object = doc
            .get_object(current_object_id)
            .map_err(|error| format!("pdf_page_lookup_failed: {}", error))?;
        let page_dict = page_object
            .as_dict()
            .map_err(|error| format!("pdf_page_dict_failed: {}", error))?;

        if let Ok(resources_object) = page_dict.get(b"Resources") {
            if let Some(resources_dict) = resolve_dictionary(doc, resources_object) {
                return Ok(resources_dict.clone());
            }
        }

        match page_dict.get(b"Parent").ok() {
            Some(Object::Reference(parent_id)) => {
                current_object_id = *parent_id;
            }
            _ => break,
        }
    }

    Ok(Dictionary::new())
}

fn ensure_page_ocr_font_resource(doc: &mut Document, page_object_id: ObjectId) -> Result<String, String> {
    let font_resource_name = "FUSOCR";
    let mut resources = resolve_inherited_page_resources(doc, page_object_id)?;
    let mut font_resources = resources
        .get(b"Font")
        .ok()
        .and_then(|value| resolve_dictionary(doc, value))
        .cloned()
        .unwrap_or_else(Dictionary::new);

    if font_resources.get(font_resource_name.as_bytes()).is_err() {
        let font_object_id = next_object_id(doc);
        let mut font_dict = Dictionary::new();
        font_dict.set("Type", Object::Name(b"Font".to_vec()));
        font_dict.set("Subtype", Object::Name(b"Type1".to_vec()));
        font_dict.set("BaseFont", Object::Name(b"Helvetica".to_vec()));
        font_dict.set("Encoding", Object::Name(b"WinAnsiEncoding".to_vec()));
        doc.objects.insert(font_object_id, Object::Dictionary(font_dict));
        font_resources.set(font_resource_name, font_object_id);
    }

    resources.set("Font", Object::Dictionary(font_resources));

    let page_object = doc
        .get_object_mut(page_object_id)
        .map_err(|error| format!("pdf_page_lookup_failed: {}", error))?;
    let page_dict = page_object
        .as_dict_mut()
        .map_err(|error| format!("pdf_page_dict_failed: {}", error))?;
    page_dict.set("Resources", Object::Dictionary(resources));

    Ok(font_resource_name.to_string())
}

fn append_page_content_stream(
    doc: &mut Document,
    page_object_id: ObjectId,
    content_bytes: Vec<u8>,
) -> Result<(), String> {
    let stream_object_id = next_object_id(doc);
    doc.objects.insert(
        stream_object_id,
        Object::Stream(Stream::new(Dictionary::new(), content_bytes)),
    );

    let existing_contents = {
        let page_object = doc
            .get_object(page_object_id)
            .map_err(|error| format!("pdf_page_lookup_failed: {}", error))?;
        let page_dict = page_object
            .as_dict()
            .map_err(|error| format!("pdf_page_dict_failed: {}", error))?;
        page_dict.get(b"Contents").ok().cloned()
    };

    let page_object = doc
        .get_object_mut(page_object_id)
        .map_err(|error| format!("pdf_page_lookup_failed: {}", error))?;
    let page_dict = page_object
        .as_dict_mut()
        .map_err(|error| format!("pdf_page_dict_failed: {}", error))?;

    match existing_contents {
        Some(Object::Array(mut items)) => {
            items.push(Object::Reference(stream_object_id));
            page_dict.set("Contents", Object::Array(items));
        }
        Some(Object::Reference(existing_ref)) => {
            page_dict.set(
                "Contents",
                Object::Array(vec![Object::Reference(existing_ref), Object::Reference(stream_object_id)]),
            );
        }
        Some(existing_object) => {
            page_dict.set(
                "Contents",
                Object::Array(vec![existing_object, Object::Reference(stream_object_id)]),
            );
        }
        None => {
            page_dict.set("Contents", Object::Reference(stream_object_id));
        }
    }

    Ok(())
}

fn build_ocr_text_layer_stream(lines: &[PdfOcrLineInput], page_box: [f32; 4], font_name: &str) -> Vec<u8> {
    let mut content = String::from("q\n");

    for line in lines {
        let trimmed_text = line.text.trim();
        if trimmed_text.is_empty() {
            continue;
        }

        let rect = create_pdf_ocr_rect(line, page_box);
        let font_size = (rect[3] - rect[1]).abs().clamp(6.0, 42.0);
        let baseline_y = (rect[1] + font_size * 0.18).min(page_box[3] - 1.0);

        content.push_str("BT\n");
        content.push_str(&format!("/{font_name} {:.2} Tf\n", font_size));
        content.push_str("3 Tr\n");
        content.push_str(&format!("1 0 0 1 {:.2} {:.2} Tm\n", rect[0], baseline_y));
        content.push_str(&format!("({}) Tj\n", escape_pdf_literal(trimmed_text)));
        content.push_str("ET\n");
    }

    content.push_str("Q\n");
    content.into_bytes()
}

// 🔍 SEARCH: "pdf searchable ocr copy" - appends invisible OCR text streams to selected PDF pages to make scans searchable without changing appearance.
// CRITICAL for next agent:
// 1) This intentionally adds an invisible text layer (`3 Tr`) instead of drawing visible OCR text on top of the page.
// 2) Frontend OCR boxes are normalized in page space; Rust owns the final PDF coordinate conversion.
// 3) Do-not-break rule: append new content streams and merge inherited resources so existing page rendering remains intact.
fn apply_searchable_ocr_text_layer(doc: &mut Document, pages: Vec<PdfOcrPageInput>) -> Result<(), String> {
    let mut lines_by_page = BTreeMap::<u32, Vec<PdfOcrLineInput>>::new();
    for page in pages {
        let entry = lines_by_page.entry(page.page_number).or_default();
        entry.extend(
            page.lines
                .into_iter()
                .filter(|line| !line.text.trim().is_empty() && line.width > 0.0 && line.height > 0.0),
        );
    }

    if lines_by_page.is_empty() {
        return Err("pdf_ocr_pages_empty".into());
    }

    let page_map = doc.get_pages();
    let mut applied_pages = 0usize;

    for (page_number, lines) in lines_by_page {
        if lines.is_empty() {
            continue;
        }

        let page_object_id = *page_map
            .get(&page_number)
            .ok_or_else(|| format!("pdf_page_out_of_range: {}", page_number))?;
        let page_box = resolve_page_box_for_object(doc, page_object_id)?;
        let font_name = ensure_page_ocr_font_resource(doc, page_object_id)?;
        let content_bytes = build_ocr_text_layer_stream(&lines, page_box, &font_name);

        if content_bytes.len() <= 4 {
            continue;
        }

        append_page_content_stream(doc, page_object_id, content_bytes)?;
        applied_pages += 1;
    }

    if applied_pages == 0 {
        return Err("pdf_ocr_pages_empty".into());
    }

    Ok(())
}

fn build_pdf_from_raster_pages(pages: Vec<PdfRasterPageInput>) -> Result<Vec<u8>, String> {
    if pages.is_empty() {
        return Err("pdf_redaction_pages_empty".into());
    }

    let mut sorted_pages = pages;
    sorted_pages.sort_by_key(|page| page.page_number);

    for (index, page) in sorted_pages.iter().enumerate() {
        let expected_page_number = index as u32 + 1;
        if page.page_number != expected_page_number {
            return Err(format!("pdf_redaction_page_sequence_invalid: {}", page.page_number));
        }
    }

    let mut doc = PrintPdfDocument::new("filesUp Redacted Copy");
    let mut pdf_pages = Vec::with_capacity(sorted_pages.len());

    for page in sorted_pages {
        let image_bytes = base64::engine::general_purpose::STANDARD
            .decode(page.image_base64.trim())
            .map_err(|error| format!("pdf_redaction_base64_failed: {}", error))?;
        let image = image::load_from_memory(&image_bytes)
            .map_err(|error| format!("pdf_redaction_image_decode_failed: {}", error))?
            .to_rgb8();
        let width = image.width();
        let height = image.height();
        let effective_dpi = page.dpi.max(1.0);
        let page_w_mm = Mm((width as f32 / effective_dpi) * 25.4);
        let page_h_mm = Mm((height as f32 / effective_dpi) * 25.4);

        let raw_img = RawImage {
            pixels: RawImageData::U8(image.into_raw()),
            width: width as usize,
            height: height as usize,
            data_format: RawImageFormat::RGB8,
            tag: Vec::new(),
        };
        let img_id = doc.add_image(&raw_img);
        pdf_pages.push(PrintPdfPage::new(
            page_w_mm,
            page_h_mm,
            vec![Op::UseXobject {
                id: img_id,
                transform: XObjectTransform {
                    dpi: Some(effective_dpi),
                    ..Default::default()
                },
            }],
        ));
    }

    doc.with_pages(pdf_pages);
    let mut warnings = Vec::new();
    Ok(doc.save(&PdfSaveOptions::default(), &mut warnings))
}

// 🔍 SEARCH: "pdf protected copy" - backend password-protection/export path for saving a derived locked PDF copy from the current document.
// CRITICAL for next agent:
// 1) This stays non-destructive and must always write to a derived destination path, never overwrite the source PDF.
// 2) Protection is applied after document optimization and before final save so encryption metadata is written once at the end.
// 3) Do-not-break rule: keep copy/edit locked by default while still allowing accessibility extraction and normal printing on the protected copy.
// 🔍 SEARCH: "pdf protection permissions preset" - backend permission resolver for the protected-copy presets exposed in the PDF workspace UI.
// CRITICAL for next agent:
// 1) Keep read-only as the default fallback so future callers remain safely restricted.
// 2) Review adds comment/fill/copy permissions without granting full document editing.
// 3) Do-not-break rule: editable is the only preset that should unlock modify/assemble permissions.
fn resolve_pdf_protection_permissions(preset: Option<&str>) -> Permissions {
    let normalized_preset = preset
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("read-only");

    if normalized_preset.eq_ignore_ascii_case("editable") {
        Permissions::PRINTABLE
            | Permissions::PRINTABLE_IN_HIGH_QUALITY
            | Permissions::COPYABLE
            | Permissions::COPYABLE_FOR_ACCESSIBILITY
            | Permissions::ANNOTABLE
            | Permissions::FILLABLE
            | Permissions::ASSEMBLABLE
            | Permissions::MODIFIABLE
    } else if normalized_preset.eq_ignore_ascii_case("review") {
        Permissions::PRINTABLE
            | Permissions::PRINTABLE_IN_HIGH_QUALITY
            | Permissions::COPYABLE
            | Permissions::COPYABLE_FOR_ACCESSIBILITY
            | Permissions::ANNOTABLE
            | Permissions::FILLABLE
    } else {
        Permissions::PRINTABLE
            | Permissions::PRINTABLE_IN_HIGH_QUALITY
            | Permissions::COPYABLE_FOR_ACCESSIBILITY
    }
}

fn build_pdf_protection_state<'a>(
    doc: &'a Document,
    owner_password: &'a str,
    user_password: &'a str,
    permissions_preset: Option<&str>,
) -> Result<EncryptionState, String> {
    let permissions = resolve_pdf_protection_permissions(permissions_preset);
    let crypt_filter: Arc<dyn CryptFilter> = Arc::new(Aes128CryptFilter);
    let requested_version = EncryptionVersion::V4 {
        document: doc,
        encrypt_metadata: true,
        crypt_filters: BTreeMap::from([(b"StdCF".to_vec(), crypt_filter)]),
        stream_filter: b"StdCF".to_vec(),
        string_filter: b"StdCF".to_vec(),
        owner_password,
        user_password,
        permissions,
    };

    EncryptionState::try_from(requested_version)
        .map_err(|error| format!("pdf_protection_state_failed: {}", error))
}

fn save_encrypted_pdf(doc: &mut Document, path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("pdf_create_parent_failed: {}", error))?;
        }
    }

    doc.save(path)
        .map_err(|error| format!("pdf_save_failed: {}", error))?;

    let metadata = fs::metadata(path)
        .map_err(|error| format!("pdf_metadata_failed: {}", error))?;
    if metadata.len() == 0 {
        return Err("pdf_save_empty".into());
    }

    Ok(())
}

fn create_signature_rect(page_box: [f32; 4]) -> [f32; 4] {
    let [left, bottom, right, top] = page_box;
    let page_width = (right - left).max(1.0);
    let page_height = (top - bottom).max(1.0);
    let rect_width = (page_width * 0.26).clamp(120.0, 220.0);
    let rect_height = (page_height * 0.08).clamp(42.0, 72.0);
    let margin_x = (page_width * 0.045).clamp(18.0, 36.0);
    let margin_y = (page_height * 0.045).clamp(18.0, 36.0);

    [
        right - rect_width - margin_x,
        bottom + margin_y,
        right - margin_x,
        bottom + margin_y + rect_height,
    ]
}

// 🔍 SEARCH: "pdf signature field rect" - converts a normalized widget rect from the workspace overlay into PDF page-space for field-anchored signing.
// CRITICAL for next agent:
// 1) Signature field overlays use the same normalized top-left coordinate system as annotations and form widgets.
// 2) This helper keeps signature-field placement separate from the default page-corner signature fallback.
// 3) Do-not-break rule: clamp normalized values into page bounds so malformed UI input cannot place the stamp outside the page box.
fn create_signature_rect_from_normalized(rect: &PdfNormalizedRectInput, page_box: [f32; 4]) -> [f32; 4] {
    create_pdf_rect_from_normalized(rect, page_box)
}

fn normalize_redaction_target_text(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn collect_decoded_operation_text(
    decoded_text: &mut String,
    encoding: &Encoding,
    operands: &[Object],
) -> Result<(), String> {
    for operand in operands {
        match operand {
            Object::String(bytes, _) => {
                decoded_text.push_str(
                    &Document::decode_text(encoding, bytes)
                        .map_err(|error| format!("pdf_redaction_decode_failed: {}", error))?,
                );
            }
            Object::Array(values) => {
                collect_decoded_operation_text(decoded_text, encoding, values)?;
                decoded_text.push(' ');
            }
            Object::Integer(value) => {
                if *value < -100 {
                    decoded_text.push(' ');
                }
            }
            Object::Real(value) => {
                if *value < -100.0 {
                    decoded_text.push(' ');
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn decode_text_operation_raw(operation: &Operation, encoding: &Encoding) -> Result<String, String> {
    let mut decoded_text = String::new();
    collect_decoded_operation_text(&mut decoded_text, encoding, &operation.operands)?;
    Ok(decoded_text)
}

// 🔍 SEARCH: "pdf native redaction split text" - combines consecutive decoded text-show fragments so native redaction can remove targets that were split across adjacent operators.
// CRITICAL for next agent:
// 1) This should stay normalization-based so split `Tj` / `TJ` fragments compare against the same frontend text-target strings.
// 2) Longer multi-operator matches should win before single-operator fallbacks so grouped text is removed as one logical target when possible.
// 3) Do-not-break rule: only consecutive text-show operators may be merged here; non-text operators still break the candidate group.
// 4) Raw decoded text must be joined before normalization so boundary whitespace from adjacent operators is not lost.
fn combine_redaction_text_fragments(raw_fragments: &[String]) -> String {
    normalize_redaction_target_text(&raw_fragments.join(""))
}

struct PdfRedactedTextGroupResolution {
    removed_indices: BTreeSet<usize>,
    matched_target_texts: BTreeSet<String>,
}

struct PdfRedactedTextFilterResult {
    removed_operation_count: usize,
    matched_target_texts: BTreeSet<String>,
}

fn resolve_redacted_text_group_indices(
    raw_decoded_group: &[String],
    normalized_group: &[String],
    target_texts: &BTreeSet<String>,
) -> PdfRedactedTextGroupResolution {
    let mut removed_indices = BTreeSet::new();
    let mut matched_target_texts = BTreeSet::new();
    if raw_decoded_group.is_empty() || normalized_group.is_empty() {
        return PdfRedactedTextGroupResolution {
            removed_indices,
            matched_target_texts,
        };
    }

    let mut start_index = 0usize;
    while start_index < raw_decoded_group.len() {
        let mut matched_window = None;
        for window_end in (start_index + 2..=raw_decoded_group.len()).rev() {
            let window_fragments = raw_decoded_group[start_index..window_end]
                .iter()
                .filter(|decoded_text| !decoded_text.trim().is_empty())
                .cloned()
                .collect::<Vec<_>>();
            if window_fragments.len() <= 1 {
                continue;
            }

            let combined_text = combine_redaction_text_fragments(&window_fragments);
            if !combined_text.is_empty() && target_texts.contains(&combined_text) {
                matched_window = Some((window_end, combined_text));
                break;
            }
        }

        if let Some((window_end, combined_text)) = matched_window {
            for index in start_index..window_end {
                removed_indices.insert(index);
            }
            matched_target_texts.insert(combined_text);
            start_index = window_end;
        } else {
            start_index += 1;
        }
    }

    for (index, decoded_text) in normalized_group.iter().enumerate() {
        if removed_indices.contains(&index) {
            continue;
        }
        if !decoded_text.is_empty() && target_texts.contains(decoded_text) {
            removed_indices.insert(index);
            matched_target_texts.insert(decoded_text.clone());
        }
    }

    PdfRedactedTextGroupResolution {
        removed_indices,
        matched_target_texts,
    }
}

fn flush_redacted_text_group(
    pending_text_group: &mut Vec<(Operation, String, String)>,
    target_texts: &BTreeSet<String>,
    filtered_operations: &mut Vec<Operation>,
    removed_count: &mut usize,
    matched_target_texts: &mut BTreeSet<String>,
) {
    if pending_text_group.is_empty() {
        return;
    }

    let raw_decoded_group = pending_text_group
        .iter()
        .map(|(_, raw_decoded_text, _)| raw_decoded_text.clone())
        .collect::<Vec<_>>();
    let normalized_group = pending_text_group
        .iter()
        .map(|(_, _, normalized_text)| normalized_text.clone())
        .collect::<Vec<_>>();
    let resolution = resolve_redacted_text_group_indices(
        &raw_decoded_group,
        &normalized_group,
        target_texts,
    );
    matched_target_texts.extend(resolution.matched_target_texts.iter().cloned());

    for (index, (operation, _, _)) in pending_text_group.drain(..).enumerate() {
        if resolution.removed_indices.contains(&index) {
            *removed_count += 1;
        } else {
            filtered_operations.push(operation);
        }
    }
}

fn filter_redacted_text_operations(
    doc: &Document,
    page_object_id: ObjectId,
    content: &mut Content<Vec<Operation>>,
    target_texts: &BTreeSet<String>,
) -> Result<PdfRedactedTextFilterResult, String> {
    if target_texts.is_empty() {
        return Ok(PdfRedactedTextFilterResult {
            removed_operation_count: 0,
            matched_target_texts: BTreeSet::new(),
        });
    }

    let encodings: BTreeMap<Vec<u8>, Encoding> = doc
        .get_page_fonts(page_object_id)
        .map_err(|error| format!("pdf_page_fonts_failed: {}", error))?
        .into_iter()
        .filter_map(|(name, font)| font.get_font_encoding(doc).ok().map(|encoding| (name, encoding)))
        .collect();

    let mut current_encoding: Option<&Encoding> = None;
    let mut removed_count = 0usize;
    let mut matched_target_texts = BTreeSet::new();
    let mut filtered_operations = Vec::with_capacity(content.operations.len());
    let mut pending_text_group = Vec::<(Operation, String, String)>::new();

    for operation in content.operations.drain(..) {
        match operation.operator.as_ref() {
            "Tf" => {
                flush_redacted_text_group(
                    &mut pending_text_group,
                    target_texts,
                    &mut filtered_operations,
                    &mut removed_count,
                    &mut matched_target_texts,
                );
                current_encoding = operation
                    .operands
                    .first()
                    .and_then(|operand| operand.as_name().ok())
                    .and_then(|font_name| encodings.get(font_name));
                filtered_operations.push(operation);
            }
            "Tj" | "TJ" | "'" | "\"" => {
                match current_encoding {
                    Some(encoding) => {
                        let raw_decoded_text = decode_text_operation_raw(&operation, encoding)?;
                        let decoded_text = normalize_redaction_target_text(raw_decoded_text.trim());
                        if decoded_text.is_empty() {
                            flush_redacted_text_group(
                                &mut pending_text_group,
                                target_texts,
                                &mut filtered_operations,
                                &mut removed_count,
                                &mut matched_target_texts,
                            );
                            filtered_operations.push(operation);
                        } else {
                            pending_text_group.push((operation, raw_decoded_text, decoded_text));
                        }
                    }
                    None => {
                        flush_redacted_text_group(
                            &mut pending_text_group,
                            target_texts,
                            &mut filtered_operations,
                            &mut removed_count,
                            &mut matched_target_texts,
                        );
                        filtered_operations.push(operation);
                    }
                }
            }
            _ => {
                flush_redacted_text_group(
                    &mut pending_text_group,
                    target_texts,
                    &mut filtered_operations,
                    &mut removed_count,
                    &mut matched_target_texts,
                );
                filtered_operations.push(operation);
            }
        }
    }

    flush_redacted_text_group(
        &mut pending_text_group,
        target_texts,
        &mut filtered_operations,
        &mut removed_count,
        &mut matched_target_texts,
    );

    content.operations = filtered_operations;
    Ok(PdfRedactedTextFilterResult {
        removed_operation_count: removed_count,
        matched_target_texts,
    })
}

fn append_native_redaction_boxes(
    content: &mut Content<Vec<Operation>>,
    rects: &[PdfNormalizedRectInput],
    page_box: [f32; 4],
) {
    if rects.is_empty() {
        return;
    }

    content.operations.push(Operation::new("q", vec![]));
    content.operations.push(Operation::new(
        "rg",
        vec![Object::Real(0.0), Object::Real(0.0), Object::Real(0.0)],
    ));

    for rect in rects {
        let pdf_rect = create_pdf_rect_from_normalized(rect, page_box);
        let width = (pdf_rect[2] - pdf_rect[0]).abs();
        let height = (pdf_rect[3] - pdf_rect[1]).abs();
        if width <= 0.0 || height <= 0.0 {
            continue;
        }
        content.operations.push(Operation::new(
            "re",
            vec![
                Object::Real(pdf_rect[0]),
                Object::Real(pdf_rect[1]),
                Object::Real(width),
                Object::Real(height),
            ],
        ));
        content.operations.push(Operation::new("f", vec![]));
    }

    content.operations.push(Operation::new("Q", vec![]));
}

// 🔍 SEARCH: "pdf native redaction annotation cleanup" - removes overlapping page annotations/widgets so native redacted exports do not leave interactive hotspots inside blackout regions.
// CRITICAL for next agent:
// 1) This only strips annotations whose PDF-space `/Rect` overlaps the native redaction boxes on the same page.
// 2) Keep the page `Annots` array in sync with removed objects so redacted copies do not retain stale widget/link references.
// 3) Do-not-break rule: unresolved/malformed annotation entries should be preserved instead of causing the whole redaction export to fail.
fn pdf_rects_intersect(left: [f32; 4], right: [f32; 4]) -> bool {
    left[0] < right[2] && left[2] > right[0] && left[1] < right[3] && left[3] > right[1]
}

fn object_to_pdf_rect(doc: &Document, object: &Object) -> Option<[f32; 4]> {
    let values = match resolve_object(doc, object)? {
        Object::Array(values) if values.len() >= 4 => values,
        _ => return None,
    };

    let left = values.first().and_then(object_to_f32)?;
    let bottom = values.get(1).and_then(object_to_f32)?;
    let right = values.get(2).and_then(object_to_f32)?;
    let top = values.get(3).and_then(object_to_f32)?;
    Some([
        left.min(right),
        bottom.min(top),
        left.max(right),
        bottom.max(top),
    ])
}

fn remove_page_annotations_in_rects(
    doc: &mut Document,
    page_object_id: ObjectId,
    redaction_rects: &[[f32; 4]],
) -> Result<BTreeSet<ObjectId>, String> {
    if redaction_rects.is_empty() {
        return Ok(BTreeSet::new());
    }

    let existing_annots = {
        let page_object = doc
            .get_object(page_object_id)
            .map_err(|error| format!("pdf_page_lookup_failed: {}", error))?;
        let page_dict = page_object
            .as_dict()
            .map_err(|error| format!("pdf_page_dict_failed: {}", error))?;
        clone_page_annots(doc, page_dict)
    };

    if existing_annots.is_empty() {
        return Ok(BTreeSet::new());
    }

    let mut kept_annots = Vec::with_capacity(existing_annots.len());
    let mut removed_annotation_ids = BTreeSet::<ObjectId>::new();

    for annotation in existing_annots {
        let should_remove = match &annotation {
            Object::Reference(annotation_object_id) => {
                let overlaps_redaction = doc
                    .get_object(*annotation_object_id)
                    .ok()
                    .and_then(|object| object.as_dict().ok())
                    .and_then(|dict| dict.get(b"Rect").ok())
                    .and_then(|rect| object_to_pdf_rect(doc, rect))
                    .map(|annotation_rect| {
                        redaction_rects
                            .iter()
                            .any(|redaction_rect| pdf_rects_intersect(annotation_rect, *redaction_rect))
                    })
                    .unwrap_or(false);
                if overlaps_redaction {
                    removed_annotation_ids.insert(*annotation_object_id);
                }
                overlaps_redaction
            }
            _ => false,
        };

        if !should_remove {
            kept_annots.push(annotation);
        }
    }

    let page_object = doc
        .get_object_mut(page_object_id)
        .map_err(|error| format!("pdf_page_lookup_failed: {}", error))?;
    let page_dict = page_object
        .as_dict_mut()
        .map_err(|error| format!("pdf_page_dict_failed: {}", error))?;

    if kept_annots.is_empty() {
        page_dict.remove(b"Annots");
    } else {
        page_dict.set("Annots", Object::Array(kept_annots));
    }

    for annotation_object_id in &removed_annotation_ids {
        doc.objects.remove(annotation_object_id);
    }

    Ok(removed_annotation_ids)
}

fn filter_reference_array_items(items: &[Object], keep_object_ids: &BTreeSet<ObjectId>) -> Vec<Object> {
    items
        .iter()
        .filter(|item| match item {
            Object::Reference(object_id) => keep_object_ids.contains(object_id),
            _ => true,
        })
        .cloned()
        .collect()
}

fn filter_reference_array_removing_items(items: &[Object], removed_object_ids: &BTreeSet<ObjectId>) -> Vec<Object> {
    items
        .iter()
        .filter(|item| match item {
            Object::Reference(object_id) => !removed_object_ids.contains(object_id),
            _ => true,
        })
        .cloned()
        .collect()
}

fn resolve_optional_acroform_object_id(doc: &mut Document) -> Result<Option<ObjectId>, String> {
    let catalog_object_id = resolve_catalog_object_id(doc)?;
    let acroform_object = {
        let catalog_object = doc
            .get_object(catalog_object_id)
            .map_err(|error| format!("pdf_catalog_lookup_failed: {}", error))?;
        let catalog_dict = catalog_object
            .as_dict()
            .map_err(|error| format!("pdf_catalog_dict_failed: {}", error))?;
        match catalog_dict.get(b"AcroForm") {
            Ok(object) => object.clone(),
            Err(_) => return Ok(None),
        }
    };

    match acroform_object {
        Object::Reference(object_id) => Ok(Some(object_id)),
        Object::Dictionary(dictionary) => {
            let object_id = next_object_id(doc);
            doc.objects.insert(object_id, Object::Dictionary(dictionary));
            let catalog_object = doc
                .get_object_mut(catalog_object_id)
                .map_err(|error| format!("pdf_catalog_lookup_failed: {}", error))?;
            let catalog_dict = catalog_object
                .as_dict_mut()
                .map_err(|error| format!("pdf_catalog_dict_failed: {}", error))?;
            catalog_dict.set("AcroForm", object_id);
            Ok(Some(object_id))
        }
        _ => Err("pdf_acroform_invalid".into()),
    }
}

fn is_widget_field_dictionary(dictionary: &Dictionary) -> bool {
    dictionary
        .get(b"Subtype")
        .ok()
        .and_then(|value| value.as_name().ok())
        .map(|value| value == b"Widget")
        .unwrap_or(false)
        || dictionary.get(b"Rect").is_ok()
}

// 🔍 SEARCH: "pdf native redaction acroform cleanup" - prunes stale AcroForm field/widget references after native redaction removes overlapping widget annotations.
// CRITICAL for next agent:
// 1) Page-level widget removal is not enough; stale refs in `AcroForm.Fields` / `Kids` / `CO` must also be pruned from the saved native copy.
// 2) Parent field dictionaries should collapse away only when every child widget/field was removed and the parent is not itself a terminal widget.
// 3) Do-not-break rule: malformed/non-reference array items should be preserved so cleanup stays defensive instead of destructive.
fn prune_acroform_field_tree(
    doc: &mut Document,
    object_id: ObjectId,
    removed_annotation_ids: &BTreeSet<ObjectId>,
    pruned_field_ids: &mut BTreeSet<ObjectId>,
) -> Result<bool, String> {
    if removed_annotation_ids.contains(&object_id) || !doc.objects.contains_key(&object_id) {
        pruned_field_ids.insert(object_id);
        return Ok(false);
    }

    let (existing_kids, kid_refs, is_widget_field) = {
        let object = doc
            .get_object(object_id)
            .map_err(|error| format!("pdf_form_field_lookup_failed: {}", error))?;
        let dictionary = object
            .as_dict()
            .map_err(|error| format!("pdf_form_field_dict_failed: {}", error))?;
        let existing_kids = dictionary.get(b"Kids").ok().and_then(|value| value.as_array().ok()).cloned();
        let kid_refs = existing_kids
            .as_ref()
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| match item {
                        Object::Reference(object_id) => Some(*object_id),
                        _ => None,
                    })
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        (existing_kids, kid_refs, is_widget_field_dictionary(dictionary))
    };

    let mut kept_kid_ids = BTreeSet::<ObjectId>::new();
    for kid_id in kid_refs {
        if prune_acroform_field_tree(doc, kid_id, removed_annotation_ids, pruned_field_ids)? {
            kept_kid_ids.insert(kid_id);
        }
    }

    let mut keep_object = true;
    if let Some(existing_kids) = existing_kids {
        let filtered_kids = filter_reference_array_items(&existing_kids, &kept_kid_ids);
        let has_children_after_prune = !filtered_kids.is_empty();

        let object = doc
            .get_object_mut(object_id)
            .map_err(|error| format!("pdf_form_field_lookup_failed: {}", error))?;
        let dictionary = object
            .as_dict_mut()
            .map_err(|error| format!("pdf_form_field_dict_failed: {}", error))?;
        if has_children_after_prune {
            dictionary.set("Kids", Object::Array(filtered_kids));
        } else {
            dictionary.remove(b"Kids");
            if !is_widget_field {
                keep_object = false;
            }
        }
    }

    if !keep_object {
        doc.objects.remove(&object_id);
        pruned_field_ids.insert(object_id);
        return Ok(false);
    }

    Ok(true)
}

fn prune_acroform_removed_annotation_refs(
    doc: &mut Document,
    removed_annotation_ids: &BTreeSet<ObjectId>,
) -> Result<usize, String> {
    if removed_annotation_ids.is_empty() {
        return Ok(0);
    }

    let acroform_object_id = match resolve_optional_acroform_object_id(doc)? {
        Some(object_id) => object_id,
        None => return Ok(0),
    };

    let existing_fields = {
        let acroform_object = doc
            .get_object(acroform_object_id)
            .map_err(|error| format!("pdf_acroform_lookup_failed: {}", error))?;
        let acroform_dict = acroform_object
            .as_dict()
            .map_err(|error| format!("pdf_acroform_dict_failed: {}", error))?;
        match acroform_dict.get(b"Fields").ok().and_then(|value| value.as_array().ok()).cloned() {
            Some(fields) => fields,
            None => return Ok(0),
        }
    };

    let mut kept_root_field_ids = BTreeSet::<ObjectId>::new();
    let mut pruned_field_ids = BTreeSet::<ObjectId>::new();
    for field_object_id in existing_fields.iter().filter_map(|item| match item {
        Object::Reference(object_id) => Some(*object_id),
        _ => None,
    }) {
        if prune_acroform_field_tree(doc, field_object_id, removed_annotation_ids, &mut pruned_field_ids)? {
            kept_root_field_ids.insert(field_object_id);
        }
    }

    let filtered_fields = filter_reference_array_items(&existing_fields, &kept_root_field_ids);
    let existing_calculation_order = {
        let acroform_object = doc
            .get_object(acroform_object_id)
            .map_err(|error| format!("pdf_acroform_lookup_failed: {}", error))?;
        let acroform_dict = acroform_object
            .as_dict()
            .map_err(|error| format!("pdf_acroform_dict_failed: {}", error))?;
        acroform_dict.get(b"CO").ok().and_then(|value| value.as_array().ok()).cloned()
    };
    let filtered_calculation_order = existing_calculation_order
        .as_ref()
        .map(|items| filter_reference_array_removing_items(items, &pruned_field_ids));
    let acroform_object = doc
        .get_object_mut(acroform_object_id)
        .map_err(|error| format!("pdf_acroform_lookup_failed: {}", error))?;
    let acroform_dict = acroform_object
        .as_dict_mut()
        .map_err(|error| format!("pdf_acroform_dict_failed: {}", error))?;
    if filtered_fields.is_empty() {
        acroform_dict.remove(b"Fields");
    } else {
        acroform_dict.set("Fields", Object::Array(filtered_fields));
    }
    if let Some(filtered_calculation_order) = filtered_calculation_order {
        if filtered_calculation_order.is_empty() {
            acroform_dict.remove(b"CO");
        } else {
            acroform_dict.set("CO", Object::Array(filtered_calculation_order));
        }
    }

    Ok(pruned_field_ids.len())
}

// 🔍 SEARCH: "pdf native redaction" - text-aware native redaction path that removes matching text-show content groups and draws vector redaction boxes.
// CRITICAL for next agent:
// 1) This preserves the native PDF page content outside redacted chunks instead of rasterizing the whole document.
// 2) Matching now spans quote-style operators and consecutive adjacent text-show fragments when their normalized combined text matches a fully covered target, while overlapping page annotations/widgets and stale AcroForm refs are also stripped from redacted regions.
// 3) Native export must fail back to the raster-safe path when any intended text target could not be structurally removed on a page.
// 4) Do-not-break rule: always append black fill boxes after successful text/annotation filtering so the saved copy visibly stays redacted.
fn apply_native_redactions(doc: &mut Document, pages: Vec<PdfNativeRedactionPageInput>) -> Result<(), String> {
    if pages.is_empty() {
        return Err("pdf_native_redaction_pages_empty".into());
    }

    let page_map = doc.get_pages();
    let mut normalized_pages = BTreeMap::<u32, (Vec<PdfNormalizedRectInput>, BTreeSet<String>)>::new();

    for page in pages {
        let entry = normalized_pages
            .entry(page.page_number)
            .or_insert_with(|| (Vec::new(), BTreeSet::new()));
        entry.0.extend(page.rects.into_iter().filter(|rect| rect.width > 0.0 && rect.height > 0.0));
        for target in page.text_targets {
            let normalized_text = normalize_redaction_target_text(target.text.trim());
            if !normalized_text.is_empty() {
                entry.1.insert(normalized_text);
            }
        }
    }

    let total_target_count: usize = normalized_pages.values().map(|(_, targets)| targets.len()).sum();
    if total_target_count == 0 {
        return Err("pdf_native_redaction_no_text_targets".into());
    }

    for (page_number, (rects, target_texts)) in normalized_pages {
        if rects.is_empty() {
            continue;
        }
        let page_object_id = *page_map
            .get(&page_number)
            .ok_or_else(|| format!("pdf_page_out_of_range: {}", page_number))?;
        let page_box = resolve_page_box_for_object(doc, page_object_id)?;
        let pdf_rects = rects
            .iter()
            .map(|rect| create_pdf_rect_from_normalized(rect, page_box))
            .collect::<Vec<_>>();
        let mut content = doc
            .get_and_decode_page_content(page_object_id)
            .map_err(|error| format!("pdf_page_content_decode_failed: {}", error))?;

        let text_filter_result =
            filter_redacted_text_operations(doc, page_object_id, &mut content, &target_texts)?;
        if !target_texts.is_empty() {
            let unmatched_target_count = target_texts
                .difference(&text_filter_result.matched_target_texts)
                .count();
            if unmatched_target_count > 0 || text_filter_result.removed_operation_count == 0 {
                return Err(format!(
                    "Native redaction could not structurally remove all covered text targets on page {}. Use Save redacted copy for the raster-safe export.",
                    page_number
                ));
            }
        }
        let removed_annotation_ids = remove_page_annotations_in_rects(doc, page_object_id, &pdf_rects)?;
        let _removed_field_count = prune_acroform_removed_annotation_refs(doc, &removed_annotation_ids)?;
        append_native_redaction_boxes(&mut content, &rects, page_box);

        let modified_content = content
            .encode()
            .map_err(|error| format!("pdf_page_content_encode_failed: {}", error))?;
        doc.change_page_content(page_object_id, modified_content)
            .map_err(|error| format!("pdf_page_content_replace_failed: {}", error))?;
    }

    Ok(())
}

fn object_to_string_value(object: &Object) -> Option<String> {
    match object {
        Object::String(bytes, _) => Some(String::from_utf8_lossy(bytes).to_string()),
        Object::Name(bytes) => Some(String::from_utf8_lossy(bytes).to_string()),
        _ => None,
    }
}

fn normalize_form_fill_kind(kind: &str) -> &str {
    if kind.eq_ignore_ascii_case("checkbox") {
        "checkbox"
    } else if kind.eq_ignore_ascii_case("radio") {
        "radio"
    } else if kind.eq_ignore_ascii_case("choice") || kind.eq_ignore_ascii_case("select") {
        "choice"
    } else {
        "text"
    }
}

fn resolve_catalog_object_id(doc: &Document) -> Result<ObjectId, String> {
    let root = doc
        .trailer
        .get(b"Root")
        .map_err(|error| format!("pdf_root_missing: {}", error))?;
    match root {
        Object::Reference(object_id) => Ok(*object_id),
        _ => Err("pdf_root_invalid".into()),
    }
}

fn ensure_acroform_object_id(doc: &mut Document) -> Result<ObjectId, String> {
    let catalog_object_id = resolve_catalog_object_id(doc)?;
    let acroform_object = {
        let catalog_object = doc
            .get_object(catalog_object_id)
            .map_err(|error| format!("pdf_catalog_lookup_failed: {}", error))?;
        let catalog_dict = catalog_object
            .as_dict()
            .map_err(|error| format!("pdf_catalog_dict_failed: {}", error))?;
        catalog_dict
            .get(b"AcroForm")
            .cloned()
            .map_err(|error| format!("pdf_acroform_missing: {}", error))?
    };

    match acroform_object {
        Object::Reference(object_id) => Ok(object_id),
        Object::Dictionary(dictionary) => {
            let object_id = next_object_id(doc);
            doc.objects.insert(object_id, Object::Dictionary(dictionary));
            let catalog_object = doc
                .get_object_mut(catalog_object_id)
                .map_err(|error| format!("pdf_catalog_lookup_failed: {}", error))?;
            let catalog_dict = catalog_object
                .as_dict_mut()
                .map_err(|error| format!("pdf_catalog_dict_failed: {}", error))?;
            catalog_dict.set("AcroForm", object_id);
            Ok(object_id)
        }
        _ => Err("pdf_acroform_invalid".into()),
    }
}

fn dictionary_object_refs(dictionary: &Dictionary, key: &[u8]) -> Vec<ObjectId> {
    dictionary
        .get(key)
        .ok()
        .and_then(|value| value.as_array().ok())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| match item {
                    Object::Reference(object_id) => Some(*object_id),
                    _ => None,
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

fn build_full_field_name(parent_name: Option<String>, local_name: Option<String>) -> Option<String> {
    match (parent_name, local_name) {
        (Some(parent), Some(local)) if parent.is_empty() => Some(local),
        (Some(parent), Some(local)) if local.is_empty() => Some(parent),
        (Some(parent), Some(local)) => Some(format!("{}.{}", parent, local)),
        (Some(parent), None) => Some(parent),
        (None, Some(local)) => Some(local),
        (None, None) => None,
    }
}

fn button_export_name(doc: &Document, dictionary: &Dictionary) -> Option<String> {
    let normal_appearance = dictionary
        .get(b"AP")
        .ok()
        .and_then(|value| resolve_dictionary(doc, value))
        .and_then(|dictionary| dictionary.get(b"N").ok())
        .and_then(|value| resolve_dictionary(doc, value))?;

    normal_appearance.iter().find_map(|(key, _)| {
        if key == b"Off" {
            None
        } else {
            Some(String::from_utf8_lossy(key).to_string())
        }
    })
}

fn apply_form_fill_to_dictionary(
    dictionary: &mut Dictionary,
    field_type: &str,
    fill: &PdfFormFieldValueInput,
    export_name: Option<&str>,
) {
    let _page_number_hint = fill.page_number;

    if field_type == "Btn" {
        match normalize_form_fill_kind(&fill.kind) {
            "checkbox" => {
                let state = if fill.checked.unwrap_or(false) {
                    export_name.unwrap_or("Yes")
                } else {
                    "Off"
                };
                dictionary.set("V", Object::Name(state.as_bytes().to_vec()));
                dictionary.set("AS", Object::Name(state.as_bytes().to_vec()));
                return;
            }
            "radio" => {
                let selected_value = fill.value.clone().unwrap_or_default();
                let value_state = if selected_value.trim().is_empty() {
                    "Off".to_string()
                } else {
                    selected_value
                };
                dictionary.set("V", Object::Name(value_state.as_bytes().to_vec()));
                if let Some(widget_state) = export_name {
                    let appearance_state = if value_state == widget_state {
                        widget_state
                    } else {
                        "Off"
                    };
                    dictionary.set("AS", Object::Name(appearance_state.as_bytes().to_vec()));
                }
                return;
            }
            _ => {}
        }
    }

    if field_type == "Tx" {
        let value = fill.value.clone().unwrap_or_default();
        dictionary.set("V", Object::string_literal(value.clone()));
        dictionary.set("DV", Object::string_literal(value));
        return;
    }

    if field_type == "Ch" && normalize_form_fill_kind(&fill.kind) == "choice" {
        if let Some(values) = fill.values.clone() {
            let object_values = values
                .into_iter()
                .map(Object::string_literal)
                .collect::<Vec<_>>();
            dictionary.set("V", Object::Array(object_values.clone()));
            dictionary.set("DV", Object::Array(object_values));
            return;
        }

        let value = fill.value.clone().unwrap_or_default();
        dictionary.set("V", Object::string_literal(value.clone()));
        dictionary.set("DV", Object::string_literal(value));
    }
}

// 🔍 SEARCH: "pdf form fill tree" - recursively walks AcroForm field dictionaries so workspace form values can be written back into a derived PDF.
// CRITICAL for next agent:
// 1) Field names can be inherited through parent/kid chains, so traversal must preserve the composed dotted field path.
// 2) Checkbox widgets need both /V and /AS updated or many viewers will not show the checked state.
// 3) Do-not-break rule: unsupported field types must be ignored quietly so basic text/checkbox filling still succeeds on mixed PDFs.
fn fill_form_field_tree(
    doc: &mut Document,
    object_id: ObjectId,
    parent_name: Option<String>,
    inherited_field_type: Option<String>,
    fields_by_name: &BTreeMap<String, PdfFormFieldValueInput>,
) -> Result<(), String> {
    let (full_name, field_type, kid_refs, export_name) = {
        let object = doc
            .get_object(object_id)
            .map_err(|error| format!("pdf_form_field_lookup_failed: {}", error))?;
        let dictionary = object
            .as_dict()
            .map_err(|error| format!("pdf_form_field_dict_failed: {}", error))?;

        let local_name = dictionary.get(b"T").ok().and_then(object_to_string_value);
        let full_name = build_full_field_name(parent_name.clone(), local_name);
        let field_type = dictionary
            .get(b"FT")
            .ok()
            .and_then(object_to_string_value)
            .or(inherited_field_type.clone());
        let kid_refs = dictionary_object_refs(dictionary, b"Kids");
        let export_name = if field_type.as_deref() == Some("Btn") {
            button_export_name(doc, dictionary)
        } else {
            None
        };

        (full_name, field_type, kid_refs, export_name)
    };

    if let (Some(field_name), Some(field_type)) = (full_name.clone(), field_type.clone()) {
        if let Some(fill) = fields_by_name.get(&field_name) {
            let object = doc
                .get_object_mut(object_id)
                .map_err(|error| format!("pdf_form_field_lookup_failed: {}", error))?;
            let dictionary = object
                .as_dict_mut()
                .map_err(|error| format!("pdf_form_field_dict_failed: {}", error))?;
            apply_form_fill_to_dictionary(dictionary, &field_type, fill, export_name.as_deref());
        }
    }

    for kid_object_id in kid_refs {
        fill_form_field_tree(
            doc,
            kid_object_id,
            full_name.clone(),
            field_type.clone(),
            fields_by_name,
        )?;
    }

    Ok(())
}

fn fill_pdf_form_fields(doc: &mut Document, fields: Vec<PdfFormFieldValueInput>) -> Result<(), String> {
    if fields.is_empty() {
        return Err("pdf_form_fields_empty".into());
    }

    let fields_by_name = fields
        .into_iter()
        .filter(|field| !field.name.trim().is_empty())
        .fold(BTreeMap::<String, PdfFormFieldValueInput>::new(), |mut map, field| {
            map.insert(field.name.trim().to_string(), field);
            map
        });

    if fields_by_name.is_empty() {
        return Err("pdf_form_fields_empty".into());
    }

    let acroform_object_id = ensure_acroform_object_id(doc)?;
    let field_refs = {
        let acroform_object = doc
            .get_object(acroform_object_id)
            .map_err(|error| format!("pdf_acroform_lookup_failed: {}", error))?;
        let acroform_dict = acroform_object
            .as_dict()
            .map_err(|error| format!("pdf_acroform_dict_failed: {}", error))?;
        dictionary_object_refs(acroform_dict, b"Fields")
    };

    if field_refs.is_empty() {
        return Err("pdf_form_fields_missing".into());
    }

    {
        let acroform_object = doc
            .get_object_mut(acroform_object_id)
            .map_err(|error| format!("pdf_acroform_lookup_failed: {}", error))?;
        let acroform_dict = acroform_object
            .as_dict_mut()
            .map_err(|error| format!("pdf_acroform_dict_failed: {}", error))?;
        acroform_dict.set("NeedAppearances", Object::Boolean(true));
    }

    for field_object_id in field_refs {
        fill_form_field_tree(doc, field_object_id, None, None, &fields_by_name)?;
    }

    Ok(())
}

// 🔍 SEARCH: "pdf signature stamp export" - embeds a visible non-cryptographic signature stamp onto a focused page in a derived output PDF
// CRITICAL for next agent:
// 1) This is a visible signature/export stamp, not a cryptographic digital signing workflow.
// 2) The stamp is implemented as a FreeText annotation with its own default resources so viewers can render it without mutating page content streams.
// 3) Do-not-break rule: append into existing `Annots` arrays instead of replacing them, or exported documents may lose prior annotations.
fn export_pdf_signature_stamp(
    doc: &mut Document,
    page_number: u32,
    label: String,
    rect_override: Option<PdfNormalizedRectInput>,
) -> Result<(), String> {
    let normalized_pages = normalize_requested_pages(doc, &[page_number])?;
    let target_page_number = *normalized_pages
        .first()
        .ok_or_else(|| "pdf_pages_empty".to_string())?;
    let page_map = doc.get_pages();
    let page_object_id = *page_map
        .get(&target_page_number)
        .ok_or_else(|| format!("pdf_page_out_of_range: {}", target_page_number))?;

    let (page_box, mut page_annots) = {
        let page_object = doc
            .get_object(page_object_id)
            .map_err(|error| format!("pdf_page_lookup_failed: {}", error))?;
        let page_dict = page_object
            .as_dict()
            .map_err(|error| format!("pdf_page_dict_failed: {}", error))?;
        (resolve_page_box(doc, page_dict), clone_page_annots(doc, page_dict))
    };

    let rect = rect_override
        .as_ref()
        .map(|rect| create_signature_rect_from_normalized(rect, page_box))
        .unwrap_or_else(|| create_signature_rect(page_box));
    let annotation_object_id = next_object_id(doc);

    let mut font_dict = Dictionary::new();
    font_dict.set("Type", Object::Name(b"Font".to_vec()));
    font_dict.set("Subtype", Object::Name(b"Type1".to_vec()));
    font_dict.set("BaseFont", Object::Name(b"Helvetica-Bold".to_vec()));

    let mut dr_font_dict = Dictionary::new();
    dr_font_dict.set("Helv", Object::Dictionary(font_dict));
    let mut dr_dict = Dictionary::new();
    dr_dict.set("Font", Object::Dictionary(dr_font_dict));

    let mut border_style = Dictionary::new();
    border_style.set("Type", Object::Name(b"Border".to_vec()));
    border_style.set("W", Object::Integer(1));
    border_style.set("S", Object::Name(b"S".to_vec()));

    let escaped_label = label
        .replace('\\', "\\\\")
        .replace('(', "\\(")
        .replace(')', "\\)");

    let mut annotation_dict = Dictionary::new();
    annotation_dict.set("Type", Object::Name(b"Annot".to_vec()));
    annotation_dict.set("Subtype", Object::Name(b"FreeText".to_vec()));
    annotation_dict.set(
        "Rect",
        Object::Array(vec![
            Object::Real(rect[0]),
            Object::Real(rect[1]),
            Object::Real(rect[2]),
            Object::Real(rect[3]),
        ]),
    );
    annotation_dict.set("Contents", Object::string_literal(escaped_label.clone()));
    annotation_dict.set("DA", Object::string_literal("/Helv 12 Tf 0.13 0.24 0.60 rg"));
    annotation_dict.set("Q", Object::Integer(1));
    annotation_dict.set(
        "C",
        Object::Array(vec![Object::Real(0.82), Object::Real(0.90), Object::Real(1.0)]),
    );
    annotation_dict.set(
        "BS",
        Object::Dictionary(border_style),
    );
    annotation_dict.set(
        "Border",
        Object::Array(vec![Object::Integer(0), Object::Integer(0), Object::Integer(1)]),
    );
    annotation_dict.set("DR", Object::Dictionary(dr_dict));
    annotation_dict.set("NM", Object::string_literal(format!("filesup-signature-{}", target_page_number)));
    annotation_dict.set("M", Object::string_literal("D:20260521000000Z"));
    annotation_dict.set("T", Object::string_literal("filesUp Signature"));

    doc.objects
        .insert(annotation_object_id, Object::Dictionary(annotation_dict));
    page_annots.push(Object::Reference(annotation_object_id));

    let page_object = doc
        .get_object_mut(page_object_id)
        .map_err(|error| format!("pdf_page_lookup_failed: {}", error))?;
    let page_dict = page_object
        .as_dict_mut()
        .map_err(|error| format!("pdf_page_dict_failed: {}", error))?;
    page_dict.set("Annots", Object::Array(page_annots));

    Ok(())
}

// 🔍 SEARCH: "pdf annotation export" - embeds local workspace highlight/box/note annotations as real PDF annotations in a derived output file
// CRITICAL for next agent:
// 1) Export is non-destructive by default and always writes a derived annotated PDF path unless the user chooses another destination.
// 2) Normalized UI annotation coordinates are converted into PDF page-space rectangles here, not on the frontend.
// 3) Do-not-break rule: preserve existing page annotations by appending to `Annots` instead of replacing the array outright.
fn export_pdf_highlights(
    doc: &mut Document,
    annotations: Vec<PdfHighlightAnnotationInput>,
) -> Result<(), String> {
    if annotations.is_empty() {
        return Err("pdf_annotations_empty".into());
    }

    let mut annotations_by_page = BTreeMap::<u32, Vec<PdfHighlightAnnotationInput>>::new();
    for annotation in annotations {
        annotations_by_page
            .entry(annotation.page_number)
            .or_default()
            .push(annotation);
    }

    let page_map = doc.get_pages();
    for (page_number, page_annotations) in annotations_by_page {
        let page_object_id = *page_map
            .get(&page_number)
            .ok_or_else(|| format!("pdf_page_out_of_range: {}", page_number))?;

        let (page_box, mut page_annots) = {
            let page_object = doc
                .get_object(page_object_id)
                .map_err(|error| format!("pdf_page_lookup_failed: {}", error))?;
            let page_dict = page_object
                .as_dict()
                .map_err(|error| format!("pdf_page_dict_failed: {}", error))?;
            (resolve_page_box(doc, page_dict), clone_page_annots(doc, page_dict))
        };

        for annotation in page_annotations {
            let rect = create_pdf_highlight_rect(&annotation, page_box);
            let color = parse_annotation_color(&annotation.color);
            let annotation_kind = normalize_annotation_kind(&annotation.kind);
            let annotation_object_id = next_object_id(doc);

            let mut annotation_dict = Dictionary::new();
            annotation_dict.set("Type", Object::Name(b"Annot".to_vec()));
            annotation_dict.set(
                "Rect",
                Object::Array(vec![
                    Object::Real(rect[0]),
                    Object::Real(rect[1]),
                    Object::Real(rect[2]),
                    Object::Real(rect[3]),
                ]),
            );
            annotation_dict.set(
                "C",
                Object::Array(color.into_iter().map(Object::Real).collect()),
            );
            if annotation_kind == "note" || annotation_kind == "stamp" || annotation_kind == "signature" {
                let escaped_text = escape_pdf_literal(
                    annotation
                        .text
                        .as_deref()
                        .filter(|value| !value.trim().is_empty())
                        .unwrap_or(
                            if annotation_kind == "stamp" {
                                "APPROVED"
                            } else if annotation_kind == "signature" {
                                "Signed"
                            } else {
                                "Note"
                            },
                        ),
                );

                let mut font_dict = Dictionary::new();
                font_dict.set("Type", Object::Name(b"Font".to_vec()));
                font_dict.set("Subtype", Object::Name(b"Type1".to_vec()));
                font_dict.set(
                    "BaseFont",
                    Object::Name(
                        if annotation_kind == "stamp" {
                            b"Helvetica-Bold".to_vec()
                        } else if annotation_kind == "signature" {
                            b"Helvetica-Oblique".to_vec()
                        } else {
                            b"Helvetica".to_vec()
                        },
                    ),
                );

                let mut dr_font_dict = Dictionary::new();
                dr_font_dict.set("Helv", Object::Dictionary(font_dict));
                let mut dr_dict = Dictionary::new();
                dr_dict.set("Font", Object::Dictionary(dr_font_dict));

                let mut border_style = Dictionary::new();
                border_style.set("Type", Object::Name(b"Border".to_vec()));
                border_style.set("W", Object::Integer(1));
                border_style.set("S", Object::Name(b"S".to_vec()));

                annotation_dict.set("Subtype", Object::Name(b"FreeText".to_vec()));
                annotation_dict.set("Contents", Object::string_literal(escaped_text));
                annotation_dict.set(
                    "DA",
                    Object::string_literal(
                        if annotation_kind == "stamp" {
                            "/Helv 12 Tf 0.94 0.27 0.27 rg"
                        } else if annotation_kind == "signature" {
                            "/Helv 14 Tf 0.11 0.31 0.85 rg"
                        } else {
                            "/Helv 10 Tf 0.36 0.25 0.08 rg"
                        },
                    ),
                );
                annotation_dict.set(
                    "Q",
                    Object::Integer(if annotation_kind == "stamp" { 1 } else { 0 }),
                );
                annotation_dict.set("BS", Object::Dictionary(border_style));
                annotation_dict.set(
                    "Border",
                    Object::Array(vec![
                        Object::Integer(0),
                        Object::Integer(0),
                        Object::Integer(if annotation_kind == "stamp" {
                            2
                        } else if annotation_kind == "signature" {
                            1
                        } else {
                            1
                        }),
                    ]),
                );
                annotation_dict.set("DR", Object::Dictionary(dr_dict));
                annotation_dict.set(
                    "NM",
                    Object::string_literal(format!(
                        "filesup-{}-{}-{}",
                        if annotation_kind == "stamp" {
                            "stamp"
                        } else if annotation_kind == "signature" {
                            "signature"
                        } else {
                            "note"
                        },
                        page_number,
                        annotation_object_id.0
                    )),
                );
                annotation_dict.set(
                    "T",
                    Object::string_literal(
                        if annotation_kind == "stamp" {
                            "filesUp Stamp"
                        } else if annotation_kind == "signature" {
                            "filesUp Signature"
                        } else {
                            "filesUp Note"
                        },
                    ),
                );
                if annotation_kind == "stamp" {
                    annotation_dict.set(
                        "C",
                        Object::Array(vec![Object::Real(1.0), Object::Real(0.96), Object::Real(0.96)]),
                    );
                } else if annotation_kind == "signature" {
                    annotation_dict.set(
                        "C",
                        Object::Array(vec![Object::Real(0.93), Object::Real(0.96), Object::Real(1.0)]),
                    );
                }
                annotation_dict.set("CA", Object::Real(1.0));
            } else if annotation_kind == "ink" {
                let ink_points = create_pdf_ink_list(&annotation, page_box)?;
                let page_height = (page_box[3] - page_box[1]).max(1.0);
                let stroke_width = annotation.stroke_width.unwrap_or(0.006) * page_height;
                let stroke_width = stroke_width.clamp(1.0, 8.0);

                let mut border_style = Dictionary::new();
                border_style.set("Type", Object::Name(b"Border".to_vec()));
                border_style.set("W", Object::Real(stroke_width));
                border_style.set("S", Object::Name(b"S".to_vec()));

                annotation_dict.set("Subtype", Object::Name(b"Ink".to_vec()));
                annotation_dict.set(
                    "InkList",
                    Object::Array(vec![Object::Array(ink_points.into_iter().map(Object::Real).collect())]),
                );
                annotation_dict.set("BS", Object::Dictionary(border_style));
                annotation_dict.set(
                    "Border",
                    Object::Array(vec![Object::Integer(0), Object::Integer(0), Object::Real(stroke_width)]),
                );
                annotation_dict.set("CA", Object::Real(1.0));
            } else if annotation_kind == "redaction" {
                let mut border_style = Dictionary::new();
                border_style.set("Type", Object::Name(b"Border".to_vec()));
                border_style.set("W", Object::Integer(0));
                border_style.set("S", Object::Name(b"S".to_vec()));

                annotation_dict.set("Subtype", Object::Name(b"Square".to_vec()));
                annotation_dict.set(
                    "C",
                    Object::Array(vec![Object::Real(0.0), Object::Real(0.0), Object::Real(0.0)]),
                );
                annotation_dict.set(
                    "IC",
                    Object::Array(vec![Object::Real(0.0), Object::Real(0.0), Object::Real(0.0)]),
                );
                annotation_dict.set("Contents", Object::string_literal("Redacted"));
                annotation_dict.set("BS", Object::Dictionary(border_style));
                annotation_dict.set(
                    "Border",
                    Object::Array(vec![Object::Integer(0), Object::Integer(0), Object::Integer(0)]),
                );
                annotation_dict.set("CA", Object::Real(1.0));
            } else if annotation_kind == "underline" || annotation_kind == "strikeout" {
                let quad_points = create_pdf_annotation_quad_points(rect);
                annotation_dict.set(
                    "Subtype",
                    Object::Name(
                        if annotation_kind == "strikeout" {
                            b"StrikeOut".to_vec()
                        } else {
                            b"Underline".to_vec()
                        },
                    ),
                );
                annotation_dict.set(
                    "QuadPoints",
                    Object::Array(quad_points.into_iter().map(Object::Real).collect()),
                );
                annotation_dict.set("CA", Object::Real(1.0));
                annotation_dict.set(
                    "Border",
                    Object::Array(vec![Object::Integer(0), Object::Integer(0), Object::Integer(0)]),
                );
            } else if annotation_kind == "box" {
                annotation_dict.set("Subtype", Object::Name(b"Square".to_vec()));
                annotation_dict.set("CA", Object::Real(1.0));
                annotation_dict.set(
                    "Border",
                    Object::Array(vec![Object::Integer(0), Object::Integer(0), Object::Integer(2)]),
                );
            } else {
                annotation_dict.set("Subtype", Object::Name(b"Square".to_vec()));
                annotation_dict.set(
                    "IC",
                    Object::Array(color.into_iter().map(Object::Real).collect()),
                );
                annotation_dict.set("CA", Object::Real(0.35));
                annotation_dict.set(
                    "Border",
                    Object::Array(vec![Object::Integer(0), Object::Integer(0), Object::Integer(1)]),
                );
            }
            annotation_dict.set("F", Object::Integer(4));

            doc.objects
                .insert(annotation_object_id, Object::Dictionary(annotation_dict));
            page_annots.push(Object::Reference(annotation_object_id));
        }

        let page_object = doc
            .get_object_mut(page_object_id)
            .map_err(|error| format!("pdf_page_lookup_failed: {}", error))?;
        let page_dict = page_object
            .as_dict_mut()
            .map_err(|error| format!("pdf_page_dict_failed: {}", error))?;
        page_dict.set("Annots", Object::Array(page_annots));
    }

    Ok(())
}

#[tauri::command]
pub fn pdf_get_info(path: String) -> Result<PdfInfoResult, String> {
    let source_path = PathBuf::from(&path);
    let doc = load_pdf(&source_path)?;
    let file_size_bytes = fs::metadata(&source_path)
        .map_err(|error| format!("pdf_metadata_failed: {}", error))?
        .len();

    Ok(PdfInfoResult {
        path,
        page_count: doc.get_pages().len(),
        file_size_bytes,
        version: doc.version.clone(),
        is_encrypted: doc.is_encrypted(),
    })
}

#[tauri::command]
pub fn pdf_delete_pages(path: String, page_numbers: Vec<u32>) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let mut doc = load_pdf(&source_path)?;
    let normalized_pages = normalize_requested_pages(&doc, &page_numbers)?;
    let existing_pages = collect_page_numbers(&doc);

    if normalized_pages.len() >= existing_pages.len() {
        return Err("pdf_delete_last_page_forbidden".into());
    }

    doc.delete_pages(&normalized_pages);
    save_pdf(&mut doc, &source_path)?;

    Ok(PdfMutationResult {
        output_path: path,
        page_count: doc.get_pages().len(),
    })
}

#[tauri::command]
pub fn pdf_extract_pages(
    path: String,
    page_numbers: Vec<u32>,
    dest_path: Option<String>,
) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let source_doc = load_pdf(&source_path)?;
    let normalized_pages = normalize_requested_pages(&source_doc, &page_numbers)?;
    let mut extracted_doc = build_document_for_pages(&source_doc, &normalized_pages)?;
    let output_path = dest_path
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            derived_pdf_path(
                &source_path,
                None,
                &format!("extract-p{}", page_label(&normalized_pages)),
            )
        });

    save_pdf(&mut extracted_doc, &output_path)?;

    Ok(PdfMutationResult {
        output_path: output_path.to_string_lossy().to_string(),
        page_count: normalized_pages.len(),
    })
}

#[tauri::command]
pub fn pdf_reorder_pages(path: String, order: Vec<u32>) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let source_doc = load_pdf(&source_path)?;
    // 🔍 SEARCH: "pdf reorder with dupes" - allow copy+paste (duplicate page numbers); all originals must still appear
    let validated_order = ensure_page_order_with_dupes(&source_doc, &order)?;
    let mut reordered_doc = build_document_allowing_dupes(&source_doc, &validated_order)?;

    save_pdf(&mut reordered_doc, &source_path)?;

    Ok(PdfMutationResult {
        output_path: path,
        page_count: validated_order.len(),
    })
}

#[tauri::command]
pub fn pdf_rotate_pages(
    path: String,
    page_numbers: Vec<u32>,
    degrees: i32,
) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let mut doc = load_pdf(&source_path)?;
    rotate_pages(&mut doc, &page_numbers, degrees)?;
    save_pdf(&mut doc, &source_path)?;

    Ok(PdfMutationResult {
        output_path: path,
        page_count: doc.get_pages().len(),
    })
}

#[tauri::command]
pub fn pdf_split(
    path: String,
    ranges: Vec<Vec<u32>>,
    output_dir: Option<String>,
) -> Result<PdfSplitResult, String> {
    if ranges.is_empty() {
        return Err("pdf_split_ranges_empty".into());
    }

    let source_path = PathBuf::from(&path);
    let source_doc = load_pdf(&source_path)?;
    let mut output_paths = Vec::with_capacity(ranges.len());

    for (index, range) in ranges.into_iter().enumerate() {
        let normalized_range = normalize_requested_pages(&source_doc, &range)?;
        let mut split_doc = build_document_for_pages(&source_doc, &normalized_range)?;
        let output_path = derived_pdf_path(
            &source_path,
            output_dir.clone(),
            &format!("split-{:03}-p{}", index + 1, page_label(&normalized_range)),
        );
        save_pdf(&mut split_doc, &output_path)?;
        output_paths.push(output_path.to_string_lossy().to_string());
    }

    Ok(PdfSplitResult { output_paths })
}

#[tauri::command]
pub fn pdf_merge(source_paths: Vec<String>, dest_path: String) -> Result<PdfMutationResult, String> {
    if source_paths.len() < 2 {
        return Err("pdf_merge_requires_two_files".into());
    }

    let mut documents = Vec::with_capacity(source_paths.len());
    let mut total_pages = 0usize;
    for source_path in &source_paths {
        let doc = load_pdf(Path::new(source_path))?;
        total_pages += doc.get_pages().len();
        documents.push(doc);
    }

    let mut merged_doc = merge_documents(documents)?;
    let output_path = PathBuf::from(&dest_path);
    save_pdf(&mut merged_doc, &output_path)?;

    Ok(PdfMutationResult {
        output_path: dest_path,
        page_count: total_pages,
    })
}

// 🔍 SEARCH: "pdf add blank page" - appends or inserts a blank white Letter-size page into the current PDF in-place
// CRITICAL for next agent:
// 1) position is 1-based; 0 means append at end.
// 2) The blank page inherits MediaBox from the first page of the document if available; falls back to Letter (612×792).
// 3) In-place overwrite: no dest_path — caller reloads after this returns.
#[tauri::command]
pub fn pdf_add_blank_page(path: String, position: u32) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let source_doc = load_pdf(&source_path)?;

    // Determine MediaBox from first page or use Letter
    let media_box: Vec<Object> = {
        let pages = source_doc.get_pages();
        let first_page_id = pages.values().next().copied();
        let mut mb = vec![
            Object::Integer(0), Object::Integer(0),
            Object::Integer(612), Object::Integer(792),
        ];
        if let Some(pid) = first_page_id {
            if let Ok(page_obj) = source_doc.get_object(pid) {
                if let Ok(dict) = page_obj.as_dict() {
                    if let Ok(Object::Array(arr)) = dict.get(b"MediaBox") {
                        if arr.len() == 4 {
                            mb = arr.clone();
                        }
                    }
                }
            }
        }
        mb
    };

    // Build a minimal single-blank-page document
    let mut blank_doc = Document::with_version("1.5");
    let pages_id = blank_doc.new_object_id();
    let page_id = blank_doc.new_object_id();

    let content_stream = blank_doc.add_object(Stream::new(Dictionary::new(), b"".to_vec()));

    let mut page_dict = Dictionary::new();
    page_dict.set("Type", Object::Name(b"Page".to_vec()));
    page_dict.set("Parent", Object::Reference(pages_id));
    page_dict.set("MediaBox", Object::Array(media_box));
    page_dict.set("Contents", Object::Reference(content_stream));
    page_dict.set("Resources", Object::Dictionary(Dictionary::new()));
    blank_doc.objects.insert(page_id, Object::Dictionary(page_dict));

    let mut pages_dict = Dictionary::new();
    pages_dict.set("Type", Object::Name(b"Pages".to_vec()));
    pages_dict.set("Count", Object::Integer(1));
    pages_dict.set("Kids", Object::Array(vec![Object::Reference(page_id)]));
    blank_doc.objects.insert(pages_id, Object::Dictionary(pages_dict));

    let mut catalog_dict = Dictionary::new();
    catalog_dict.set("Type", Object::Name(b"Catalog".to_vec()));
    catalog_dict.set("Pages", Object::Reference(pages_id));
    let catalog_id = blank_doc.add_object(Object::Dictionary(catalog_dict));
    blank_doc.trailer.set("Root", Object::Reference(catalog_id));
    blank_doc.max_id = blank_doc.objects.len() as u32 + 1;

    // Merge: source pages around the insertion point + blank page
    let source_pages = collect_page_numbers(&source_doc);
    let insert_at = if position == 0 { source_pages.len() } else { (position as usize).min(source_pages.len()) };

    let mut docs: Vec<Document> = Vec::with_capacity(source_pages.len() + 1);
    for &p in source_pages.iter().take(insert_at) {
        docs.push(single_page_document(&source_doc, p)?);
    }
    docs.push(blank_doc);
    for &p in source_pages.iter().skip(insert_at) {
        docs.push(single_page_document(&source_doc, p)?);
    }

    let mut merged = merge_documents(docs)?;
    save_pdf(&mut merged, &source_path)?;

    Ok(PdfMutationResult {
        output_path: path,
        page_count: merged.get_pages().len(),
    })
}

#[tauri::command]
pub fn pdf_insert_pages(
    target_path: String,
    source_path: String,
    position: u32,
    dest_path: Option<String>,
) -> Result<PdfMutationResult, String> {
    let target_doc = load_pdf(Path::new(&target_path))?;
    let source_doc = load_pdf(Path::new(&source_path))?;
    let target_pages = collect_page_numbers(&target_doc);
    let source_pages = collect_page_numbers(&source_doc);

    let safe_index = position.max(1).min(target_pages.len() as u32 + 1) as usize - 1;
    let mut ordered_documents = Vec::with_capacity(target_pages.len() + source_pages.len());

    for page_number in target_pages.iter().take(safe_index) {
        ordered_documents.push(single_page_document(&target_doc, *page_number)?);
    }
    for page_number in &source_pages {
        ordered_documents.push(single_page_document(&source_doc, *page_number)?);
    }
    for page_number in target_pages.iter().skip(safe_index) {
        ordered_documents.push(single_page_document(&target_doc, *page_number)?);
    }

    let mut inserted_doc = merge_documents(ordered_documents)?;
    let final_output_path = dest_path
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(target_path.clone());
    save_pdf(&mut inserted_doc, Path::new(&final_output_path))?;

    Ok(PdfMutationResult {
        output_path: final_output_path,
        page_count: inserted_doc.get_pages().len(),
    })
}

// 🔍 SEARCH: "pdf insert file after page" | "insert pdf image after page"
// CRITICAL for next agent:
// 1) after_page is 1-based (matches currentPage from frontend); 0 means append at end.
// 2) Raster images (png/jpg/jpeg/webp/bmp/tif/tiff) are converted to a single-page PDF in-memory
//    using build_pdf_from_raster_pages + printpdf — no LibreOffice dependency.
// 3) Converted temp bytes are loaded as a lopdf Document so the standard merge path is reused.
// 4) Overwrites source_path in-place (same behaviour as pdf_add_blank_page / pdf_reorder_pages).
// 5) Do-not-break rule: non-image non-PDF files must return a clear error, never silently succeed.
#[tauri::command]
pub fn pdf_insert_file_after_page(
    source_path: String,
    insert_path: String,
    after_page: u32,
) -> Result<PdfMutationResult, String> {
    let src = PathBuf::from(&source_path);
    let ins = PathBuf::from(&insert_path);

    if !src.exists() { return Err("Source PDF does not exist".to_string()); }
    if !ins.exists() { return Err("Insert file does not exist".to_string()); }

    // Determine insert file type by extension (lowercase).
    let ext = ins.extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    // Build a lopdf Document for the pages to insert.
    let insert_doc: Document = if ext == "pdf" {
        load_pdf(&ins)?
    } else if ["png","jpg","jpeg","webp","bmp","tif","tiff"].contains(&ext.as_str()) {
        // Read image bytes and convert to a single-page PDF via printpdf/build_pdf_from_raster_pages.
        let img_bytes = fs::read(&ins)
            .map_err(|e| format!("Cannot read image file: {e}"))?;
        let img = image::load_from_memory(&img_bytes)
            .map_err(|e| format!("Cannot decode image: {e}"))?
            .to_rgb8();
        let w = img.width();
        let h = img.height();
        let dpi = 96.0_f32;
        let page_w_mm = Mm((w as f32 / dpi) * 25.4);
        let page_h_mm = Mm((h as f32 / dpi) * 25.4);
        let raw_img = RawImage {
            pixels: RawImageData::U8(img.into_raw()),
            width: w as usize,
            height: h as usize,
            data_format: RawImageFormat::RGB8,
            tag: Vec::new(),
        };
        let mut doc = PrintPdfDocument::new("insert-image");
        let img_id = doc.add_image(&raw_img);
        let pdf_page = PrintPdfPage::new(
            page_w_mm,
            page_h_mm,
            vec![Op::UseXobject {
                id: img_id,
                transform: XObjectTransform {
                    dpi: Some(dpi),
                    ..Default::default()
                },
            }],
        );
        doc.with_pages(vec![pdf_page]);
        let mut warnings = Vec::new();
        let pdf_bytes = doc.save(&PdfSaveOptions::default(), &mut warnings);
        Document::load_mem(&pdf_bytes)
            .map_err(|e| format!("Cannot parse converted image PDF: {e}"))?
    } else {
        return Err(format!("Unsupported file type: .{ext}. Supported: pdf, png, jpg, jpeg, webp, bmp, tif, tiff"));
    };

    let target_doc = load_pdf(&src)?;
    let target_pages = collect_page_numbers(&target_doc);
    let insert_pages = collect_page_numbers(&insert_doc);

    // after_page=0 → append; after_page=N → insert after page N (1-based).
    let split_at = if after_page == 0 {
        target_pages.len()
    } else {
        (after_page as usize).min(target_pages.len())
    };

    let mut docs: Vec<Document> = Vec::with_capacity(target_pages.len() + insert_pages.len());
    for &p in target_pages.iter().take(split_at) {
        docs.push(single_page_document(&target_doc, p)?);
    }
    for &p in &insert_pages {
        docs.push(single_page_document(&insert_doc, p)?);
    }
    for &p in target_pages.iter().skip(split_at) {
        docs.push(single_page_document(&target_doc, p)?);
    }

    let mut merged = merge_documents(docs)?;
    save_pdf(&mut merged, &src)?;

    Ok(PdfMutationResult {
        output_path: source_path,
        page_count: merged.get_pages().len(),
    })
}

#[tauri::command]
pub fn pdf_compress(path: String, dest_path: Option<String>) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let mut doc = load_pdf(&source_path)?;
    let output_path = derive_compressed_pdf_path(&source_path, dest_path);
    let page_count = doc.get_pages().len();

    save_pdf(&mut doc, &output_path)?;

    Ok(PdfMutationResult {
        output_path: output_path.to_string_lossy().to_string(),
        page_count,
    })
}

// 🔍 SEARCH: "pdf save copy" - non-destructive whole-file copy/export path for the current PDF without mutating annotations or page structure.
// CRITICAL for next agent:
// 1) This must preserve the current on-disk PDF exactly, unlike optimize/export flows that rewrite the document.
// 2) Save copy is the generic top-bar/organizer safe export action; annotation/form export remains separate.
// 3) Do-not-break rule: never allow save-copy to target the same source path or it stops being non-destructive.
#[tauri::command]
pub fn pdf_save_copy(path: String, dest_path: Option<String>) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let doc = load_pdf(&source_path)?;
    let output_path = derive_copy_pdf_path(&source_path, dest_path);
    let page_count = doc.get_pages().len();

    if output_path == source_path {
        return Err("pdf_save_copy_same_path".into());
    }

    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("pdf_create_parent_failed: {}", error))?;
        }
    }

    fs::copy(&source_path, &output_path)
        .map_err(|error| format!("pdf_copy_failed: {}", error))?;

    Ok(PdfMutationResult {
        output_path: output_path.to_string_lossy().to_string(),
        page_count,
    })
}

#[tauri::command]
pub fn pdf_save_protected_copy(
    path: String,
    protection: PdfProtectionOptionsInput,
    dest_path: Option<String>,
) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let mut doc = load_pdf(&source_path)?;
    let output_path = derive_protected_pdf_path(&source_path, dest_path);
    let page_count = doc.get_pages().len();
    let user_password = protection.user_password;
    let permissions_preset = protection.permissions_preset;
    if user_password.trim().is_empty() {
        return Err("pdf_protection_password_empty".into());
    }
    let owner_password = protection
        .owner_password
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());

    if output_path == source_path {
        return Err("pdf_save_protected_copy_same_path".into());
    }
    if doc.is_encrypted() {
        return Err("pdf_save_protected_copy_source_already_encrypted".into());
    }

    optimize_document(&mut doc);
    let protection_state = build_pdf_protection_state(
        &doc,
        owner_password.as_str(),
        user_password.as_str(),
        permissions_preset.as_deref(),
    )?;
    doc.encrypt(&protection_state)
        .map_err(|error| format!("pdf_protect_failed: {}", error))?;
    save_encrypted_pdf(&mut doc, &output_path)?;

    Ok(PdfMutationResult {
        output_path: output_path.to_string_lossy().to_string(),
        page_count,
    })
}

#[tauri::command]
pub fn pdf_save_searchable_ocr_copy(
    path: String,
    pages: Vec<PdfOcrPageInput>,
    dest_path: Option<String>,
) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let mut doc = load_pdf(&source_path)?;
    let output_path = derive_searchable_ocr_pdf_path(&source_path, dest_path);
    let page_count = doc.get_pages().len();

    if output_path == source_path {
        return Err("pdf_save_ocr_copy_same_path".into());
    }

    apply_searchable_ocr_text_layer(&mut doc, pages)?;
    save_pdf(&mut doc, &output_path)?;

    Ok(PdfMutationResult {
        output_path: output_path.to_string_lossy().to_string(),
        page_count,
    })
}

// 🔍 SEARCH: "pdf save redacted copy" - builds a new PDF from rasterized page images so redacted content is permanently removed from the saved copy.
// CRITICAL for next agent:
// 1) This intentionally creates a derived PDF from page images, not an annotation-only overlay, so covered content is no longer recoverable.
// 2) Frontend must send every page in order; partial page sets are rejected to avoid accidental truncation.
// 3) Do-not-break rule: never overwrite the source path because this is a destructive-content transformation exported as a copy.
#[tauri::command]
pub fn pdf_save_redacted_copy(
    path: String,
    pages: Vec<PdfRasterPageInput>,
    dest_path: Option<String>,
) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let source_doc = load_pdf(&source_path)?;
    let page_count = source_doc.get_pages().len();
    if pages.len() != page_count {
        return Err(format!("pdf_redaction_page_count_mismatch: expected {} got {}", page_count, pages.len()));
    }

    let output_path = derive_redacted_pdf_path(&source_path, dest_path);
    if output_path == source_path {
        return Err("pdf_save_redacted_copy_same_path".into());
    }

    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("pdf_create_parent_failed: {}", error))?;
        }
    }

    let pdf_bytes = build_pdf_from_raster_pages(pages)?;
    fs::write(&output_path, &pdf_bytes)
        .map_err(|error| format!("pdf_save_failed: {}", error))?;

    let metadata = fs::metadata(&output_path)
        .map_err(|error| format!("pdf_metadata_failed: {}", error))?;
    if metadata.len() == 0 {
        return Err("pdf_save_empty".into());
    }

    Ok(PdfMutationResult {
        output_path: output_path.to_string_lossy().to_string(),
        page_count,
    })
}

#[tauri::command]
pub fn pdf_save_native_redacted_copy(
    path: String,
    pages: Vec<PdfNativeRedactionPageInput>,
    dest_path: Option<String>,
) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let mut doc = load_pdf(&source_path)?;
    let page_count = doc.get_pages().len();
    let output_path = derive_native_redacted_pdf_path(&source_path, dest_path);

    if output_path == source_path {
        return Err("pdf_save_native_redacted_copy_same_path".into());
    }

    apply_native_redactions(&mut doc, pages)?;
    save_pdf(&mut doc, &output_path)?;

    Ok(PdfMutationResult {
        output_path: output_path.to_string_lossy().to_string(),
        page_count,
    })
}

#[tauri::command]
pub fn pdf_export_highlights(
    path: String,
    annotations: Vec<PdfHighlightAnnotationInput>,
    dest_path: Option<String>,
) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let mut doc = load_pdf(&source_path)?;
    let output_path = derive_annotated_pdf_path(&source_path, dest_path);
    let page_count = doc.get_pages().len();

    export_pdf_highlights(&mut doc, annotations)?;
    save_pdf(&mut doc, &output_path)?;

    Ok(PdfMutationResult {
        output_path: output_path.to_string_lossy().to_string(),
        page_count,
    })
}

#[tauri::command]
pub fn pdf_export_signature_stamp(
    path: String,
    page_number: u32,
    label: String,
    dest_path: Option<String>,
    rect: Option<PdfNormalizedRectInput>,
) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let mut doc = load_pdf(&source_path)?;
    let output_path = derive_signed_pdf_path(&source_path, dest_path);
    let page_count = doc.get_pages().len();

    export_pdf_signature_stamp(&mut doc, page_number, label, rect)?;
    save_pdf(&mut doc, &output_path)?;

    Ok(PdfMutationResult {
        output_path: output_path.to_string_lossy().to_string(),
        page_count,
    })
}

#[tauri::command]
pub fn pdf_fill_form_fields(
    path: String,
    fields: Vec<PdfFormFieldValueInput>,
    dest_path: Option<String>,
) -> Result<PdfMutationResult, String> {
    let source_path = PathBuf::from(&path);
    let mut doc = load_pdf(&source_path)?;
    let output_path = derive_filled_pdf_path(&source_path, dest_path);
    let page_count = doc.get_pages().len();

    fill_pdf_form_fields(&mut doc, fields)?;
    save_pdf(&mut doc, &output_path)?;

    Ok(PdfMutationResult {
        output_path: output_path.to_string_lossy().to_string(),
        page_count,
    })
}

// 🔍 SEARCH: "pdf save docx" - writes a minimal DOCX from per-page text extracted on the frontend (pdfjs)
// CRITICAL for next agent:
// 1) pages: Vec<String> — one entry per page, text already extracted by pdf.js getTextContent on the frontend.
// 2) No new crate needed — DOCX is a ZIP of XML files; uses existing `zip` crate.
// 3) Paragraphs are separated by blank separator line between pages; line breaks inside each page text are preserved.
#[tauri::command]
pub fn pdf_save_docx(pages: Vec<String>, dest_path: String) -> Result<String, String> {
    use std::io::{Cursor, Write};
    use zip::write::{FileOptions, ZipWriter};
    use zip::CompressionMethod;

    if pages.is_empty() {
        return Err("pdf_docx_pages_empty".into());
    }

    let output_path = PathBuf::from(&dest_path);
    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("pdf_docx_mkdir_failed: {}", e))?;
        }
    }

    // Build word/document.xml body paragraphs
    let mut body = String::new();
    for (i, page_text) in pages.iter().enumerate() {
        if i > 0 {
            let sep = format!("--- Page {} ---", i + 1);
            body.push_str("<w:p><w:r><w:t xml:space=\"preserve\">");
            body.push_str(&sep);
            body.push_str("</w:t></w:r></w:p>");
        }
        for line in page_text.lines() {
            let escaped = line
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('"', "&quot;");
            body.push_str("<w:p><w:r><w:t xml:space=\"preserve\">");
            body.push_str(&escaped);
            body.push_str("</w:t></w:r></w:p>");
        }
    }

    let document_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>{body}</w:body>
</w:document>"#
    );

    let content_types = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>"#;

    let rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"#;

    let doc_rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
</Relationships>"#;

    let buf = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(buf);
    let opts = FileOptions::default().compression_method(CompressionMethod::Deflated);

    zip.start_file("[Content_Types].xml", opts).map_err(|e| format!("pdf_docx_zip: {}", e))?;
    zip.write_all(content_types.as_bytes()).map_err(|e| format!("pdf_docx_zip: {}", e))?;

    zip.start_file("_rels/.rels", opts).map_err(|e| format!("pdf_docx_zip: {}", e))?;
    zip.write_all(rels.as_bytes()).map_err(|e| format!("pdf_docx_zip: {}", e))?;

    zip.start_file("word/document.xml", opts).map_err(|e| format!("pdf_docx_zip: {}", e))?;
    zip.write_all(document_xml.as_bytes()).map_err(|e| format!("pdf_docx_zip: {}", e))?;

    zip.start_file("word/_rels/document.xml.rels", opts).map_err(|e| format!("pdf_docx_zip: {}", e))?;
    zip.write_all(doc_rels.as_bytes()).map_err(|e| format!("pdf_docx_zip: {}", e))?;

    let cursor = zip.finish().map_err(|e| format!("pdf_docx_zip_finish: {}", e))?;
    fs::write(&output_path, cursor.into_inner())
        .map_err(|e| format!("pdf_docx_write_failed: {}", e))?;

    Ok(dest_path)
}

// 🔍 SEARCH: "pdf save odt" - writes a minimal ODT from per-page text extracted on the frontend (pdfjs)
// CRITICAL for next agent:
// 1) pages: Vec<String> — one entry per page, text already extracted by pdf.js getTextContent on the frontend.
// 2) ODT is a ZIP of XML files; uses existing `zip` crate. `mimetype` must be first file, uncompressed (ODT spec).
// 3) No new crate needed.
#[tauri::command]
pub fn pdf_save_odt(pages: Vec<String>, dest_path: String) -> Result<String, String> {
    use std::io::{Cursor, Write};
    use zip::write::{FileOptions, ZipWriter};
    use zip::CompressionMethod;

    if pages.is_empty() {
        return Err("pdf_odt_pages_empty".into());
    }

    let output_path = PathBuf::from(&dest_path);
    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("pdf_odt_mkdir_failed: {}", e))?;
        }
    }

    // Build content.xml text paragraphs
    let mut text_body = String::new();
    for (i, page_text) in pages.iter().enumerate() {
        if i > 0 {
            let sep = format!("--- Page {} ---", i + 1);
            text_body.push_str(&format!("<text:p text:style-name=\"Standard\">{}</text:p>", sep));
        }
        for line in page_text.lines() {
            let escaped = line
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('"', "&quot;");
            text_body.push_str(&format!("<text:p text:style-name=\"Standard\">{}</text:p>", escaped));
        }
    }

    let content_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<office:document-content
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  office:version="1.3">
  <office:automatic-styles/>
  <office:body>
    <office:text>{text_body}</office:text>
  </office:body>
</office:document-content>"#
    );

    let manifest_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">
  <manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
  <manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>
</manifest:manifest>"#;

    let styles_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  office:version="1.3">
  <office:styles>
    <style:default-style style:family="paragraph"/>
  </office:styles>
</office:document-styles>"#;

    let buf = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(buf);

    // mimetype MUST be first and uncompressed (ODT spec requirement)
    let uncompressed = FileOptions::default().compression_method(CompressionMethod::Stored);
    let compressed = FileOptions::default().compression_method(CompressionMethod::Deflated);

    zip.start_file("mimetype", uncompressed).map_err(|e| format!("pdf_odt_zip: {}", e))?;
    zip.write_all(b"application/vnd.oasis.opendocument.text").map_err(|e| format!("pdf_odt_zip: {}", e))?;

    zip.start_file("META-INF/manifest.xml", compressed).map_err(|e| format!("pdf_odt_zip: {}", e))?;
    zip.write_all(manifest_xml.as_bytes()).map_err(|e| format!("pdf_odt_zip: {}", e))?;

    zip.start_file("content.xml", compressed).map_err(|e| format!("pdf_odt_zip: {}", e))?;
    zip.write_all(content_xml.as_bytes()).map_err(|e| format!("pdf_odt_zip: {}", e))?;

    zip.start_file("styles.xml", compressed).map_err(|e| format!("pdf_odt_zip: {}", e))?;
    zip.write_all(styles_xml.as_bytes()).map_err(|e| format!("pdf_odt_zip: {}", e))?;

    let cursor = zip.finish().map_err(|e| format!("pdf_odt_zip_finish: {}", e))?;
    fs::write(&output_path, cursor.into_inner())
        .map_err(|e| format!("pdf_odt_write_failed: {}", e))?;

    Ok(dest_path)
}

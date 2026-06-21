import { invoke } from '@tauri-apps/api/core';
import type { PdfAnnotation } from '../types/pdf-annotations';

export interface PdfFormFieldValueInput {
	name: string;
	pageNumber: number;
	kind: 'text' | 'checkbox' | 'radio' | 'choice';
	value?: string;
	values?: string[];
	checked?: boolean;
}

export interface PdfNormalizedRectInput {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface PdfInfoResult {
	path: string;
	page_count: number;
	file_size_bytes: number;
	version: string;
	is_encrypted: boolean;
}

export interface PdfMutationResult {
	output_path: string;
	page_count: number;
}

export interface PdfSplitResult {
	output_paths: string[];
}

export interface OcrImageLineResult {
	text: string;
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface OcrImageDetailedResult {
	text: string;
	imageWidth: number;
	imageHeight: number;
	lines: OcrImageLineResult[];
}

export interface PdfOcrLineInput {
	text: string;
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface PdfOcrPageInput {
	pageNumber: number;
	lines: PdfOcrLineInput[];
}

export interface PdfRasterPageInput {
	pageNumber: number;
	imageBase64: string;
	dpi: number;
}

export interface PdfNativeRedactionTextTargetInput {
	text: string;
}

export interface PdfNativeRedactionPageInput {
	pageNumber: number;
	rects: PdfNormalizedRectInput[];
	textTargets: PdfNativeRedactionTextTargetInput[];
}

export type PdfProtectionPermissionsPreset = 'read-only' | 'review' | 'editable';

export interface PdfProtectionOptionsInput {
	userPassword: string;
	ownerPassword?: string;
	permissionsPreset?: PdfProtectionPermissionsPreset;
}

export async function pdfGetInfo(path: string): Promise<PdfInfoResult> {
	return invoke<PdfInfoResult>('pdf_get_info', { path });
}

export async function pdfDeletePages(path: string, pageNumbers: number[]): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_delete_pages', {
		path,
		pageNumbers
	});
}

export async function pdfExtractPages(
	path: string,
	pageNumbers: number[],
	destPath?: string
): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_extract_pages', {
		path,
		pageNumbers,
		destPath: destPath ?? null
	});
}

export async function pdfReorderPages(path: string, order: number[]): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_reorder_pages', { path, order });
}

export async function pdfRotatePages(
	path: string,
	pageNumbers: number[],
	degrees = 90
): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_rotate_pages', {
		path,
		pageNumbers,
		degrees
	});
}

export async function pdfSplit(
	path: string,
	ranges: number[][],
	outputDir?: string
): Promise<PdfSplitResult> {
	return invoke<PdfSplitResult>('pdf_split', {
		path,
		ranges,
		outputDir: outputDir ?? null
	});
}

export async function pdfMerge(sourcePaths: string[], destPath: string): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_merge', {
		sourcePaths,
		destPath
	});
}

export async function pickOpenPdfPath(suggestedPath?: string): Promise<string | null> {
	return invoke<string | null>('pick_open_pdf_path', {
		suggestedPath: suggestedPath ?? null
	});
}

export async function pickSavePdfPath(
	suggestedPath?: string,
	defaultName?: string
): Promise<string | null> {
	return invoke<string | null>('pick_save_pdf_path', {
		suggestedPath: suggestedPath ?? null,
		defaultName: defaultName ?? null
	});
}

export async function pickSaveImagePath(
	suggestedPath?: string,
	defaultName?: string
): Promise<string | null> {
	return invoke<string | null>('pick_save_image_path', {
		suggestedPath: suggestedPath ?? null,
		defaultName: defaultName ?? null
	});
}

export async function pickSaveTextPath(
	suggestedPath?: string,
	defaultName?: string
): Promise<string | null> {
	return invoke<string | null>('pick_save_text_path', {
		suggestedPath: suggestedPath ?? null,
		defaultName: defaultName ?? null
	});
}

export async function pdfInsertPages(
	targetPath: string,
	sourcePath: string,
	position: number,
	destPath?: string
): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_insert_pages', {
		targetPath,
		sourcePath,
		position,
		destPath: destPath ?? null
	});
}

export async function pdfCompress(path: string, destPath?: string): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_compress', {
		path,
		destPath: destPath ?? null
	});
}

export async function pdfSaveCopy(path: string, destPath?: string): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_save_copy', {
		path,
		destPath: destPath ?? null
	});
}

export async function pdfSaveProtectedCopy(
	path: string,
	protection: PdfProtectionOptionsInput,
	destPath?: string
): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_save_protected_copy', {
		path,
		protection,
		destPath: destPath ?? null
	});
}

export async function pdfExportHighlights(
	path: string,
	annotations: PdfAnnotation[],
	destPath?: string
): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_export_highlights', {
		path,
		annotations,
		destPath: destPath ?? null
	});
}

export async function pdfExportSignatureStamp(
	path: string,
	pageNumber: number,
	label: string,
	destPath?: string,
	rect?: PdfNormalizedRectInput
): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_export_signature_stamp', {
		path,
		pageNumber,
		label,
		destPath: destPath ?? null,
		rect: rect ?? null
	});
}

export async function pdfFillFormFields(
	path: string,
	fields: PdfFormFieldValueInput[],
	destPath?: string
): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_fill_form_fields', {
		path,
		fields,
		destPath: destPath ?? null
	});
}

export async function saveFileBase64(path: string, base64Data: string): Promise<void> {
	return invoke('save_file_base64', {
		path,
		base64Data
	});
}

export async function saveFileText(path: string, content: string): Promise<void> {
	return invoke('write_file_content', {
		path,
		content
	});
}

export async function ocrImageBase64(base64Data: string): Promise<string> {
	return invoke<string>('ocr_image_base64', {
		base64Data
	});
}

export async function ocrImageBase64Detailed(base64Data: string): Promise<OcrImageDetailedResult> {
	return invoke<OcrImageDetailedResult>('ocr_image_base64_detailed', {
		base64Data
	});
}

export async function pdfSaveSearchableOcrCopy(
	path: string,
	pages: PdfOcrPageInput[],
	destPath?: string
): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_save_searchable_ocr_copy', {
		path,
		pages,
		destPath: destPath ?? null
	});
}

export async function pdfSaveRedactedCopy(
	path: string,
	pages: PdfRasterPageInput[],
	destPath?: string
): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_save_redacted_copy', {
		path,
		pages,
		destPath: destPath ?? null
	});
}

export async function pdfSaveNativeRedactedCopy(
	path: string,
	pages: PdfNativeRedactionPageInput[],
	destPath?: string
): Promise<PdfMutationResult> {
	return invoke<PdfMutationResult>('pdf_save_native_redacted_copy', {
		path,
		pages,
		destPath: destPath ?? null
	});
}

// 🔍 SEARCH: "pdf reorder helpers" - workspace-side page order utility used by organizer commands
// CRITICAL for next agent:
// 1) Keep page numbers 1-based to match the Rust command API and visible UI labels.
// 2) Return null when a move would leave document bounds; callers rely on that instead of clamping.
// 3) Do-not-break rule: preserve all pages exactly once in the returned order array.
export function buildSwappedPageOrder(pageCount: number, pageNumber: number, delta: -1 | 1): number[] | null {
	if (pageCount <= 1) return null;
	const targetPage = pageNumber + delta;
	if (targetPage < 1 || targetPage > pageCount) return null;

	const order = Array.from({ length: pageCount }, (_, index) => index + 1);
	const fromIndex = pageNumber - 1;
	const targetIndex = targetPage - 1;
	[order[fromIndex], order[targetIndex]] = [order[targetIndex], order[fromIndex]];
	return order;
}

// 🔍 SEARCH: "pdf move order helper" - workspace-side arbitrary page move utility used by organizer drag-and-drop reorder
// CRITICAL for next agent:
// 1) Page numbers stay 1-based to match visible UI labels and the Rust reorder command API.
// 2) Moving onto the same page returns null so callers can treat it as a no-op.
// 3) Do-not-break rule: preserve every page exactly once while removing and reinserting the dragged page.
export function buildMovedPageOrder(pageCount: number, fromPage: number, toPage: number): number[] | null {
	if (pageCount <= 1) return null;
	if (fromPage < 1 || fromPage > pageCount || toPage < 1 || toPage > pageCount) return null;
	if (fromPage === toPage) return null;

	const order = Array.from({ length: pageCount }, (_, index) => index + 1);
	const fromIndex = fromPage - 1;
	const toIndex = toPage - 1;
	const [movedPage] = order.splice(fromIndex, 1);
	if (typeof movedPage !== 'number') return null;
	order.splice(toIndex, 0, movedPage);
	return order;
}

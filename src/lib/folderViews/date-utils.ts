/**
 * This is date-utils.ts
 * Used by: $lib/folderViews/DetailsView.svelte
 * Purpose: Normalizes file timestamps from various formats (seconds/ms/microseconds/nanoseconds/Windows FILETIME) into JavaScript Date objects
 * Trigger: DetailsView needs to display file modification dates
 * Event Flow: getModifiedAt(item) → check multiple date field names → coerceDate(raw) → detect format (epoch seconds/ms/microseconds/nanoseconds/FILETIME) → return Date or null
 * Functions: coerceDate(value) - converts various timestamp formats to Date, getModifiedAt(item) - extracts modified date from item with multiple field name fallbacks
 */

export function coerceDate(value: number | string | Date | null | undefined): Date | null {
	if (value == null) return null;
	if (value instanceof Date) return isNaN(value.getTime()) ? null : value;

	const n = typeof value === 'string' ? Number(value) : value;
	if (!Number.isFinite(n)) {
		const d = new Date(String(value));
		return isNaN(d.getTime()) ? null : d;
	}

	// seconds since epoch
	if (n < 1e11) return new Date(n * 1000);
	// milliseconds
	if (n < 1e14) return new Date(n);
	// microseconds
	if (n < 1e17) return new Date(n / 1000);
	// Try Windows FILETIME (100ns since 1601)
	const filetimeMs = (n - 116444736000000000) / 10000;
	const ft = new Date(filetimeMs);
	if (!isNaN(ft.getTime()) && ft.getUTCFullYear() > 1970 && ft.getUTCFullYear() < 2500) return ft;
	// nanoseconds
	return new Date(n / 1e6);
}

export function getModifiedAt(item: any): Date | null {
	if (!item) return null;

	const raw =
		item.modifiedAt ??
		item.dateModified ??
		item.mtimeMs ??
		item.mtime ??
		item.modified ?? // ✅ ADDED: basic.rs uses 'modified' field
		item.mtimeNs ??
		item.modifiedNs ??
		item.lastModified ??
		item.lastWriteTime ??
		item.updatedAt;

	return coerceDate(raw);
}

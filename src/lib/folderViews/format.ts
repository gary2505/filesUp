/**
 * This is format.ts
 * Used by: $lib/folderViews/ListView.svelte, $lib/folderViews/DetailsView.svelte
 * Purpose: Provides formatting utilities for displaying file metadata (bytes to human-readable sizes, timestamps to date strings, file type labels)
 * Trigger: View components render file lists/grids and need to display formatted file sizes, dates, and types
 * Event Flow: View component calls formatter → formatBytes/formatDate/typeLabel → parse/convert value → return human-readable string → display in UI
 * Functions: formatBytes(v) - converts bytes to KB/MB/GB/TB, formatDate(value) - converts Date/number/string to M/D/YYYY HH:mm, typeLabel(ext, mime) - extracts file type label
 */

// src/lib/views/format.ts
export function formatBytes(v?: number): string {
	if (v == null) return '';
	const u = ['B', 'KB', 'MB', 'GB', 'TB'];
	let i = 0;
	let n = v;
	while (n >= 1024 && i < u.length - 1) {
		n /= 1024;
		i++;
	}
	return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}

export function formatDate(value?: Date | number | string | null): string {
	if (!value) return '';
	try {
		let d: Date;
		if (value instanceof Date) {
			d = value;
		} else if (typeof value === 'number') {
			// Heuristic: if it's < 10^12, treat as seconds, else ms
			const ms = value < 1_000_000_000_000 ? value * 1000 : value;
			d = new Date(ms);
		} else {
			// string - try to parse as number first, then as ISO string
			const n = Number(value);
			if (Number.isFinite(n)) {
				const ms = n < 1_000_000_000_000 ? n * 1000 : n;
				d = new Date(ms);
			} else {
				d = new Date(String(value));
			}
		}

		if (isNaN(d.getTime())) return '';
		// Format as M/D/YYYY HH:mm (24-hour format)
		const month = d.getMonth() + 1;
		const day = d.getDate();
		const year = d.getFullYear();
		const hours = d.getHours().toString().padStart(2, '0');
		const minutes = d.getMinutes().toString().padStart(2, '0');
		return `${month}/${day}/${year} ${hours}:${minutes}`;
	} catch {
		return '';
	}
}

export function typeLabel(ext?: string, mime?: string): string {
	if (ext) return ext.toUpperCase();
	if (mime) return mime.split('/').pop() ?? mime;
	return '';
}

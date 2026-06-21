// FILE: src/lib/features/pdf-js-v2/services/pdf-document-id.ts
// USED BY: pdf-v2-workspace.svelte
// PURPOSE: Generate a stable documentId from file identity (path + size + mtime).
//          Used as the namespace for per-page IDs: `${documentId}:page:N`
//
// 🔍 SEARCH: "pdf-v2 document id" | "buildDocumentId" - stable doc identity for page ID generation
// CRITICAL for next agent:
// 1) Uses FNV-1a 32-bit hash — fast, no async, no server round-trip.
// 2) Inputs: full file path + file size (bytes) + last-modified ms timestamp.
// 3) If file is externally modified (size or mtime changes), documentId changes → fresh pageIds.
// 4) IDs are in-memory only — never persisted to disk or written into the PDF.

/** FNV-1a 32-bit hash of an arbitrary string — fast, collision-resistant for short inputs */
function fnv1a32(input: string): number {
	let hash = 0x811c9dc5; // FNV offset basis
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		// Simulate 32-bit unsigned multiply by FNV prime (0x01000193)
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0; // ensure unsigned 32-bit
}

/**
 * Build a stable documentId from the three file identity fields.
 *
 * @param filePath  - absolute path to the PDF file
 * @param fileSize  - file size in bytes (from get_file_properties)
 * @param mtime     - last-modified timestamp in milliseconds (from get_file_properties)
 * @returns         - short hex string, e.g. "a3f9c2b1"
 */
export function buildDocumentId(filePath: string, fileSize: number, mtime: number): string {
	const input = `${filePath}|${fileSize}|${mtime}`;
	const hash = fnv1a32(input);
	return hash.toString(16).padStart(8, '0');
}

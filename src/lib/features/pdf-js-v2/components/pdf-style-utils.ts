/**
 * FILE: src/lib/features/pdf-js-v2/components/pdf-style-utils.ts
 * PURPOSE: Shared utility helpers for PDF style popups.
 * CRITICAL:
 *   1) isTransparentColor must accept all transparent forms: keyword, 8-digit hex, 4-digit hex, rgba alpha-zero.
 *   2) Opaque colors (e.g. #000000) must never be treated as transparent.
 */

// 🔍 SEARCH: "pdf-style-utils isTransparentColor" - single canonical implementation, used by all style popups
export function isTransparentColor(color: string): boolean {
	const value = (color ?? '').trim().toLowerCase();
	if (!value) return false;
	if (value === 'transparent') return true;
	if (value === '#00000000' || value === '#0000') return true;
	if (/^#[0-9a-f]{8}$/i.test(value)) return value.endsWith('00');
	if (/^#[0-9a-f]{4}$/i.test(value)) return value.endsWith('0');
	const rgba = /^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([0-9]*\.?[0-9]+)\s*\)$/i.exec(value);
	if (rgba) return Number(rgba[1]) <= 0;
	return false;
}

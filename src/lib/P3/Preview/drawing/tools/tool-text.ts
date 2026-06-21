/**
 * FILE: src/lib/P3/Preview/drawing/tool-text.ts
 * USED BY: drawing-controller.svelte.ts, drawing-canvas.svelte
 * PURPOSE: Creates simple text annotation items from a click anchor + plain text value.
 * TRIGGER: Text tool click then inline input commit.
 * EVENT FLOW: click anchor → inline input → commit text item.
 * FUNCTIONS: createTextItem
 * CRITICAL:
 * - V1 text is plain, unrotated, and non-rich.
 * - Coordinates are normalized and serializable.
 */

import type { DrawStyleState, PointN, TextItem } from '../drawing-model';
import { clamp01, clampFontSize, createId } from '../drawing-model';

// 🕐 CHANGED: 2026-06-08 00:00 — add rich text style extras param for WYSIWYG font fidelity
// 🔍 SEARCH: "drawing createTextItem extras" - accepts font family, bold, italic, etc. from controller
export interface TextItemExtras {
	fontFamily?: string;
	fontBold?: boolean;
	fontItalic?: boolean;
	fontUnderline?: boolean;
	fontStrikethrough?: boolean;
	textAlign?: 'left' | 'center' | 'right' | 'justify';
	lineHeight?: number;
	letterSpacing?: number;
}

export function createTextItem(point: PointN, text: string, style: DrawStyleState, extras: TextItemExtras = {}): TextItem {
	return {
		id: createId('text'),
		type: 'text',
		color: style.strokeColor,
		width: 1,
		opacity: style.opacity,
		createdAt: Date.now(),
		x: clamp01(point.x),
		y: clamp01(point.y),
		text,
		fontSize: clampFontSize(style.fontSize),
		fontFamily: extras.fontFamily,
		fontBold: extras.fontBold,
		fontItalic: extras.fontItalic,
		fontUnderline: extras.fontUnderline,
		fontStrikethrough: extras.fontStrikethrough,
		textAlign: extras.textAlign,
		lineHeight: extras.lineHeight,
		letterSpacing: extras.letterSpacing,
	};
}

/**
 * FILE: src/lib/features/pdf-js-v2/presets/pdf-preset-types.ts
 * PURPOSE: TypeScript types, runtime validators, and clamp helpers for PDF preset system.
 * CRITICAL:
 *   1) All types are strict — no `any`.
 *   2) Validators return type-narrowed booleans; never throw.
 *   3) Clamp helpers are pure functions; always return a finite number.
 */

// 🔍 SEARCH: "pdf-preset types" - canonical type definitions for preset system

// ── Registry ─────────────────────────────────────────────────────────────────

export type PdfObjectType = 'shape' | 'smart-shape';

export interface PdfRegistryObject {
	id: number;
	key: string;           // e.g. "basic.rectangle"
	tool: string;          // "shape" | "line" | "arrow" | "text"
	label: string;
	category: string;      // "basic" | "connector" | "annotation"
	objectType: PdfObjectType;
}

// ── Appearance ────────────────────────────────────────────────────────────────

export interface PdfPresetShadow {
	enabled: boolean;
	color: string;
	offsetX: number;
	offsetY: number;
	blur: number;
}

export interface PdfPresetAppearance {
	fillColor: string;
	strokeColor: string;
	strokeWidth: number;    // 0–50
	strokeStyle: 'solid' | 'dashed' | 'dash-dot' | 'dotted';
	opacity: number;        // 0–1
	cornerRadius: number;   // 0–200
	shadow: PdfPresetShadow;
}

// ── Geometry ──────────────────────────────────────────────────────────────────

export interface PdfPresetGeometry {
	defaultWidth: number;
	defaultHeight: number;
	minWidth: number;
	minHeight: number;
	aspectRatioLocked: boolean;
}

// ── Text ──────────────────────────────────────────────────────────────────────

export interface PdfPresetText {
	enabled: boolean;
	defaultValue?: string;
	fontFamily?: string;
	fontSize?: number;
	fontColor?: string;
	fontWeight?: number;
	fontStyle?: 'normal' | 'italic';
	align?: 'left' | 'center' | 'right';
	verticalAlign?: 'top' | 'middle' | 'bottom';
	padding?: number;
	autoFit?: boolean;
}

// ── Meta ──────────────────────────────────────────────────────────────────────

export interface PdfPresetMeta {
	builtIn: boolean;
	locked: boolean;
}

// ── Preset (single shape) ─────────────────────────────────────────────────────

export interface PdfPreset {
	id: string;
	kind: 'preset';
	tool: string;
	name: string;
	sourceObjectKey: string;
	isFavorite: boolean;
	sortOrder: number;
	appearance: PdfPresetAppearance;
	geometry: PdfPresetGeometry;
	text: PdfPresetText;
	meta: PdfPresetMeta;
}

// ── Component child ───────────────────────────────────────────────────────────

export interface PdfPresetChild {
	childId: string;
	sourceObjectKey: string;
	relativeX: number;
	relativeY: number;
	width: number;
	height: number;
	appearance: PdfPresetAppearance;
	text?: PdfPresetText;
}

// ── Component (grouped multi-shape) ──────────────────────────────────────────

export interface PdfComponent {
	id: string;
	kind: 'component';
	tool: string;
	name: string;
	isFavorite: boolean;
	sortOrder: number;
	children: PdfPresetChild[];
	boundingBox: { width: number; height: number };
	meta: PdfPresetMeta;
}

// ── Carousel item union ───────────────────────────────────────────────────────

export type PdfCarouselItem = PdfPreset | PdfComponent;

// ── Tool preset list ──────────────────────────────────────────────────────────

export interface PdfToolPresetList {
	activePresetId: string | null;
	presetIds: string[];
}

// ── Settings file ─────────────────────────────────────────────────────────────

export interface PdfShapeRegistry {
	version: string;
	objects: PdfRegistryObject[];
}

export interface PdfSettingsFile {
	version: string;
	shapeRegistry: PdfShapeRegistry;
	toolPresetLists: Record<string, PdfToolPresetList>;
	presets: PdfPreset[];
	components: PdfComponent[];
}

// ── Session file ──────────────────────────────────────────────────────────────

export interface PdfToolSession {
	activePresetId: string | null;
	carouselPage: number;
}

export interface PdfSessionFile {
	version: string;
	toolSessions: Record<string, PdfToolSession>;
}

// ── Validators ────────────────────────────────────────────────────────────────

// 🔍 SEARCH: "pdf-preset validators" - runtime JSON guards

function isString(v: unknown): v is string { return typeof v === 'string'; }
function isNumber(v: unknown): v is number { return typeof v === 'number' && Number.isFinite(v); }
function isBoolean(v: unknown): v is boolean { return typeof v === 'boolean'; }
function isObject(v: unknown): v is Record<string, unknown> { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function validateShadow(v: unknown): v is PdfPresetShadow {
	if (!isObject(v)) return false;
	return isBoolean(v.enabled) && isString(v.color) && isNumber(v.offsetX) && isNumber(v.offsetY) && isNumber(v.blur);
}

function validateAppearance(v: unknown): v is PdfPresetAppearance {
	if (!isObject(v)) return false;
	const styles = ['solid', 'dashed', 'dash-dot', 'dotted'];
	return (
		isString(v.fillColor) && isString(v.strokeColor) && isNumber(v.strokeWidth) &&
		isString(v.strokeStyle) && styles.includes(v.strokeStyle as string) &&
		isNumber(v.opacity) && isNumber(v.cornerRadius) && validateShadow(v.shadow)
	);
}

function validateGeometry(v: unknown): v is PdfPresetGeometry {
	if (!isObject(v)) return false;
	return (
		isNumber(v.defaultWidth) && isNumber(v.defaultHeight) &&
		isNumber(v.minWidth) && isNumber(v.minHeight) && isBoolean(v.aspectRatioLocked)
	);
}

function validateText(v: unknown): v is PdfPresetText {
	if (!isObject(v)) return false;
	return isBoolean(v.enabled);
}

function validateMeta(v: unknown): v is PdfPresetMeta {
	if (!isObject(v)) return false;
	return isBoolean(v.builtIn) && isBoolean(v.locked);
}

export function validatePreset(v: unknown): v is PdfPreset {
	if (!isObject(v)) return false;
	return (
		isString(v.id) && v.kind === 'preset' && isString(v.tool) && isString(v.name) &&
		isString(v.sourceObjectKey) && isBoolean(v.isFavorite) && isNumber(v.sortOrder) &&
		validateAppearance(v.appearance) && validateGeometry(v.geometry) &&
		validateText(v.text) && validateMeta(v.meta)
	);
}

function validateChild(v: unknown): v is PdfPresetChild {
	if (!isObject(v)) return false;
	return (
		isString(v.childId) && isString(v.sourceObjectKey) &&
		isNumber(v.relativeX) && isNumber(v.relativeY) &&
		isNumber(v.width) && isNumber(v.height) && validateAppearance(v.appearance)
	);
}

export function validateComponent(v: unknown): v is PdfComponent {
	if (!isObject(v)) return false;
	if (!isString(v.id) || v.kind !== 'component' || !isString(v.tool) || !isString(v.name)) return false;
	if (!isBoolean(v.isFavorite) || !isNumber(v.sortOrder)) return false;
	if (!Array.isArray(v.children) || v.children.length < 2) return false;
	if (!v.children.every(validateChild)) return false;
	if (!isObject(v.boundingBox) || !isNumber((v.boundingBox as Record<string, unknown>).width) || !isNumber((v.boundingBox as Record<string, unknown>).height)) return false;
	return validateMeta(v.meta);
}

function validateToolPresetList(v: unknown): v is PdfToolPresetList {
	if (!isObject(v)) return false;
	return (v.activePresetId === null || isString(v.activePresetId)) && Array.isArray(v.presetIds) && v.presetIds.every(isString);
}

export function validateSettingsFile(v: unknown): v is PdfSettingsFile {
	if (!isObject(v)) return false;
	if (!isString(v.version)) return false;
	if (!isObject(v.shapeRegistry)) return false;
	if (!isObject(v.toolPresetLists)) return false;
	for (const k of Object.keys(v.toolPresetLists as Record<string, unknown>)) {
		if (!validateToolPresetList((v.toolPresetLists as Record<string, unknown>)[k])) return false;
	}
	if (!Array.isArray(v.presets) || !v.presets.every(validatePreset)) return false;
	if (!Array.isArray(v.components) || !v.components.every(validateComponent)) return false;
	return true;
}

export function validateSessionFile(v: unknown): v is PdfSessionFile {
	if (!isObject(v)) return false;
	if (!isString(v.version)) return false;
	if (!isObject(v.toolSessions)) return false;
	for (const k of Object.keys(v.toolSessions as Record<string, unknown>)) {
		const s = (v.toolSessions as Record<string, unknown>)[k];
		if (!isObject(s)) return false;
		const ts = s as Record<string, unknown>;
		if (ts.activePresetId !== null && !isString(ts.activePresetId)) return false;
		if (!isNumber(ts.carouselPage)) return false;
	}
	return true;
}

// ── Clamp helpers ─────────────────────────────────────────────────────────────

// 🔍 SEARCH: "pdf-preset clamp helpers" - numeric guards for UI inputs
export function clampOpacity(v: number): number    { return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1)); }
export function clampStrokeWidth(v: number): number { return Math.max(0, Math.min(50, Number.isFinite(v) ? v : 1)); }
export function clampCornerRadius(v: number): number { return Math.max(0, Math.min(200, Number.isFinite(v) ? v : 0)); }
export function clampSize(v: number): number        { return Math.max(1, Number.isFinite(v) ? v : 1); }

// Consolidated icon mapping from existing getFileIcon functions
// Merges logic from DetailsView.svelte, ListView.svelte, and EnhancedGridPanel.svelte

import type { FileItem as MainFileItem } from '$lib/shared/core-types';
import type { FileItem as ViewFileItem } from '$lib/folderViews/view.types';
import { getSVGIconPath } from './svgIcons';

export const EXT_ICON_MAP: Record<string, string> = {
	// Images (consistent across DetailsView + ListView)
	png: '🖼️',
	jpg: '🖼️',
	jpeg: '🖼️',
	gif: '🖼️',
	webp: '🖼️',
	bmp: '🖼️',
	svg: '🖼️',
	ico: '🖼️',
	tiff: '🖼️',
	heic: '🖼️',

	// Videos (consistent across all)
	mp4: '🎬',
	avi: '🎬',
	mov: '🎬',
	mkv: '🎬',
	webm: '🎬',
	flv: '🎬',
	wmv: '🎬',
	m4v: '🎬',
	mpeg: '🎬',
	mpg: '🎬',

	// Audio (consistent across all)
	mp3: '🎵',
	wav: '🎵',
	flac: '🎵',
	aac: '🎵',
	ogg: '🎵',
	wma: '🎵',
	m4a: '🎵',
	oga: '🎵',
	opus: '🎵',

	// Documents (merge all variants)
	pdf: '📕',
	doc: '📘',
	docx: '📘',
	odt: '📘',
	rtf: '📘',
	rtfd: '📘',
	pages: '📘',
	xls: '📊',
	xlsx: '📊',
	ods: '📊',
	csv: '📊',
	ppt: '📙',
	pptx: '📙',
	odp: '📙',
	key: '📙',

	// Code (merge all variants)
	js: '💾',
	ts: '💾',
	jsx: '💾',
	tsx: '💾',
	py: '💾',
	java: '💾',
	c: '💾',
	cpp: '💾',
	cs: '💾',
	go: '💾',
	rs: '💾',
	php: '💾',
	rb: '💾',
	swift: '💾',
	kt: '💾',
	sh: '💾',
	ps1: '💾',
	bat: '💾',
	cmd: '💾',
	html: '📄',
	css: '📄',
	scss: '📄',
	xml: '📄',
	json: '📄',
	yaml: '📄',
	yml: '📄',
	toml: '📄',
	ini: '📄',
	cfg: '📄',

	// Archives (merge all variants)
	zip: '📦',
	rar: '📦',
	'7z': '📦',
	tar: '📦',
	gz: '📦',
	bz2: '📦',
	xz: '📦',
	lz: '📦',
	lzma: '📦',
	iso: '📦',

	// Executables (consistent)
	exe: '⚙️',
	msi: '⚙️',
	app: '⚙️',
	dmg: '⚙️',
	deb: '⚙️',
	rpm: '⚙️',
	bin: '⚙️',
	apk: '⚙️',
	pkg: '⚙️',

	// E-books (from existing mapping)
	epub: '📚',
	mobi: '📚',
	azw: '📚',
	azw3: '📚',
	fb2: '📚',
	djvu: '📚',

	// Fonts (from existing mapping)
	ttf: '🔤',
	otf: '🔤',
	woff: '🔤',
	woff2: '🔤',

	// Text files (from existing mapping)
	txt: '📝',
	md: '📝',
	log: '📝',
	nfo: '📝',

	// Default
	default: '📄'
};

/**
 * Get file icon based on file extension
 * Consolidated from multiple getFileIcon functions across components
 */
export function getFileIcon(item: MainFileItem | ViewFileItem): string {
	if (item.kind === 'folder') return '📁';

	const ext = item.ext?.toLowerCase() || '';
	return EXT_ICON_MAP[ext] || EXT_ICON_MAP.default;
}

/**
 * Get icon for file path (when FileItem is not available)
 */
export function getFileIconFromPath(path: string, isFolder: boolean = false): string {
	if (isFolder) return '📁';

	const ext = path.split('.').pop()?.toLowerCase() || '';
	return EXT_ICON_MAP[ext] || EXT_ICON_MAP.default;
}

/**
 * Check if file extension has a specific icon mapping
 */
export function hasIconMapping(extension: string): boolean {
	return extension.toLowerCase() in EXT_ICON_MAP;
}

/**
 * Get SVG path for file type (for components that use SVG icons)
 */
export function getFileIconSVG(item: MainFileItem | ViewFileItem): string {
	return getSVGIconPath(item);
}

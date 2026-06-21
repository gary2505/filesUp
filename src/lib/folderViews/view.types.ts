/**
 * This is view.types.ts
 * Used by: $lib/folderViews/ListView.svelte, GridView.svelte, DetailsView.svelte, ViewHost.svelte, $lib/services/IconService/, $lib/components/IconForFile.svelte, IconForFileSVG.svelte
 * Purpose: Defines shared TypeScript types for folder view components including FileItem, ViewProps, SelectionState, and ViewEvents interfaces
 * Trigger: Imported by view components and icon services for type safety
 * Event Flow: Type definitions used across views → ensure consistent props/events → compile-time type checking
 * Functions: N/A (type definitions only)
 */

// src/lib/views/shared/view.types.ts
export type ViewMode = 'list' | 'grid' | 'gallery' | 'details';
export type IconSize = 'small' | 'medium' | 'large' | 'xlarge';

export type FileKind = 'file' | 'folder';

export interface FileItem {
	id: string; // stable key
	name: string;
	path: string; // absolute path
	kind: FileKind; // 'file' | 'folder'
	size?: number; // bytes
	ext?: string; // 'jpg', 'pdf', etc.
	modifiedAt?: number; // ms epoch
	createdAt?: number; // ms epoch
	mime?: string;
}

export interface ViewSettings {
	mode: ViewMode; // 'list' | 'grid' | 'details'
	iconSize: IconSize; // 'small' | 'medium' | 'large'
}

export interface SelectionState {
	isSelected: (id: string) => boolean;
	toggle: (id: string, multi?: boolean) => void;
	selectOnly: (id: string) => void;
}

export interface ViewProps {
	items: FileItem[];
	settings: ViewSettings;
	selection: SelectionState;
	// optional flags
	loading?: boolean;
	emptyLabel?: string;
}

// Events all views should dispatch
export interface ViewEvents {
	// open item in P3 (single click for files, double for folders — or however you prefer)
	open: { item: FileItem };
	// preview/hover intent (optional; Grid often uses this)
	preview: { item: FileItem };
	// context menu request
	contextmenu: { item: FileItem; x: number; y: number };
	// ask parent to change sorting (Details header clicks, etc.)
	sortChange: {
		key: 'name' | 'modifiedAt' | 'createdAt' | 'size' | 'type';
		direction: 'asc' | 'desc';
	};
}

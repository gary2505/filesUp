/**
 * This is src/lib/utils/viewCss.ts
 * Used by: not used
 * Purpose: Builds CSS classes for different view modes and sizes
 * Trigger: Called when rendering file views
 * Event Flow: Returns class strings based on mode and size
 * List of functions: buildViewClasses, DEFAULT_DETAILS_COLUMNS
 */

import type { ViewMode, IconSize } from '$lib/P2/store/view.store';

type Parts = 'container' | 'item' | 'thumb' | 'label' | 'row';
export type ViewClasses = Record<Parts, string>;

const GRID_COLS = 'grid grid-cols-[repeat(auto-fill,minmax(var(--cell),1fr))] gap-2';
const LIST_BASE = 'divide-y divide-base-300';
const ROW_BASE = 'flex items-center gap-3 px-2';

const CELL_BY_SIZE: Record<IconSize, string> = {
	xlarge: '[_--cell:16rem]',
	large: '[_--cell:12rem]',
	medium: '[_--cell:9rem]',
	small: '[_--cell:7rem]'
};

const THUMB_BY_SIZE: Record<IconSize, string> = {
	xlarge: 'w-40 h-32 rounded-xl object-cover',
	large: 'w-32 h-24 rounded-lg object-cover',
	medium: 'w-24 h-20 rounded-lg object-cover',
	small: 'w-20 h-16 rounded-md object-cover'
};

const ICON_BY_SIZE: Record<IconSize, string> = {
	xlarge: 'w-12 h-12',
	large: 'w-10 h-10',
	medium: 'w-8 h-8',
	small: 'w-6 h-6'
};

const ROW_H_BY_SIZE: Record<IconSize, string> = {
	xlarge: 'h-16',
	large: 'h-14',
	medium: 'h-11',
	small: 'h-9'
};

/** Build classes for a given mode+size */
export function buildViewClasses(mode: ViewMode, size: IconSize): ViewClasses {
	if (mode === 'grid' || mode === 'gallery') {
		return {
			container: `${GRID_COLS} ${CELL_BY_SIZE[size]}`,
			item: 'group rounded-xl p-2 hover:bg-base-200 focus:bg-base-200 cursor-pointer select-none',
			thumb: THUMB_BY_SIZE[size],
			label: 'mt-1 line-clamp-2 text-sm',
			row: '' // unused in gallery
		};
	}

	if (mode === 'list') {
		return {
			container: `${LIST_BASE}`,
			item: `${ROW_BASE} ${ROW_H_BY_SIZE[size]} hover:bg-base-200 focus:bg-base-200 cursor-pointer select-none`,
			thumb: ICON_BY_SIZE[size], // small file icon (not big preview)
			label: 'truncate',
			row: 'grid grid-cols-[auto_1fr_auto] items-center gap-3' // icon | name | meta
		};
	}

	// details
	return {
		container: 'table w-full border-separate border-spacing-0',
		item: 'table-row hover:bg-base-200 focus:bg-base-200',
		thumb: 'w-5 h-5', // tiny icon in first column
		label: 'truncate',
		row: 'table-row' // semantic table row
	};
}

/** Optional: column config for Details */
export type DetailsColumn = {
	key: string;
	label: string;
	width?: string;
	align?: 'left' | 'right' | 'center';
};
export const DEFAULT_DETAILS_COLUMNS: DetailsColumn[] = [
	{ key: 'name', label: 'Name', width: 'minmax(12rem,1fr)' },
	{ key: 'type', label: 'Type', width: '12rem' },
	{ key: 'size', label: 'Size', width: '8rem', align: 'right' },
	{ key: 'date', label: 'Date modified', width: '14rem' }
];

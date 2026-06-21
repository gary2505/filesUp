/**
 * FILE: src/lib/features/compare/compare-types.ts
 * PURPOSE: Shared types for folder/file compare sessions.
 * NOTE: Keep JSON-serializable across the Tauri boundary.
 */

export type CompareMode = 'two-way' | 'three-way';
export type ScanMode = 'quick' | 'deep';
export type Criteria = 'name' | 'name-size' | 'name-date' | 'name-size-date' | 'name-hash';

// Added: 'error' so Filter:errors is meaningful.
export type NodeStatus =
	| 'same'
	| 'diff'
	| 'left-only'
	| 'right-only'
	| 'conflict'
	| 'type-mismatch'
	| 'error';

export type CompareFilter =
	| 'all'
	| 'diffs'
	| 'same'
	| 'left-only'
	| 'right-only'
	| 'errors'
	| 'conflicts';

export interface CompareOptions {
	mode: CompareMode;
	scanMode: ScanMode;
	criteria: Criteria;

	matchCase: boolean;
	ignoreHidden: boolean;
	followSymlinks: boolean;
	maxDepth?: number;
	includeGlobs: string[];
	excludeGlobs: string[];

	excludeOsMeta: boolean;
	excludeBackup: boolean;
	excludeVcs: boolean;

	mtimeToleranceSecs: number;
	maxHashBytes?: number;
}

export interface NodeMeta {
	size?: number;
	mtimeSecs?: number;
	hashBlake3?: string;
}

export interface CompareNode {
	relPath: string; // display path from backend
	name: string;
	isDir: boolean;

	status: NodeStatus;

	leftExists: boolean;
	rightExists: boolean;

	left?: NodeMeta;
	right?: NodeMeta;

	/** True when the missing side's path was found in the Windows Recycle Bin (deleted). */
	inRecycleBin?: boolean;
}

export interface CompareRequest {
	mode: CompareMode;
	leftPath: string;
	rightPath: string;
	basePath?: string; // only for 3-way
	options: CompareOptions;
}

export interface CompareProgress {
	scanned: number;
	hashed: number;
	queuedHash: number;
}

export interface CompareTotals {
	total: number;
	same: number;
	diff: number;
	leftOnly: number;
	rightOnly: number;
	errors: number;
	conflicts?: number; // 3-way only
}

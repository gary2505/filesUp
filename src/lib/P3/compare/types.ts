/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * FILE: src/lib/P3/compare/types.ts
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * PURPOSE:
 *   TypeScript interfaces for folder comparison feature between P2 and P3.
 *
 * USED BY:
 *   - src/lib/P3/compare/store.ts
 *   - src/lib/P3/compare/engine.ts
 *   - src/lib/P3/compare/operations.ts
 *   - src/lib/P3/compare/*.svelte components
 *
 * ═══════════════════════════════════════════════════════════════════════════════
 */

// ═══════════════════════════════════════════════════════════════════════════════
// COMPARISON STATUS & FILTERS
// ═══════════════════════════════════════════════════════════════════════════════

/** Status of a compared item */
export type CompareStatus = 'same' | 'diff' | 'left-only' | 'right-only';

/** Filter options for display */
export type CompareFilter = 'all' | 'same' | 'diff' | 'left' | 'right';

/** Which side an item belongs to */
export type CompareSide = 'left' | 'right' | 'both';

// ═══════════════════════════════════════════════════════════════════════════════
// COMPARISON OPTIONS
// ═══════════════════════════════════════════════════════════════════════════════

/** All configuration options for folder comparison */
export interface CompareOptions {
	// Comparison methods
	quick: boolean; // Quick comparison (metadata only)
	byName: boolean; // Compare by filename
	bySize: boolean; // Compare by file size
	byDate: boolean; // Compare by modification date
	matchCase: boolean; // Case-sensitive name matching
	normalizeUnicode: boolean; // Normalize Unicode paths (NFC)
	ignorePatterns: boolean; // Use ignore patterns
	ignoreTimezone: boolean; // Ignore timezone differences (UTC)

	// Deep comparison
	fullScan: boolean; // Full recursive scan (slower)
	verifyHash: boolean; // Verify content via hash (MD5/SHA)

	// Include patterns
	includePatterns: string; // Comma-separated patterns: *.*, *.txt, *.docx

	// Exclude options
	excludeBackup: boolean; // Skip *.bak, *~ files
	excludeOsMeta: boolean; // Skip Thumbs.db, .DS_Store
	excludeVcs: boolean; // Skip .git, .svn, .hg folders
	hideBinary: boolean; // Hide binary files in results
	hideMedia: boolean; // Hide images/audio/video in results
	excludePatterns: string; // Comma-separated exclude patterns
}

/** Default comparison options */
export const DEFAULT_COMPARE_OPTIONS: CompareOptions = {
	quick: true,
	byName: true,
	bySize: true,
	byDate: true,
	matchCase: false,
	normalizeUnicode: true,
	ignorePatterns: false,
	ignoreTimezone: true,
	fullScan: false,
	verifyHash: false,
	includePatterns: '*.*',
	excludeBackup: true,
	excludeOsMeta: true,
	excludeVcs: true,
	hideBinary: false,
	hideMedia: false,
	excludePatterns: ''
};

// ═══════════════════════════════════════════════════════════════════════════════
// COMPARED ITEMS
// ═══════════════════════════════════════════════════════════════════════════════

/** A single compared item (file or folder) */
export interface CompareItem {
	/** Unique identifier (normalized path) */
	id: string;

	/** Display name */
	name: string;

	/** Relative path from comparison root */
	relativePath: string;

	/** Is this a directory? */
	isDir: boolean;

	/** Comparison status */
	status: CompareStatus;

	/** Which side(s) this item exists on */
	side: CompareSide;

	// Left side info (P2)
	leftPath?: string;
	leftSize?: number;
	leftModified?: number;
	leftHash?: string;

	// Right side info (P3)
	rightPath?: string;
	rightSize?: number;
	rightModified?: number;
	rightHash?: string;

	// Difference details (when status = 'diff')
	sizeDiff?: number; // Positive = left bigger, negative = right bigger
	dateDiff?: number; // ms difference
	contentDiff?: boolean; // Hash mismatch
}

// ═══════════════════════════════════════════════════════════════════════════════
// COMPARISON RESULTS
// ═══════════════════════════════════════════════════════════════════════════════

/** Statistics from comparison */
export interface CompareStats {
	total: number;
	same: number;
	different: number;
	leftOnly: number;
	rightOnly: number;
	percentIdentical: number;

	// Size stats
	totalSizeLeft: number;
	totalSizeRight: number;

	// Counts by type
	filesCompared: number;
	foldersCompared: number;
}

/** Full comparison result */
export interface CompareResult {
	/** Left folder path (P2) */
	leftPath: string;

	/** Right folder path (P3) */
	rightPath: string;

	/** All compared items */
	items: CompareItem[];

	/** Comparison statistics */
	stats: CompareStats;

	/** Options used for this comparison */
	options: CompareOptions;

	/** Timestamp when comparison was performed */
	timestamp: number;

	/** Duration in milliseconds */
	duration: number;
}

// ═══════════════════════════════════════════════════════════════════════════════
// COMPARISON STATE
// ═══════════════════════════════════════════════════════════════════════════════

/** Current state of comparison operation */
export type ComparePhase =
	| 'idle' // No comparison active
	| 'scanning-left' // Scanning left folder (P2)
	| 'scanning-right' // Scanning right folder (P3)
	| 'comparing' // Comparing items
	| 'hashing' // Computing hashes (if verifyHash enabled)
	| 'complete' // Comparison complete
	| 'error' // Error occurred
	| 'cancelled'; // User cancelled

/** Progress info during comparison */
export interface CompareProgress {
	phase: ComparePhase;
	current: number;
	total: number;
	currentItem?: string;
	message?: string;
}

// ═══════════════════════════════════════════════════════════════════════════════
// SELECTION & ACTIONS
// ═══════════════════════════════════════════════════════════════════════════════

/** Selected items for bulk operations */
export interface CompareSelection {
	items: Set<string>; // Set of item IDs
	leftPaths: string[]; // Selected left paths
	rightPaths: string[]; // Selected right paths
}

/** Action types for compare operations */
export type CompareActionType =
	| 'copy-to-right' // Copy L → R
	| 'copy-to-left' // Copy R → L
	| 'move-to-right' // Move L → R
	| 'move-to-left' // Move R → L
	| 'sync-to-right' // Mirror L → R (copy + delete)
	| 'delete-left' // Delete from L
	| 'delete-right'; // Delete from R

/** Action request */
export interface CompareActionRequest {
	action: CompareActionType;
	items: CompareItem[];
	leftBasePath: string;
	rightBasePath: string;
}

// ═══════════════════════════════════════════════════════════════════════════════
// FILE INFO (for scanning)
// ═══════════════════════════════════════════════════════════════════════════════

/** Raw file info from filesystem scan */
export interface FileInfo {
	path: string;
	name: string;
	relativePath: string;
	isDir: boolean;
	size: number;
	modified: number; // Unix timestamp in ms
}

/** Scan result from one folder */
export interface ScanResult {
	basePath: string;
	items: Map<string, FileInfo>; // Keyed by relativePath (normalized)
	totalFiles: number;
	totalFolders: number;
	totalSize: number;
}

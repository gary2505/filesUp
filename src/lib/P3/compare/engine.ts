/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * FILE: src/lib/P3/compare/engine.ts
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * PURPOSE:
 *   Comparison engine for folder comparison between P2 and P3.
 *   Scans both folders, matches items, and computes differences.
 *
 * USED BY:
 *   - src/lib/P3/compare/CompareButton.svelte
 *   - src/lib/P3/compare/operations.ts
 *
 * PATTERN:
 *   - Uses existing Tauri commands for filesystem access
 *   - Streams results for large directories
 *   - Supports cancellation via generation counter
 *
 * ═══════════════════════════════════════════════════════════════════════════════
 */

import { invoke } from '@tauri-apps/api/core';
import { get } from 'svelte/store';
import { notifyHint } from '$lib/shared/ui/notify';

// 🔍 SEARCH: "compare scan_failed debounce" - fire at most once per scan session
let _scanFailedFired = false;
import type {
	CompareOptions,
	CompareResult,
	CompareItem,
	CompareStats,
	CompareStatus,
	CompareSide,
	FileInfo,
	ScanResult,
	ComparePhase
} from './types';
import {
	compareOptions,
	leftPath,
	rightPath,
	updateProgress,
	setCompareResult,
	setCompareError,
	comparePhase
} from './store';

// ═══════════════════════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════════════════════

// OS metadata files to skip
const OS_META_FILES = new Set([
	'thumbs.db',
	'desktop.ini',
	'.ds_store',
	'._*',
	'.spotlight-v100',
	'.trashes',
	'.fseventsd',
	'$recycle.bin',
	'system volume information'
]);

// VCS folders to skip
const VCS_FOLDERS = new Set(['.git', '.svn', '.hg', '.bzr', 'cvs', '.cvs']);

// Backup file patterns
const BACKUP_PATTERNS = [
	/\.bak$/i,
	/\.backup$/i,
	/\.old$/i,
	/~$/,
	/\.orig$/i,
	/\.tmp$/i,
	/\.temp$/i
];

// Binary file extensions
const BINARY_EXTENSIONS = new Set([
	'exe',
	'dll',
	'so',
	'dylib',
	'bin',
	'obj',
	'o',
	'a',
	'lib',
	'pyc',
	'pyo',
	'class',
	'jar',
	'war',
	'ear',
	'zip',
	'tar',
	'gz',
	'bz2',
	'xz',
	'7z',
	'rar',
	'pdf',
	'doc',
	'docx',
	'xls',
	'xlsx',
	'ppt',
	'pptx'
]);

// Media file extensions
const MEDIA_EXTENSIONS = new Set([
	'jpg',
	'jpeg',
	'png',
	'gif',
	'bmp',
	'webp',
	'svg',
	'ico',
	'tiff',
	'tif',
	'mp3',
	'wav',
	'ogg',
	'flac',
	'aac',
	'm4a',
	'wma',
	'mp4',
	'avi',
	'mkv',
	'mov',
	'wmv',
	'flv',
	'webm',
	'm4v'
]);

// ═══════════════════════════════════════════════════════════════════════════════
// GENERATION COUNTER (for cancellation)
// ═══════════════════════════════════════════════════════════════════════════════

let currentGeneration = 0;

function bumpGeneration(): number {
	currentGeneration++;
	return currentGeneration;
}

function isCurrentGeneration(gen: number): boolean {
	return gen === currentGeneration;
}

// ═══════════════════════════════════════════════════════════════════════════════
// UTILITY FUNCTIONS
// ═══════════════════════════════════════════════════════════════════════════════

/** Normalize path for comparison */
function normalizePath(path: string, options: CompareOptions): string {
	let normalized = path.replace(/\\/g, '/');

	if (!options.matchCase) {
		normalized = normalized.toLowerCase();
	}

	if (options.normalizeUnicode) {
		normalized = normalized.normalize('NFC');
	}

	return normalized;
}

/** Get file extension (lowercase) */
function getExtension(name: string): string {
	const idx = name.lastIndexOf('.');
	return idx > 0 ? name.slice(idx + 1).toLowerCase() : '';
}

/** Check if file matches include patterns */
function matchesIncludePatterns(name: string, patterns: string): boolean {
	if (!patterns || patterns.trim() === '*.*' || patterns.trim() === '*') {
		return true;
	}

	const patternList = patterns.split(',').map((p) => p.trim().toLowerCase());
	const nameLower = name.toLowerCase();

	for (const pattern of patternList) {
		if (!pattern) continue;

		// Simple wildcard matching
		if (pattern === '*.*' || pattern === '*') {
			return true;
		}

		if (pattern.startsWith('*.')) {
			const ext = pattern.slice(2);
			if (nameLower.endsWith('.' + ext)) {
				return true;
			}
		} else if (pattern.includes('*')) {
			// Convert glob to regex
			const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$', 'i');
			if (regex.test(nameLower)) {
				return true;
			}
		} else {
			if (nameLower === pattern) {
				return true;
			}
		}
	}

	return false;
}

/** Check if file should be excluded */
function shouldExclude(name: string, isDir: boolean, options: CompareOptions): boolean {
	const nameLower = name.toLowerCase();

	// OS metadata
	if (options.excludeOsMeta && OS_META_FILES.has(nameLower)) {
		return true;
	}

	// VCS folders
	if (options.excludeVcs && isDir && VCS_FOLDERS.has(nameLower)) {
		return true;
	}

	// Backup files
	if (options.excludeBackup && !isDir) {
		for (const pattern of BACKUP_PATTERNS) {
			if (pattern.test(nameLower)) {
				return true;
			}
		}
	}

	// Binary files
	if (options.hideBinary && !isDir) {
		const ext = getExtension(name);
		if (BINARY_EXTENSIONS.has(ext)) {
			return true;
		}
	}

	// Media files
	if (options.hideMedia && !isDir) {
		const ext = getExtension(name);
		if (MEDIA_EXTENSIONS.has(ext)) {
			return true;
		}
	}

	// Custom exclude patterns
	if (options.excludePatterns) {
		const patterns = options.excludePatterns.split(',').map((p) => p.trim().toLowerCase());
		for (const pattern of patterns) {
			if (!pattern) continue;

			if (pattern.startsWith('*.')) {
				const ext = pattern.slice(2);
				if (nameLower.endsWith('.' + ext)) {
					return true;
				}
			} else if (pattern.includes('*')) {
				const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$', 'i');
				if (regex.test(nameLower)) {
					return true;
				}
			} else if (nameLower === pattern) {
				return true;
			}
		}
	}

	return false;
}

// ═══════════════════════════════════════════════════════════════════════════════
// FILESYSTEM SCANNING
// ═══════════════════════════════════════════════════════════════════════════════

interface DirEntry {
	name: string;
	path: string;
	is_directory: boolean;
	size: number;
	modified_ms: number;
}

/** Scan a single folder (non-recursive) */
async function scanFolderShallow(
	basePath: string,
	options: CompareOptions,
	gen: number
): Promise<FileInfo[]> {
	try {
		const entries = await invoke<DirEntry[]>('list_dir_simple', { path: basePath });

		if (!isCurrentGeneration(gen)) {
			return [];
		}

		const results: FileInfo[] = [];

		for (const entry of entries) {
			// Check cancellation
			if (!isCurrentGeneration(gen)) {
				return results;
			}

			// Apply filters
			if (shouldExclude(entry.name, entry.is_directory, options)) {
				continue;
			}

			if (!entry.is_directory && !matchesIncludePatterns(entry.name, options.includePatterns)) {
				continue;
			}

			results.push({
				path: entry.path,
				name: entry.name,
				relativePath: entry.name,
				isDir: entry.is_directory,
				size: entry.size,
				modified: entry.modified_ms
			});
		}

		return results;
	} catch (err) {
		console.error('[CompareEngine] Failed to scan folder:', basePath, err);
		return [];
	}
}

/** Scan a folder recursively */
async function scanFolderDeep(
	basePath: string,
	options: CompareOptions,
	gen: number,
	onProgress: (count: number) => void
): Promise<Map<string, FileInfo>> {
	const results = new Map<string, FileInfo>();
	const stack: { path: string; relativePath: string }[] = [{ path: basePath, relativePath: '' }];
	let count = 0;

	while (stack.length > 0) {
		if (!isCurrentGeneration(gen)) {
			return results;
		}

		const { path, relativePath } = stack.pop()!;

		try {
			const entries = await invoke<DirEntry[]>('list_dir_simple', { path });

			for (const entry of entries) {
				if (!isCurrentGeneration(gen)) {
					return results;
				}

				const itemRelativePath = relativePath ? `${relativePath}/${entry.name}` : entry.name;

				// Apply filters
				if (shouldExclude(entry.name, entry.is_directory, options)) {
					continue;
				}

				if (!entry.is_directory && !matchesIncludePatterns(entry.name, options.includePatterns)) {
					continue;
				}

				const normalizedKey = normalizePath(itemRelativePath, options);

				results.set(normalizedKey, {
					path: entry.path,
					name: entry.name,
					relativePath: itemRelativePath,
					isDir: entry.is_directory,
					size: entry.size,
					modified: entry.modified_ms
				});

				count++;
				if (count % 100 === 0) {
					onProgress(count);
				}

				// Queue subdirectory for scanning
				if (entry.is_directory && options.fullScan) {
					stack.push({ path: entry.path, relativePath: itemRelativePath });
				}
			}
		} catch (err) {
			console.warn('[CompareEngine] Failed to scan:', path, err);
			if (!_scanFailedFired) {
				_scanFailedFired = true;
				const { showWarningCompareScanFailed } = await import('$lib/features/ui/warning-modals');
				showWarningCompareScanFailed(path, err);
			}
		}
	}

	onProgress(count);
	return results;
}

// ═══════════════════════════════════════════════════════════════════════════════
// COMPARISON LOGIC
// ═══════════════════════════════════════════════════════════════════════════════

/** Compare file metadata */
function compareItems(
	leftInfo: FileInfo | undefined,
	rightInfo: FileInfo | undefined,
	options: CompareOptions
): { status: CompareStatus; sizeDiff?: number; dateDiff?: number } {
	// Only on left
	if (leftInfo && !rightInfo) {
		return { status: 'left-only' };
	}

	// Only on right
	if (!leftInfo && rightInfo) {
		return { status: 'right-only' };
	}

	// Both exist - compare
	if (leftInfo && rightInfo) {
		// Type mismatch (one is dir, other is file)
		if (leftInfo.isDir !== rightInfo.isDir) {
			return { status: 'diff' };
		}

		// For directories, just check existence
		if (leftInfo.isDir) {
			return { status: 'same' };
		}

		// Compare by size
		if (options.bySize && leftInfo.size !== rightInfo.size) {
			return {
				status: 'diff',
				sizeDiff: leftInfo.size - rightInfo.size
			};
		}

		// Compare by date (with timezone tolerance)
		if (options.byDate) {
			const dateDiff = leftInfo.modified - rightInfo.modified;
			const tolerance = options.ignoreTimezone ? 3600000 : 1000; // 1 hour or 1 second

			if (Math.abs(dateDiff) > tolerance) {
				return {
					status: 'diff',
					dateDiff
				};
			}
		}

		return { status: 'same' };
	}

	return { status: 'same' };
}

/** Build comparison results */
function buildCompareItems(
	leftItems: Map<string, FileInfo>,
	rightItems: Map<string, FileInfo>,
	options: CompareOptions
): CompareItem[] {
	const results: CompareItem[] = [];
	const processedKeys = new Set<string>();

	// Process left items
	for (const [key, leftInfo] of leftItems) {
		processedKeys.add(key);

		const rightInfo = rightItems.get(key);
		const comparison = compareItems(leftInfo, rightInfo, options);

		const side: CompareSide = rightInfo ? 'both' : 'left';

		results.push({
			id: key,
			name: leftInfo.name,
			relativePath: leftInfo.relativePath,
			isDir: leftInfo.isDir,
			status: comparison.status,
			side,
			leftPath: leftInfo.path,
			leftSize: leftInfo.size,
			leftModified: leftInfo.modified,
			rightPath: rightInfo?.path,
			rightSize: rightInfo?.size,
			rightModified: rightInfo?.modified,
			sizeDiff: comparison.sizeDiff,
			dateDiff: comparison.dateDiff
		});
	}

	// Process right-only items
	for (const [key, rightInfo] of rightItems) {
		if (processedKeys.has(key)) continue;

		results.push({
			id: key,
			name: rightInfo.name,
			relativePath: rightInfo.relativePath,
			isDir: rightInfo.isDir,
			status: 'right-only',
			side: 'right',
			rightPath: rightInfo.path,
			rightSize: rightInfo.size,
			rightModified: rightInfo.modified
		});
	}

	// Sort: folders first, then by name
	results.sort((a, b) => {
		if (a.isDir !== b.isDir) {
			return a.isDir ? -1 : 1;
		}
		return a.name.localeCompare(b.name);
	});

	return results;
}

/** Calculate statistics */
function calculateStats(
	items: CompareItem[],
	leftItems: Map<string, FileInfo>,
	rightItems: Map<string, FileInfo>
): CompareStats {
	let same = 0;
	let different = 0;
	let leftOnly = 0;
	let rightOnly = 0;
	let filesCompared = 0;
	let foldersCompared = 0;

	for (const item of items) {
		switch (item.status) {
			case 'same':
				same++;
				break;
			case 'diff':
				different++;
				break;
			case 'left-only':
				leftOnly++;
				break;
			case 'right-only':
				rightOnly++;
				break;
		}

		if (item.isDir) {
			foldersCompared++;
		} else {
			filesCompared++;
		}
	}

	const total = items.length;
	const percentIdentical = total > 0 ? Math.round((same / total) * 100) : 100;

	// Calculate total sizes
	let totalSizeLeft = 0;
	let totalSizeRight = 0;

	for (const info of leftItems.values()) {
		if (!info.isDir) totalSizeLeft += info.size;
	}

	for (const info of rightItems.values()) {
		if (!info.isDir) totalSizeRight += info.size;
	}

	return {
		total,
		same,
		different,
		leftOnly,
		rightOnly,
		percentIdentical,
		totalSizeLeft,
		totalSizeRight,
		filesCompared,
		foldersCompared
	};
}

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN COMPARISON FUNCTION
// ═══════════════════════════════════════════════════════════════════════════════

/** Run folder comparison */
export async function runComparison(): Promise<CompareResult | null> {
	const gen = bumpGeneration();
	// 🔍 SEARCH: "compare scan_failed debounce" - reset so first error of new scan is shown
	_scanFailedFired = false;
	const startTime = Date.now();

	const options = get(compareOptions);
	const left = get(leftPath);
	const right = get(rightPath);

	if (!left || !right) {
		setCompareError('Both left and right paths must be set');
		return null;
	}

	console.log('[CompareEngine] Starting comparison:', { left, right, options });

	try {
		// Phase 1: Scan left folder
		updateProgress('scanning-left', 0, 0);

		const leftItems = options.fullScan
			? await scanFolderDeep(left, options, gen, (count) => {
					if (isCurrentGeneration(gen)) {
						updateProgress('scanning-left', count, 0);
					}
				})
			: await (async () => {
					const items = await scanFolderShallow(left, options, gen);
					const map = new Map<string, FileInfo>();
					for (const item of items) {
						map.set(normalizePath(item.relativePath, options), item);
					}
					return map;
				})();

		if (!isCurrentGeneration(gen)) {
			console.log('[CompareEngine] Cancelled during left scan');
			return null;
		}

		// Phase 2: Scan right folder
		updateProgress('scanning-right', 0, 0);

		const rightItems = options.fullScan
			? await scanFolderDeep(right, options, gen, (count) => {
					if (isCurrentGeneration(gen)) {
						updateProgress('scanning-right', count, 0);
					}
				})
			: await (async () => {
					const items = await scanFolderShallow(right, options, gen);
					const map = new Map<string, FileInfo>();
					for (const item of items) {
						map.set(normalizePath(item.relativePath, options), item);
					}
					return map;
				})();

		if (!isCurrentGeneration(gen)) {
			console.log('[CompareEngine] Cancelled during right scan');
			return null;
		}

		// Phase 3: Compare items
		const totalItems = leftItems.size + rightItems.size;
		updateProgress('comparing', 0, totalItems);

		const compareItems = buildCompareItems(leftItems, rightItems, options);

		if (!isCurrentGeneration(gen)) {
			console.log('[CompareEngine] Cancelled during comparison');
			return null;
		}

		// Phase 4: Calculate stats
		const stats = calculateStats(compareItems, leftItems, rightItems);

		const duration = Date.now() - startTime;

		const result: CompareResult = {
			leftPath: left,
			rightPath: right,
			items: compareItems,
			stats,
			options,
			timestamp: Date.now(),
			duration
		};

		console.log('[CompareEngine] Comparison complete:', {
			duration: `${duration}ms`,
			total: stats.total,
			same: stats.same,
			different: stats.different,
			leftOnly: stats.leftOnly,
			rightOnly: stats.rightOnly
		});

		setCompareResult(result);
		return result;
	} catch (err) {
		console.error('[CompareEngine] Comparison failed:', err);
		setCompareError(String(err));
		return null;
	}
}

/** Cancel ongoing comparison */
export function cancelComparison(): void {
	bumpGeneration();
}

// ═══════════════════════════════════════════════════════════════════════════════
// HASH VERIFICATION (Optional - Phase 2 enhancement)
// ═══════════════════════════════════════════════════════════════════════════════

/** Compute file hash (for verifyHash option) */
export async function computeFileHash(path: string): Promise<string | null> {
	try {
		const hash = await invoke<string>('compute_file_hash', { path });
		return hash;
	} catch (err) {
		console.warn('[CompareEngine] Failed to compute hash:', path, err);
		return null;
	}
}

/** Verify content of items marked as 'same' by checking hashes */
export async function verifyContentHashes(
	items: CompareItem[],
	onProgress: (current: number, total: number) => void
): Promise<CompareItem[]> {
	const sameItems = items.filter((i) => i.status === 'same' && !i.isDir);
	const total = sameItems.length;
	let current = 0;

	for (const item of sameItems) {
		if (!item.leftPath || !item.rightPath) continue;

		const [leftHash, rightHash] = await Promise.all([
			computeFileHash(item.leftPath),
			computeFileHash(item.rightPath)
		]);

		current++;
		onProgress(current, total);

		if (leftHash && rightHash) {
			item.leftHash = leftHash;
			item.rightHash = rightHash;

			if (leftHash !== rightHash) {
				item.status = 'diff';
				item.contentDiff = true;
			}
		}
	}

	return items;
}

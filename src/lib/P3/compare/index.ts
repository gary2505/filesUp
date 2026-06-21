/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * FILE: src/lib/P3/compare/index.ts
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * PURPOSE:
 *   Central export point for P3 comparison module.
 *
 * EXPORTS:
 *   - Types: CompareOptions, CompareItem, CompareResult, CompareStats, etc.
 *   - Store: compareStore (unified store with all reactive state)
 *   - Engine: compareFolders, cancelComparison
 *   - Operations: copyToRight, copyToLeft, moveToRight, moveToLeft, syncToRight, deleteLeft, deleteRight
 *   - Components: P3Toolbar, CompareStatusBar
 *
 * ═══════════════════════════════════════════════════════════════════════════════
 */

// ═══════════════════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════════════════

export type {
	CompareStatus,
	CompareFilter,
	CompareOptions,
	CompareItem,
	CompareResult,
	CompareStats,
	ComparePhase,
	CompareProgress,
	CompareSelection,
	CompareActionType
} from './types';

export { DEFAULT_COMPARE_OPTIONS } from './types';

// ═══════════════════════════════════════════════════════════════════════════════
// STORE
// ═══════════════════════════════════════════════════════════════════════════════

export { compareStore } from './store';

// ═══════════════════════════════════════════════════════════════════════════════
// ENGINE
// ═══════════════════════════════════════════════════════════════════════════════

export { runComparison as compareFolders, cancelComparison } from './engine';

// ═══════════════════════════════════════════════════════════════════════════════
// OPERATIONS
// ═══════════════════════════════════════════════════════════════════════════════

export {
	copyToRight,
	copyToLeft,
	moveToRight,
	moveToLeft,
	syncToRight,
	deleteLeft,
	deleteRight
} from './operations';

// ═══════════════════════════════════════════════════════════════════════════════
// COMPONENTS (re-exported for convenience)
// ═══════════════════════════════════════════════════════════════════════════════

// Note: Svelte components are typically imported directly from their files
// These are listed here for documentation purposes:
//   - P3Toolbar.svelte: Main vertical toolbar container
//   - CompareButton.svelte: P2↔P3 toggle button
//   - CompareDropdown.svelte: Options dropdown panel
//   - CompareFilter.svelte: Filter select (All/Same/Diff/Left/Right)
//   - CompareActions.svelte: Action buttons (Copy/Move/Sync/Delete)
//   - CompareStatusBar.svelte: Bottom status bar with stats

/**
 * 🔥 PHASE 5: Share sortGroupStore with P2 (eliminate duplicate sorting on panel switch)
 * 
 * P3 now re-exports P2's sortGroupStore instead of maintaining its own copy.
 * This prevents re-sorting when switching between P2 ↔ P3 panels.
 * 
 * Benefits:
 * - Panel switch: instant (no re-sort, ~120ms saved)
 * - Single source of truth for sort/group settings
 * - State persists across panel switches
 * 
 * Before: P2 and P3 each had their own sortGroupStore → panel switch triggered re-sort
 * After: P2 and P3 share one sortGroupStore → panel switch reuses existing sort result
 */

// Re-export everything from P2's sortGroupStore
export type {
	SortKey,
	GroupKey,
	Direction,
	SortGroupState
} from '$lib/P2/store/sortGroup.store';

export {
	sortGroupStore,
	setSortKey,
	setGroupKey,
	setDirection,
	setMode
} from '$lib/P2/store/sortGroup.store';

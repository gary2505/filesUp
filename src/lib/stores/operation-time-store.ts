/**
====================================================================
FILE: src/lib/stores/operation-time-store.ts
LINES: 762 lines
USED BY: src/lib/features/delete/delete-router.ts (planned for shouldUseStaging), src/lib/shared/console-commands.ts (pastePerformanceStore for debugging)
PURPOSE: Tracks performance metrics for paste and delete operations (separate for permanently) to predict durations and decide whether to use staging for delete operations.
TRIGGER: Imported by delete-router.ts when routing delete operations to determine if staging should be used based on estimated time.
EVENT FLOW: Delete UI → delete-router.ts → shouldUseStaging() → staging decision based on predicted time vs thresholds.
FUNCTIONS: pastePerformanceStore, deletionPerformanceStore, shouldUseStaging, estimateDeletionDuration, estimatePasteDuration, recordMetric, getThroughput
CRITICAL: Separate thresholds (trash: 2s, permanent: 3s); localStorage persistence with keys 'paste-performance-metrics' and 'deletion-performance-metrics'; baseline metrics provide initial estimates when no real data exists; data stored in browser localStorage at C:\Users\<username>\AppData\Local\Google\Chrome\User Data\Default\Local Storage (LevelDB format)
FILE STRUCTURE: Header comments → Imports → Types/interfaces → Constants (thresholds/baselines) → Paste store implementation → Delete store implementation → Helper functions (shouldUseStaging, estimates) → Exports
====================================================================
Storage Location
C:\Users\<YOUR_USERNAME>\AppData\Local\Google\Chrome\User Data\Default\Local Storage
Storage Keys:
Paste metrics: 'paste-performance-metrics'
Delete metrics: 'deletion-performance-metrics'
How to Access the Data
In Browser Console:
// View paste metrics
localStorage.getItem('paste-performance-metrics')

// View delete metrics  
localStorage.getItem('deletion-performance-metrics')

// Clear all metrics
localStorage.removeItem('paste-performance-metrics')
localStorage.removeItem('deletion-performance-metrics')
--------------------------------------------------------------------------------
The data is stored in Chrome's LevelDB database files (not plain JSON):
leveldb/ folder contains binary database files
Use Chrome DevTools → Application → Local Storage to view/edit
Why localStorage?
Browser-native storage (persists across sessions)
Faster than file I/O
Automatic JSON serialization/deserialization
Isolated per origin (your app only sees its own data)
The metrics are saved as JSON strings in localStorage, not as separate files. Use the browser console commands above to inspect the current stored data.
----------------------------------------------------------------------------
* Unified store for tracking both copy-paste and deletion operation performance
 * store 100 most recent metrics for each operation.
 * if >100, remove oldest 50 to keep recent data.
 * PASTE METRICS:
 * file explorer
 * copy-paste D: -> W 5.65Gb  4940/1060 f/F = 135 sec.
 * Tracks paste operation performance to predict future operation times
 * Stores: folder size (bytes) -> time taken (ms)
 * Baseline estimates:
 *   50,000 files, 14 GB → 600s
 *   25,000 files, 7 GB  → 180s
 *   20,000 files, 4 GB  → 60s
 * 
 * DELETION METRICS:
 * Tracks deletion performance to decide: staging vs direct delete
 * Rules:
 *   Trash: < 2 seconds → direct delete (fast metadata move to recycle bin)
 *   Permanent: < 3 seconds → direct delete (actual file removal from disk)
 *   >= threshold → staging (allows cancellation/progress tracking)
 * Baseline estimates:
 *   7,000 files, 8 GB       → 20 sec (staging)
 *   8,200 files, 5.8 GB     → 14 sec permanently (staging)
 *   2,000 files, 3.7 GB     → 1 sec trash (direct)
 */

import { writable, get } from 'svelte/store';
import { coreModule } from '$lib/settings/registry';

// ============================================================================
// PASTE OPERATION TYPES
// ============================================================================

export interface PasteMetric {
	timestamp: number;
	sizeBytes: number;
	itemCount: number;
	durationMs: number;
	tier: 1 | 2 | 3;
	sizeMB: number;
	sizeGB: number;
	durationSec: number;
	isBaseline?: boolean;
}

export interface PasteThroughputEstimate {
	bytesPerSecond: number;
	itemsPerSecond: number;
	sampleCount: number;
	isBaseline: boolean;
}

interface PastePerformanceState {
	metrics: PasteMetric[];
	averages: {
		tier1: { avgMs: number; count: number };
		tier2: { avgMs: number; count: number };
		tier3: { avgMs: number; count: number };
	};
	throughput: PasteThroughputEstimate;
}

// ============================================================================
// DELETION OPERATION TYPES
// ============================================================================

export interface DeletionMetric {
	timestamp: number;
	sizeBytes: number;
	itemCount: number;
	durationMs: number;
	method: 'trash' | 'permanent';
	sizeMB: number;
	sizeGB: number;
	durationSec: number;
	isBaseline?: boolean;
}

export interface DeletionThroughputEstimate {
	bytesPerSecond: number;
	itemsPerSecond: number;
	sampleCount: number;
	isBaseline: boolean;
}

interface DeletionPerformanceState {
	metrics: DeletionMetric[];
	averages: {
		trash: { avgMs: number; count: number };
		permanent: { avgMs: number; count: number };
	};
	throughput: DeletionThroughputEstimate;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const MAX_METRICS = 100;
const MIN_METRICS = 50;
const PASTE_STORAGE_KEY = 'paste-performance-metrics';
const DELETION_STORAGE_KEY = 'deletion-performance-metrics';
// Trash deletion is faster (metadata move) → 2 seconds threshold
const TRASH_DIRECT_DELETE_THRESHOLD_MS = 2000; // 2 seconds
// Permanent deletion is slower (actual file removal) → 3 seconds threshold
const PERMANENT_DIRECT_DELETE_THRESHOLD_MS = 3000; // 3 seconds

// ============================================================================
// PASTE BASELINE METRICS
// ============================================================================

const PASTE_BASELINE_METRICS: PasteMetric[] = [
	{
		timestamp: 0,
		sizeBytes: 14 * 1024 * 1024 * 1024, // 14 GB
		itemCount: 50000,
		durationMs: 600_000, // 10 min
		tier: 3,
		sizeMB: 14 * 1024,
		sizeGB: 14,
		durationSec: 600,
		isBaseline: true
	},
	{
		timestamp: 0,
		sizeBytes: 7 * 1024 * 1024 * 1024, // 7 GB
		itemCount: 25000,
		durationMs: 180_000, // 3 min
		tier: 3,
		sizeMB: 7 * 1024,
		sizeGB: 7,
		durationSec: 180,
		isBaseline: true
	},
	{
		timestamp: 0,
		sizeBytes: 4 * 1024 * 1024 * 1024, // 4 GB
		itemCount: 20000,
		durationMs: 60_000, // 1 min
		tier: 2,
		sizeMB: 4 * 1024,
		sizeGB: 4,
		durationSec: 60,
		isBaseline: true
	}
];

// ============================================================================
// DELETION BASELINE METRICS
// ============================================================================

const DELETION_BASELINE_METRICS: DeletionMetric[] = [
	{
		timestamp: 0,
		sizeBytes: 8 * 1024 * 1024 * 1024, // 8 GB
		itemCount: 7000,
		durationMs: 20_000, // 20 sec
		method: 'trash',
		sizeMB: 8 * 1024,
		sizeGB: 8,
		durationSec: 20,
		isBaseline: true
	},
	{
		timestamp: 0,
		sizeBytes: 5.8 * 1024 * 1024 * 1024, // 5.8 GB
		itemCount: 8200,
		durationMs: 14_000, // 14 sec
		method: 'permanent',
		sizeMB: 5.8 * 1024,
		sizeGB: 5.8,
		durationSec: 14,
		isBaseline: true
	},
	{
		timestamp: 0,
		sizeBytes: 3.7 * 1024 * 1024 * 1024, // 3.7 GB
		itemCount: 2000,
		durationMs: 1_000, // 1 sec
		method: 'trash',
		sizeMB: 3.7 * 1024,
		sizeGB: 3.7,
		durationSec: 1,
		isBaseline: true
	},
	{
		timestamp: 0,
		sizeBytes: 3.7 * 1024 * 1024 * 1024, // 3.7 GB
		itemCount: 2000,
		durationMs: 2_000, // 2 sec
		method: 'permanent',
		sizeMB: 3.7 * 1024,
		sizeGB: 3.7,
		durationSec: 2,
		isBaseline: true
	},
	{
		timestamp: 0,
		sizeBytes: 880 * 1024 * 1024, // 880 MB
		itemCount: 4400,
		durationMs: 3_000, // 3 sec (threshold)
		method: 'permanent',
		sizeMB: 880,
		sizeGB: 0.88,
		durationSec: 3,
		isBaseline: true
	}
];

// ============================================================================
// PASTE FUNCTIONS
// ============================================================================

// Calculate throughput from metrics
function calculateThroughput(metrics: PasteMetric[]): PasteThroughputEstimate {
	if (metrics.length === 0) {
		// Use baseline as fallback
		return calculateThroughput(PASTE_BASELINE_METRICS);
	}

	// Weighted average: recent metrics have more weight
	let totalBytesPerSec = 0;
	let totalItemsPerSec = 0;
	let totalWeight = 0;

	const realMetrics = metrics.filter((m) => !m.isBaseline);
	const metricsToUse = realMetrics.length > 0 ? realMetrics : metrics;

	metricsToUse.forEach((m, idx) => {
		if (m.durationMs <= 0) return;

		const bytesPerSec = (m.sizeBytes / m.durationMs) * 1000;
		const itemsPerSec = (m.itemCount / m.durationMs) * 1000;

		// Weight: newer entries have higher weight
		const weight = idx + 1;
		totalBytesPerSec += bytesPerSec * weight;
		totalItemsPerSec += itemsPerSec * weight;
		totalWeight += weight;
	});

	if (totalWeight === 0) {
		// Fallback: ~23 MB/s, ~83 items/s
		return {
			bytesPerSecond: 23_000_000,
			itemsPerSecond: 83,
			sampleCount: 0,
			isBaseline: true
		};
	}

	return {
		bytesPerSecond: Math.round(totalBytesPerSec / totalWeight),
		itemsPerSecond: Math.round(totalItemsPerSec / totalWeight),
		sampleCount: realMetrics.length,
		isBaseline: realMetrics.length === 0
	};
}

// Initialize from coreModule session
// 🔍 SEARCH: paste metrics hydration via coreModule session
// CRITICAL for next agent: async hydration after store init; fire-and-forget saveSession on writes
function loadFromStorage(): PastePerformanceState {
	return {
		metrics: [...PASTE_BASELINE_METRICS],
		averages: {
			tier1: { avgMs: 0, count: 0 },
			tier2: { avgMs: 0, count: 0 },
			tier3: { avgMs: 0, count: 0 }
		},
		throughput: calculateThroughput(PASTE_BASELINE_METRICS)
	};
}

function saveToStorage(state: PastePerformanceState): void {
	coreModule.saveSession({ pastePerformanceMetrics: state });
}

const initialState = loadFromStorage();
const { subscribe, update } = writable<PastePerformanceState>(initialState);

// Async hydrate from coreModule session on init
void (async () => {
	try {
		const sf = await coreModule.loadSession();
		const stored = sf.pastePerformanceMetrics as any ?? null;
		if (stored?.metrics) {
			update(() => ({
				metrics: stored.metrics,
				averages: stored.averages || { tier1: { avgMs: 0, count: 0 }, tier2: { avgMs: 0, count: 0 }, tier3: { avgMs: 0, count: 0 } },
				throughput: calculateThroughput(stored.metrics)
			}));
		}
	} catch { /* keep defaults */ }
})();

/**
 * Record a paste operation's performance
 */
export function recordPasteMetric(
	metric: Omit<PasteMetric, 'timestamp' | 'sizeMB' | 'sizeGB' | 'durationSec' | 'isBaseline'>
): void {
	const fullMetric: PasteMetric = {
		...metric,
		timestamp: Date.now(),
		sizeMB: metric.sizeBytes / (1024 * 1024),
		sizeGB: metric.sizeBytes / (1024 * 1024 * 1024),
		durationSec: Math.round(metric.durationMs / 1000),
		isBaseline: false
	};

	update((state) => {
		// Add new metric, filter out baseline entries once we have real data
		const realMetrics = state.metrics.filter((m) => !m.isBaseline);
		let metrics = [...realMetrics, fullMetric];

		// Keep min 50 entries: when reaching >= 100, remove oldest 50
		if (metrics.length >= MAX_METRICS) {
			metrics = metrics.slice(-MIN_METRICS);
		}

		// Recalculate averages
		const tier1Metrics = metrics.filter((m) => m.tier === 1);
		const tier2Metrics = metrics.filter((m) => m.tier === 2);
		const tier3Metrics = metrics.filter((m) => m.tier === 3);

		const averages = {
			tier1: {
				avgMs:
					tier1Metrics.length > 0
						? Math.round(
								tier1Metrics.reduce((sum, m) => sum + m.durationMs, 0) / tier1Metrics.length
							)
						: 0,
				count: tier1Metrics.length
			},
			tier2: {
				avgMs:
					tier2Metrics.length > 0
						? Math.round(
								tier2Metrics.reduce((sum, m) => sum + m.durationMs, 0) / tier2Metrics.length
							)
						: 0,
				count: tier2Metrics.length
			},
			tier3: {
				avgMs:
					tier3Metrics.length > 0
						? Math.round(
								tier3Metrics.reduce((sum, m) => sum + m.durationMs, 0) / tier3Metrics.length
							)
						: 0,
				count: tier3Metrics.length
			}
		};

		// Calculate throughput
		const throughput = calculateThroughput(metrics);

		const newState = { metrics, averages, throughput };

		// Persist to localStorage
		saveToStorage(newState);

		// Log performance stats
		console.log('[PastePerformance] 📊 Metric recorded:', {
			sizeGB: fullMetric.sizeGB.toFixed(2),
			items: fullMetric.itemCount,
			durationSec: fullMetric.durationSec,
			tier: fullMetric.tier
		});

		console.log('[PastePerformance] 📈 Throughput:', {
			mbPerSec: Math.round(throughput.bytesPerSecond / (1024 * 1024)),
			itemsPerSec: throughput.itemsPerSecond,
			samples: throughput.sampleCount,
			isBaseline: throughput.isBaseline
		});

		return newState;
	});
}

/**
 * Estimate paste duration based on historical data (throughput-based)
 * Returns estimated duration in milliseconds
 */
export function estimatePasteDuration(
	sizeBytes: number,
	itemCount: number,
	tier: 1 | 2 | 3
): number {
	const state = loadFromStorage();
	const { throughput } = state;

	// Use both bytes and items to estimate, take the larger (more conservative)
	const estimateByBytes =
		throughput.bytesPerSecond > 0 ? (sizeBytes / throughput.bytesPerSecond) * 1000 : 0;
	const estimateByItems =
		throughput.itemsPerSecond > 0 ? (itemCount / throughput.itemsPerSecond) * 1000 : 0;

	// Use the larger estimate (more conservative)
	let estimatedMs = Math.max(estimateByBytes, estimateByItems);

	// If both are 0 (shouldn't happen with baseline), use size-based fallback
	if (estimatedMs <= 0) {
		// Rough estimate: 1GB = ~60 seconds
		estimatedMs = (sizeBytes / (1024 * 1024 * 1024)) * 60000;
	}

	// Add 10% buffer for variability (reduced from 20% for better accuracy)
	estimatedMs = Math.round(estimatedMs * 1.1);

	console.log('[PastePerformance] 🎯 Estimated duration:', {
		sizeGB: (sizeBytes / (1024 * 1024 * 1024)).toFixed(2),
		items: itemCount,
		estimatedSec: Math.round(estimatedMs / 1000),
		estimatedMin: (estimatedMs / 60000).toFixed(1),
		throughputMBps: Math.round(throughput.bytesPerSecond / (1024 * 1024)),
		throughputItemsPs: throughput.itemsPerSecond,
		isBaseline: throughput.isBaseline
	});

	return estimatedMs;
}

/**
 * Get current throughput estimate (for UI display)
 */
export function getThroughput(): PasteThroughputEstimate {
	const state = loadFromStorage();
	return state.throughput;
}

/**
 * Check if we have real (non-baseline) samples
 */
export function hasRealSamples(): boolean {
	const state = loadFromStorage();
	return state.metrics.some((m) => !m.isBaseline);
}

/**
 * Format duration as human-readable string
 */
export function formatEstimatedTime(durationMs: number): string {
	const seconds = Math.round(durationMs / 1000);

	if (seconds < 60) {
		return `${seconds}s`;
	}

	const minutes = Math.floor(seconds / 60);
	const remainingSeconds = seconds % 60;

	if (minutes < 10) {
		return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
	}

	// For longer durations, use approximate format
	return `~${minutes} min`;
}

/**
 * Get all metrics for debugging
 */
export function getMetrics(): PasteMetric[] {
	return loadFromStorage().metrics;
}

/**
 * Clear all metrics
 */
export function clearMetrics(): void {
	update(() => {
		const newState = {
			metrics: [],
			averages: {
				tier1: { avgMs: 0, count: 0 },
				tier2: { avgMs: 0, count: 0 },
				tier3: { avgMs: 0, count: 0 }
			},
			throughput: calculateThroughput([])
		};
		saveToStorage(newState);
		console.log('[PastePerformance] 🗑️ All metrics cleared');
		return newState;
	});
}

/**
 * Export store for reactive components
 */
export const pastePerformanceStore = {
	subscribe,
	recordMetric: recordPasteMetric,
	estimateDuration: estimatePasteDuration,
	formatTime: formatEstimatedTime,
	getThroughput,
	hasRealSamples,
	getMetrics,
	clearMetrics
};

// ============================================================================
// DELETION FUNCTIONS
// ============================================================================

function calculateDeletionThroughput(metrics: DeletionMetric[]): DeletionThroughputEstimate {
	if (metrics.length === 0) {
		return calculateDeletionThroughput(DELETION_BASELINE_METRICS);
	}

	let totalBytesPerSec = 0;
	let totalItemsPerSec = 0;
	let totalWeight = 0;

	const realMetrics = metrics.filter((m) => !m.isBaseline);
	const metricsToUse = realMetrics.length > 0 ? realMetrics : metrics;

	metricsToUse.forEach((m, idx) => {
		if (m.durationMs <= 0) return;

		const bytesPerSec = (m.sizeBytes / m.durationMs) * 1000;
		const itemsPerSec = (m.itemCount / m.durationMs) * 1000;
		const weight = idx + 1;

		totalBytesPerSec += bytesPerSec * weight;
		totalItemsPerSec += itemsPerSec * weight;
		totalWeight += weight;
	});

	if (totalWeight === 0) {
		// Fallback: ~2.6 MB/s, ~500 items/s (deletion is faster than copy)
		return {
			bytesPerSecond: 2_600_000,
			itemsPerSecond: 500,
			sampleCount: 0,
			isBaseline: true
		};
	}

	return {
		bytesPerSecond: Math.round(totalBytesPerSec / totalWeight),
		itemsPerSecond: Math.round(totalItemsPerSec / totalWeight),
		sampleCount: realMetrics.length,
		isBaseline: realMetrics.length === 0
	};
}

function loadDeletionFromStorage(): DeletionPerformanceState {
	return {
		metrics: [...DELETION_BASELINE_METRICS],
		averages: {
			trash: { avgMs: 0, count: 0 },
			permanent: { avgMs: 0, count: 0 }
		},
		throughput: calculateDeletionThroughput(DELETION_BASELINE_METRICS)
	};
}

function saveDeletionToStorage(state: DeletionPerformanceState): void {
	coreModule.saveSession({ deletionPerformanceMetrics: state });
}

const initialDeletionState = loadDeletionFromStorage();
const { subscribe: deletionSubscribe, update: deletionUpdate } =
	writable<DeletionPerformanceState>(initialDeletionState);

// Async hydrate deletion metrics from coreModule session on init
void (async () => {
	try {
		const sf = await coreModule.loadSession();
		const stored = sf.deletionPerformanceMetrics as any ?? null;
		if (stored?.metrics) {
			deletionUpdate(() => ({
				metrics: stored.metrics,
				averages: stored.averages || { trash: { avgMs: 0, count: 0 }, permanent: { avgMs: 0, count: 0 } },
				throughput: calculateDeletionThroughput(stored.metrics)
			}));
		}
	} catch { /* keep defaults */ }
})();

/**
 * Record a deletion operation's performance
 */
export function recordDeletionMetric(
	metric: Omit<DeletionMetric, 'timestamp' | 'sizeMB' | 'sizeGB' | 'durationSec' | 'isBaseline'>
): void {
	const fullMetric: DeletionMetric = {
		...metric,
		timestamp: Date.now(),
		sizeMB: metric.sizeBytes / (1024 * 1024),
		sizeGB: metric.sizeBytes / (1024 * 1024 * 1024),
		durationSec: Math.round(metric.durationMs / 1000),
		isBaseline: false
	};

	deletionUpdate((state) => {
		const realMetrics = state.metrics.filter((m) => !m.isBaseline);
		let metrics = [...realMetrics, fullMetric];

		if (metrics.length >= MAX_METRICS) {
			metrics = metrics.slice(-MIN_METRICS);
		}

		const trashMetrics = metrics.filter((m) => m.method === 'trash');
		const permanentMetrics = metrics.filter((m) => m.method === 'permanent');

		const averages = {
			trash: {
				avgMs:
					trashMetrics.length > 0
						? Math.round(
								trashMetrics.reduce((sum, m) => sum + m.durationMs, 0) / trashMetrics.length
							)
						: 0,
				count: trashMetrics.length
			},
			permanent: {
				avgMs:
					permanentMetrics.length > 0
						? Math.round(
								permanentMetrics.reduce((sum, m) => sum + m.durationMs, 0) / permanentMetrics.length
							)
						: 0,
				count: permanentMetrics.length
			}
		};

		const throughput = calculateDeletionThroughput(metrics);
		const newState = { metrics, averages, throughput };

		saveDeletionToStorage(newState);

		console.log('[OperationTime] 📊 Deletion metric recorded:', {
			sizeGB: fullMetric.sizeGB.toFixed(2),
			items: fullMetric.itemCount,
			durationSec: fullMetric.durationSec,
			method: fullMetric.method
		});

		return newState;
	});
}

/**
 * Estimate deletion duration based on historical data
 * Returns estimated duration in milliseconds
 */
export function estimateDeletionDuration(
	sizeBytes: number,
	itemCount: number,
	method: 'trash' | 'permanent'
): number {
	const state = get({ subscribe: deletionSubscribe });
	const { throughput } = state;

	const estimateByBytes =
		throughput.bytesPerSecond > 0 ? (sizeBytes / throughput.bytesPerSecond) * 1000 : 0;
	const estimateByItems =
		throughput.itemsPerSecond > 0 ? (itemCount / throughput.itemsPerSecond) * 1000 : 0;

	let estimatedMs = Math.max(estimateByBytes, estimateByItems);

	if (estimatedMs <= 0) {
		// Fallback: 1GB = ~2 seconds (deletion faster than copy)
		estimatedMs = (sizeBytes / (1024 * 1024 * 1024)) * 2000;
	}

	// Add 30% buffer for variability
	estimatedMs = Math.round(estimatedMs * 1.3);

	return estimatedMs;
}

/**
 * Decide: use staging or direct delete based on estimated time
 * Rules:
 *   Trash: < 2 seconds → direct delete (fast metadata move)
 *   Permanent: < 3 seconds → direct delete (actual file removal)
 *   >= threshold → staging (allows cancellation/progress)
 */
export function shouldUseStaging(
	sizeBytes: number,
	itemCount: number,
	method: 'trash' | 'permanent'
): boolean {
	const estimatedMs = estimateDeletionDuration(sizeBytes, itemCount, method);
	const threshold =
		method === 'trash' ? TRASH_DIRECT_DELETE_THRESHOLD_MS : PERMANENT_DIRECT_DELETE_THRESHOLD_MS;
	const useStaging = estimatedMs >= threshold;

	console.log('[OperationTime] 🚀 Deletion strategy:', {
		strategy: useStaging ? 'STAGING' : 'DIRECT',
		method,
		estimatedSec: Math.round(estimatedMs / 1000),
		thresholdSec: threshold / 1000,
		sizeGB: (sizeBytes / (1024 * 1024 * 1024)).toFixed(2),
		items: itemCount
	});

	return useStaging;
}

export function getDeletionThroughput(): DeletionThroughputEstimate {
	return loadDeletionFromStorage().throughput;
}

export function hasDeletionRealSamples(): boolean {
	return loadDeletionFromStorage().metrics.some((m) => !m.isBaseline);
}

export function getDeletionMetrics(): DeletionMetric[] {
	return loadDeletionFromStorage().metrics;
}

export function clearDeletionMetrics(): void {
	deletionUpdate(() => {
		const newState = {
			metrics: [],
			averages: {
				trash: { avgMs: 0, count: 0 },
				permanent: { avgMs: 0, count: 0 }
			},
			throughput: calculateDeletionThroughput([])
		};
		saveDeletionToStorage(newState);
		console.log('[OperationTime] 🗑️ Deletion metrics cleared');
		return newState;
	});
}

/**
 * Export deletion store
 */
export const deletionPerformanceStore = {
	subscribe: deletionSubscribe,
	recordMetric: recordDeletionMetric,
	estimateDuration: estimateDeletionDuration,
	shouldUseStaging,
	formatTime: formatEstimatedTime,
	getThroughput: getDeletionThroughput,
	hasRealSamples: hasDeletionRealSamples,
	getMetrics: getDeletionMetrics,
	clearMetrics: clearDeletionMetrics
};

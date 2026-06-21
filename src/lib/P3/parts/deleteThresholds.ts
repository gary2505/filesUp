/**
 * ╔════════════════════════════════════════════════════════════════════════════════╗
 * ║ deleteThresholds.ts - Adaptive Threshold System for Delete Scans              ║
 * ╚════════════════════════════════════════════════════════════════════════════════╝
 *
 * Used by: deleteSizeEstimator.ts
 *
 * Purpose:
 *   Machine learning-lite system that adapts scan timeout thresholds based on actual
 *   system performance. Learns from last 5 scans to optimize wait time before showing
 *   progress UI. Fast systems get lower thresholds (less waiting), slow systems get
 *   higher thresholds (avoid janky animations).
 *
 * Trigger:
 *   - getAdaptiveThreshold() called by deleteSizeEstimator before each scan
 *   - recordScanDuration() called after each scan completes
 *
 * Event Flow:
 *   1. deleteSizeEstimator calls getAdaptiveThreshold() to get current timeout
 *   2. Scan runs with that threshold
 *   3. deleteSizeEstimator calls recordScanDuration() with actual duration
 *   4. Module updates rolling window (last 5 scans)
 *   5. Next call to getAdaptiveThreshold() uses updated average
 *
 * Key Features:
 *   - Rolling window: Keeps last 5 scan durations
 *   - Adaptive tiers: 300ms (fast), 400ms (normal), 600ms (slow)
 *   - Bootstrapping: Uses default 400ms until 3 samples collected
 *   - Console logging: Shows current/average/threshold after each scan
 *
 * Threshold Logic:
 *   - avg < 200ms → 300ms threshold (fast system, show progress less often)
 *   - avg 200-600ms → 400ms threshold (normal system, balanced)
 *   - avg > 600ms → 600ms threshold (slow system, avoid janky UI)
 *
 * Functions:
 *   - getAdaptiveThreshold(): Returns current threshold (300/400/600ms)
 *   - recordScanDuration(durationMs): Records scan result, updates window
 *   - resetThresholds(): Clears history (for testing)
 *   - getThresholdStats(): Returns current stats (threshold, samples, average, history)
 *
 * State:
 *   - SCAN_THRESHOLD_MS: Default threshold (400ms)
 *   - lastScanDurations: Rolling window of last 5 scan durations
 */

let SCAN_THRESHOLD_MS = 400; // Default: 400ms
let lastScanDurations: number[] = []; // Rolling window of last 5 scans

/**
 * Get adaptive threshold based on recent scan performance
 *
 * Logic:
 * - Fast system (avg < 200ms) → lower threshold (300ms) - show progress less often
 * - Normal system (200-600ms) → default (400ms) - balanced
 * - Slow system (avg > 600ms) → higher threshold (600ms) - avoid janky animations
 */
export function getAdaptiveThreshold(): number {
	if (lastScanDurations.length < 3) {
		return SCAN_THRESHOLD_MS; // Use default until we have enough data
	}

	// Calculate average of last 5 scans
	const sum = lastScanDurations.reduce((a, b) => a + b, 0);
	const avg = sum / lastScanDurations.length;

	// Adjust threshold based on average
	if (avg < 200) return 300; // Fast system
	if (avg > 600) return 600; // Slow system
	return 400; // Normal system
}

/**
 * Record scan duration for future threshold adjustments
 */
export function recordScanDuration(durationMs: number): void {
	lastScanDurations.push(durationMs);

	// Keep only last 5 scans
	if (lastScanDurations.length > 5) {
		lastScanDurations.shift();
	}

	const avg = lastScanDurations.reduce((a, b) => a + b, 0) / lastScanDurations.length;
	const threshold = getAdaptiveThreshold();

	// console.log('[DeleteThresholds] 📊 Scan duration recorded:', {
	//   current: `${durationMs.toFixed(0)}ms`,
	//   average: `${avg.toFixed(0)}ms`,
	//   adaptiveThreshold: `${threshold}ms`,
	//   samples: lastScanDurations.length,
	// });
}

/**
 * Reset threshold history (for testing or after major system changes)
 */
export function resetThresholds(): void {
	lastScanDurations = [];
	console.log('[DeleteThresholds] 🔄 Threshold history reset');
}

/**
 * Get current statistics
 */
export function getThresholdStats(): {
	currentThreshold: number;
	samples: number;
	average: number | null;
	history: number[];
} {
	const avg =
		lastScanDurations.length > 0
			? lastScanDurations.reduce((a, b) => a + b, 0) / lastScanDurations.length
			: null;

	return {
		currentThreshold: getAdaptiveThreshold(),
		samples: lastScanDurations.length,
		average: avg,
		history: [...lastScanDurations]
	};
}

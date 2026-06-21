// =============================================
// Cut-Paste Performance Monitor
// Tracks timing, cache hits, and operation metrics
// =============================================

export interface CutPasteMetrics {
	operationId: string;
	mode: 'same_volume' | 'cross_volume';
	startTime: number;
	endTime?: number;
	durationMs?: number;

	// Source data
	sourcePaths: string[];
	sourceVolume: string | null;
	targetVolume: string | null;

	// Size/count metrics
	totalItems?: number;
	totalFiles?: number;
	totalFolders?: number;
	totalSizeBytes?: number;

	// Performance metrics
	itemsPerSecond?: number;
	bytesPerSecond?: number;

	// Cache metrics
	cacheHits?: number;
	cacheMisses?: number;
	cacheHitRate?: number;

	// Result
	success: boolean;
	completedItems?: number;
	failedItems?: number;
	errorMessage?: string;
}

class CutPastePerformanceMonitor {
	private activeOperations = new Map<string, CutPasteMetrics>();
	private completedOperations: CutPasteMetrics[] = [];
	private maxHistorySize = 50;

	/**
	 * Start monitoring a cut-paste operation
	 */
	startOperation(
		operationId: string,
		mode: 'same_volume' | 'cross_volume',
		sourcePaths: string[],
		sourceVolume: string | null,
		targetVolume: string | null
	): void {
		const metrics: CutPasteMetrics = {
			operationId,
			mode,
			startTime: performance.now(),
			sourcePaths,
			sourceVolume,
			targetVolume,
			success: false
		};

		this.activeOperations.set(operationId, metrics);

		console.log(`📊 [CutPaste Monitor] Started ${operationId}`, {
			mode,
			itemCount: sourcePaths.length,
			sourceVolume,
			targetVolume
		});
	}

	/**
	 * Update size/count metrics (from scan phase)
	 */
	updateSizeMetrics(
		operationId: string,
		totalItems: number,
		totalFiles: number,
		totalFolders: number,
		totalSizeBytes: number
	): void {
		const metrics = this.activeOperations.get(operationId);
		if (!metrics) return;

		metrics.totalItems = totalItems;
		metrics.totalFiles = totalFiles;
		metrics.totalFolders = totalFolders;
		metrics.totalSizeBytes = totalSizeBytes;

		console.log(`📊 [CutPaste Monitor] Size metrics for ${operationId}`, {
			totalItems,
			totalFiles,
			totalFolders,
			sizeGB: (totalSizeBytes / 1024 / 1024 / 1024).toFixed(2)
		});
	}

	/**
	 * Update cache metrics
	 */
	updateCacheMetrics(operationId: string, cacheHits: number, cacheMisses: number): void {
		const metrics = this.activeOperations.get(operationId);
		if (!metrics) return;

		metrics.cacheHits = cacheHits;
		metrics.cacheMisses = cacheMisses;
		metrics.cacheHitRate = cacheHits / (cacheHits + cacheMisses);

		console.log(`📊 [CutPaste Monitor] Cache metrics for ${operationId}`, {
			cacheHits,
			cacheMisses,
			hitRate: `${(metrics.cacheHitRate * 100).toFixed(1)}%`
		});
	}

	/**
	 * Complete operation monitoring
	 */
	completeOperation(
		operationId: string,
		success: boolean,
		completedItems?: number,
		failedItems?: number,
		errorMessage?: string
	): void {
		const metrics = this.activeOperations.get(operationId);
		if (!metrics) return;

		const endTime = performance.now();
		const durationMs = endTime - metrics.startTime;

		metrics.endTime = endTime;
		metrics.durationMs = durationMs;
		metrics.success = success;
		metrics.completedItems = completedItems;
		metrics.failedItems = failedItems;
		metrics.errorMessage = errorMessage;

		// Calculate throughput
		if (metrics.totalItems && durationMs > 0) {
			metrics.itemsPerSecond = (metrics.totalItems / durationMs) * 1000;
		}
		if (metrics.totalSizeBytes && durationMs > 0) {
			metrics.bytesPerSecond = (metrics.totalSizeBytes / durationMs) * 1000;
		}

		// Log summary
		this.logOperationSummary(metrics);

		// Move to completed history
		this.activeOperations.delete(operationId);
		this.completedOperations.unshift(metrics);

		// Trim history
		if (this.completedOperations.length > this.maxHistorySize) {
			this.completedOperations.length = this.maxHistorySize;
		}
	}

	/**
	 * Log detailed operation summary
	 */
	private logOperationSummary(metrics: CutPasteMetrics): void {
		const durationSec = (metrics.durationMs || 0) / 1000;
		const sizeGB = (metrics.totalSizeBytes || 0) / 1024 / 1024 / 1024;
		const mbPerSec = metrics.bytesPerSecond
			? (metrics.bytesPerSecond / 1024 / 1024).toFixed(2)
			: 'N/A';

		console.log(`📊 [CutPaste Monitor] ✅ Completed ${metrics.operationId}`, {
			mode: metrics.mode,
			success: metrics.success,
			duration: `${durationSec.toFixed(2)}s`,
			items: `${metrics.completedItems || 0}/${metrics.totalItems || 0}`,
			files: metrics.totalFiles,
			folders: metrics.totalFolders,
			size: `${sizeGB.toFixed(2)} GB`,
			throughput: `${mbPerSec} MB/s`,
			itemsPerSec: metrics.itemsPerSecond?.toFixed(0) || 'N/A',
			cacheHitRate: metrics.cacheHitRate ? `${(metrics.cacheHitRate * 100).toFixed(1)}%` : 'N/A',
			error: metrics.errorMessage
		});

		// Special logging for same-volume (should be instant)
		if (metrics.mode === 'same_volume' && durationSec > 1) {
			console.warn(
				`⚠️ [CutPaste Monitor] Same-volume move took ${durationSec.toFixed(2)}s (expected <1s)`
			);
		}

		// Special logging for cross-volume performance
		if (metrics.mode === 'cross_volume' && metrics.bytesPerSecond) {
			const mbps = metrics.bytesPerSecond / 1024 / 1024;
			if (mbps < 10) {
				console.warn(`⚠️ [CutPaste Monitor] Slow transfer speed: ${mbps.toFixed(2)} MB/s`);
			}
		}
	}

	/**
	 * Get current operation metrics
	 */
	getActiveOperation(operationId: string): CutPasteMetrics | undefined {
		return this.activeOperations.get(operationId);
	}

	/**
	 * Get operation history
	 */
	getHistory(limit = 10): CutPasteMetrics[] {
		return this.completedOperations.slice(0, limit);
	}

	/**
	 * Get aggregate statistics
	 */
	getStatistics(): {
		totalOperations: number;
		successfulOperations: number;
		failedOperations: number;
		totalItemsMoved: number;
		totalBytesMoved: number;
		averageDurationMs: number;
		averageThroughputMBps: number;
		sameVolumeCount: number;
		crossVolumeCount: number;
	} {
		const successful = this.completedOperations.filter((m) => m.success);
		const failed = this.completedOperations.filter((m) => !m.success);

		const totalItems = this.completedOperations.reduce(
			(sum, m) => sum + (m.completedItems || 0),
			0
		);

		const totalBytes = this.completedOperations.reduce(
			(sum, m) => sum + (m.totalSizeBytes || 0),
			0
		);

		const avgDuration =
			this.completedOperations.reduce((sum, m) => sum + (m.durationMs || 0), 0) /
			(this.completedOperations.length || 1);

		const avgThroughput =
			this.completedOperations.reduce((sum, m) => sum + (m.bytesPerSecond || 0), 0) /
			(this.completedOperations.length || 1);

		const sameVolume = this.completedOperations.filter((m) => m.mode === 'same_volume').length;
		const crossVolume = this.completedOperations.filter((m) => m.mode === 'cross_volume').length;

		return {
			totalOperations: this.completedOperations.length,
			successfulOperations: successful.length,
			failedOperations: failed.length,
			totalItemsMoved: totalItems,
			totalBytesMoved: totalBytes,
			averageDurationMs: avgDuration,
			averageThroughputMBps: avgThroughput / 1024 / 1024,
			sameVolumeCount: sameVolume,
			crossVolumeCount: crossVolume
		};
	}

	/**
	 * Clear history
	 */
	clearHistory(): void {
		this.completedOperations = [];
		console.log('📊 [CutPaste Monitor] History cleared');
	}
}

// Singleton instance
export const cutPasteMonitor = new CutPastePerformanceMonitor();

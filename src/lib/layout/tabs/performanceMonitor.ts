/**
 * Used by: Tab1Layout.svelte (auto-import in dev mode)
 * Purpose: Tracks JavaScript heap memory usage and detects long-running tasks that block the UI thread
 * Trigger: Auto-starts in development mode on app initialization
 * Event Flow: Import → auto-start monitors → 5s memory polling + longtask observer → console warnings for high usage (>80%) or blocking tasks (>100ms)
 * Functions: startMemoryMonitor(intervalMs), stopMemoryMonitor(), startLongTaskObserver(minMs), stopLongTaskObserver()
 */

// src/lib/dev/performanceMonitor.ts
let memoryMonitorActive = false;
let longTaskObserverActive = false;

export function startMemoryMonitor(intervalMs = 5000): void {
	if (memoryMonitorActive) {
		console.warn('[performanceMonitor] Memory monitor already active');
		return;
	}

	if (!import.meta.env.DEV) {
		console.warn('[performanceMonitor] Memory monitor only available in development');
		return;
	}

	if (!(performance as any).memory) {
		console.warn('[performanceMonitor] Memory API not available');
		return;
	}

	memoryMonitorActive = true;

	const monitor = () => {
		if (!memoryMonitorActive) return;

		const memory = (performance as any).memory;
		const used = Math.round(memory.usedJSHeapSize / 1e6);
		const total = Math.round(memory.totalJSHeapSize / 1e6);
		const limit = Math.round(memory.jsHeapSizeLimit / 1e6);

		console.debug(`[mem] used=${used}MB, total=${total}MB, limit=${limit}MB`);

		// Warn if memory usage is high
		const usagePercent = (memory.usedJSHeapSize / memory.jsHeapSizeLimit) * 100;
		if (usagePercent > 80) {
			console.warn(`[mem] High memory usage: ${Math.round(usagePercent)}%`);
		}

		setTimeout(monitor, intervalMs);
	};

	// Silent - memory monitor started (startup noise)
	setTimeout(monitor, intervalMs);
}

export function stopMemoryMonitor(): void {
	memoryMonitorActive = false;
	// Silent - memory monitor stopped
}

export function startLongTaskObserver(minMs = 50): void {
	if (longTaskObserverActive) {
		console.warn('[performanceMonitor] Long task observer already active');
		return;
	}

	if (!('PerformanceObserver' in window)) {
		console.warn('[performanceMonitor] PerformanceObserver not available');
		return;
	}

	try {
		const observer = new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) {
				const duration = (entry as any).duration;
				if (duration >= minMs) {
					// Only warn for significant tasks (100ms+) to reduce noise
					if (duration >= 100) {
						console.warn(`[longtask] ${Math.round(duration)}ms task detected`, entry);
					}

					// Mark in performance timeline
					if (typeof performance.mark === 'function') {
						performance.mark(`longtask-${Math.round(duration)}ms`);
					}
				}
			}
		});

		observer.observe({ entryTypes: ['longtask'] as any });
		longTaskObserverActive = true;
		// Silent - long task observer started (startup noise)
	} catch (error) {
		console.warn('[performanceMonitor] Failed to start long task observer:', error);
	}
}

export function stopLongTaskObserver(): void {
	longTaskObserverActive = false;
	console.info('[performanceMonitor] Long task observer stopped');
}

// Auto-start monitors in development
if (import.meta.env.DEV) {
	startMemoryMonitor();
	startLongTaskObserver();
}

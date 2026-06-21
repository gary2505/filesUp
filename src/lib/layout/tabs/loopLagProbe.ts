/**
 * ====================================================================
 * src/lib/dev/loopLagProbe.ts - JavaScript Event Loop Lag Detector
 * ====================================================================
 * USED BY: src/lib/layout/tabs/Tab1Layout.svelte (import triggers auto-start in dev)
 * PURPOSE: Detects UI thread blocking by measuring event loop scheduling delays; warns when lag exceeds threshold, helping identify performance bottlenecks.
 * TRIGGER: Auto-starts in dev mode on import; polls every 200ms to detect >500ms lags.
 * EVENT FLOW: 1. Timer scheduled → 2. Check actual vs expected delay → 3. Log warning if lag detected → 4. Repeat until stopped
 * FUNCTIONS: startLoopLagProbe(thresholdMs?), stopLoopLagProbe()
 * ====================================================================
 */

// src/lib/dev/loopLagProbe.ts
let probeActive = false;

export function startLoopLagProbe(thresholdMs = 500): void {
	// Increased from 120ms to 500ms
	if (probeActive) {
		console.warn('[loopLagProbe] Already active');
		return;
	}

	probeActive = true;
	let last = performance.now();

	const probe = () => {
		const now = performance.now();
		const lag = now - last - 200; // Expected interval is 200ms (reduced frequency)

		if (lag > thresholdMs) {
			console.warn(`[loopLag] ${Math.round(lag)}ms lag detected`);
			if (typeof performance.mark === 'function') {
				performance.mark('loopLag');
			}
		}

		last = now;

		if (probeActive) {
			setTimeout(probe, 200); // Reduced from 100ms to 200ms
		}
	};

	// Silent - loop lag probe started (startup noise)
	setTimeout(probe, 200);
}

export function stopLoopLagProbe(): void {
	probeActive = false;
	console.info('[loopLagProbe] Stopped');
}

// Auto-start in development
if (import.meta.env.DEV) {
	startLoopLagProbe();
}

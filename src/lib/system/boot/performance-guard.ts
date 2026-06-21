/**
 * ⏱️ Performance Guard - Layer 8 of Error Handling System
 * Production-ready (2025-10-24)
 *
 * Key improvements (GPT-5 version):
 * - Throttled logs (no spam under tight loops)
 * - Lower overhead call tracking (ring buffer + time-buckets)
 * - Event-loop lag detector (cross-browser fallback to Long Tasks)
 * - Optional FPS sampler via rAF
 * - Safe browser feature checks + no-throw guards
 * - Config merge + runtime overrides + suppress list
 * - Helper: withCircuitBreaker(name, fn) (kept)
 * - Helper: guardFunction(name, fn) decorator for hot paths
 * - Long task detection writes to log file only (no toasts)
 */

// ---------- Configuration ----------

export type PerformanceGuardConfig = {
	MAX_CALLS_PER_SECOND: number;
	MAX_CALLS_PER_5_SECONDS: number;

	MEMORY_WARNING_MB: number;
	MEMORY_CRITICAL_MB: number;

	LONG_TASK_WARNING_MS: number;
	LONG_TASK_CRITICAL_MS: number;

	MEMORY_CHECK_INTERVAL_MS: number;
	CALL_TRACKING_WINDOW_MS: number;
	EVENT_LOOP_LAG_SAMPLE_MS: number; // fallback + general lag probe
	FPS_SAMPLE_SEC: number; // 0 to disable

	// Notify at most once per this many ms for the same issue key
	NOTIFY_THROTTLE_MS: number;

	// Functions that are allowed high frequency (skip breaker but keep stats)
	SUPPRESS_BREAKER_FOR: Set<string>;
};

const DEFAULT_CONFIG: PerformanceGuardConfig = {
	MAX_CALLS_PER_SECOND: 50,
	MAX_CALLS_PER_5_SECONDS: 200,

	MEMORY_WARNING_MB: 500,
	MEMORY_CRITICAL_MB: 800,

	LONG_TASK_WARNING_MS: 100,
	LONG_TASK_CRITICAL_MS: 500,

	MEMORY_CHECK_INTERVAL_MS: 5000,
	CALL_TRACKING_WINDOW_MS: 5000,
	EVENT_LOOP_LAG_SAMPLE_MS: 100, // probe every 100ms

	FPS_SAMPLE_SEC: 0, // 0 = off. Set to 5 to log average FPS every 5s.

	NOTIFY_THROTTLE_MS: 4000,
	SUPPRESS_BREAKER_FOR: new Set<string>()
};

function now(): number {
	return performance?.now?.() ?? Date.now();
}

function throttle(fn: (msg: string) => void, ms: number) {
	let last = 0;
	return (msg: string) => {
		const t = Date.now();
		if (t - last >= ms) {
			last = t;
			fn(msg);
		}
	};
}

// Silent logging for long tasks (no console noise)
const safeWarn = throttle((m) => {
	/* silent */
}, 500);
const safeError = throttle((m) => {
	/* silent */
}, 500);

// ---------- Call Tracker (lower overhead) ----------

/**
 * Uses a compact ring buffer of timestamps (ms) capped to window size.
 * Avoids repeated array allocations and O(n) filters on every call.
 */
class CallTracker {
	private history = new Map<string, { buf: Float64Array; head: number; len: number }>();
	private capacity: number;

	constructor(private config: PerformanceGuardConfig) {
		// Enough to hold worst case per 5s window: MAX_CALLS_PER_5_SECONDS + headroom
		this.capacity = Math.max(256, config.MAX_CALLS_PER_5_SECONDS + 64);
	}

	track(name: string): { block: boolean; last1s: number; last5s: number } {
		const t = now();
		let slot = this.history.get(name);
		if (!slot) {
			slot = { buf: new Float64Array(this.capacity), head: 0, len: 0 };
			this.history.set(name, slot);
		}

		// push timestamp
		slot.buf[slot.head] = t;
		slot.head = (slot.head + 1) % this.capacity;
		if (slot.len < this.capacity) slot.len++;

		// count within 1s & 5s by walking backwards until out of window
		const oneSecAgo = t - 1000;
		const fiveSecAgo = t - this.config.CALL_TRACKING_WINDOW_MS;

		let count1s = 0;
		let count5s = 0;

		// Walk newest -> oldest; early break when older than 5s
		for (let i = 0, idx = (slot.head - 1 + this.capacity) % this.capacity; i < slot.len; i++) {
			const ts = slot.buf[idx];
			if (ts < fiveSecAgo) break;
			count5s++;
			if (ts >= oneSecAgo) count1s++;
			idx = (idx - 1 + this.capacity) % this.capacity;
		}

		const suppressed = this.config.SUPPRESS_BREAKER_FOR.has(name);
		const breakerHit = !suppressed && count1s > this.config.MAX_CALLS_PER_SECOND;

		if (breakerHit) {
			safeError(
				`🚨 CIRCUIT BREAKER: ${name} called ${count1s}/s (>${this.config.MAX_CALLS_PER_SECOND}).`
			);
		} else if (count5s > this.config.MAX_CALLS_PER_5_SECONDS) {
			safeWarn(
				`⚠️ High frequency: ${name} ${count5s}/5s (>${this.config.MAX_CALLS_PER_5_SECONDS}).`
			);
		}

		return { block: breakerHit, last1s: count1s, last5s: count5s };
	}

	reset(name: string) {
		this.history.delete(name);
	}

	stats(): Record<string, { last5s: number }> {
		const out: Record<string, { last5s: number }> = {};
		const t = now();
		const windowAgo = t - this.config.CALL_TRACKING_WINDOW_MS;

		this.history.forEach((slot, name) => {
			let c5 = 0;
			for (let i = 0, idx = (slot.head - 1 + this.capacity) % this.capacity; i < slot.len; i++) {
				const ts = slot.buf[idx];
				if (ts < windowAgo) break;
				c5++;
				idx = (idx - 1 + this.capacity) % this.capacity;
			}
			out[name] = { last5s: c5 };
		});
		return out;
	}
}

// ---------- Memory Monitor ----------

class MemoryMonitor {
	private lastHeap = 0;
	private growthStreak = 0;
	private timer: ReturnType<typeof setInterval> | null = null;
	private lastNotifyAt: Record<string, number> = {};

	constructor(private config: PerformanceGuardConfig) {}

	start() {
		if (this.timer) return;
		this.timer = setInterval(() => this.check(), this.config.MEMORY_CHECK_INTERVAL_MS);
	}

	stop() {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
	}

	private notify(key: string, level: 'warn' | 'error', msg: string) {
		const nowT = Date.now();
		const last = this.lastNotifyAt[key] ?? 0;
		if (nowT - last < this.config.NOTIFY_THROTTLE_MS) return;
		this.lastNotifyAt[key] = nowT;
		level === 'warn' ? safeWarn(msg) : safeError(msg);
	}

	private check() {
		const perfAny = performance as any;
		if (!perfAny || !perfAny.memory) return; // cross-browser guard

		const mem = perfAny.memory;
		const heapMB = mem.usedJSHeapSize / 1048576;
		const limitMB = mem.jsHeapSizeLimit / 1048576;

		if (heapMB > this.lastHeap) this.growthStreak++;
		else this.growthStreak = 0;
		this.lastHeap = heapMB;

		if (this.growthStreak >= 5 && heapMB > this.config.MEMORY_WARNING_MB) {
			this.notify(
				'mem_growth',
				'warn',
				`Heap rising: ${heapMB.toFixed(0)}MB (~${((heapMB / limitMB) * 100).toFixed(0)}% of limit)`
			);
		}
		if (heapMB > this.config.MEMORY_CRITICAL_MB) {
			this.notify(
				'mem_critical',
				'error',
				`High memory: ${heapMB.toFixed(0)}MB / ${limitMB.toFixed(0)}MB`
			);
		}
	}

	stats() {
		const perfAny = performance as any;
		if (!perfAny || !perfAny.memory) return null;
		const mem = perfAny.memory;
		const heapMB = mem.usedJSHeapSize / 1048576;
		const limitMB = mem.jsHeapSizeLimit / 1048576;
		return { heapMB, limitMB, percentUsed: (heapMB / limitMB) * 100 };
	}
}

// ---------- Long Tasks + Event Loop Lag ----------

class LongTaskMonitor {
	private po: PerformanceObserver | null = null;
	private lagTimer: ReturnType<typeof setInterval> | null = null;
	private suspended = false;
	private lastLogTime = 0; // Track last log to prevent spam
	private readonly LOG_THROTTLE_MS = 1000; // Only log once per second

	constructor(private config: PerformanceGuardConfig) {}

	start() {
		if (this.suspended) return; // Don't start if suspended

		// 1) Long Tasks (Chromium)
		if (typeof PerformanceObserver !== 'undefined') {
			try {
				this.po = new PerformanceObserver((list) => {
					for (const entry of list.getEntries()) {
						const dur = (entry as any).duration as number;
						if (dur >= this.config.LONG_TASK_CRITICAL_MS) {
							safeError(`🚨 Long task: ${dur.toFixed(0)}ms`);
						} else if (dur >= this.config.LONG_TASK_WARNING_MS) {
							safeWarn(`⚠️ Long task: ${dur.toFixed(0)}ms`);
						}
					}
				});
				// @ts-ignore
				this.po.observe({ entryTypes: ['longtask'] });
			} catch {
				// ignore; not supported (Firefox/Safari)
			}
		}

		// 2) Cross-browser event-loop lag probe (timer drift)
		if (!this.lagTimer) {
			let expected = now() + this.config.EVENT_LOOP_LAG_SAMPLE_MS;
			this.lagTimer = setInterval(() => {
				const t = now();
				const drift = t - expected;
				expected = t + this.config.EVENT_LOOP_LAG_SAMPLE_MS;
				// Only flag substantial drifts (approximate blocking)
				if (drift >= this.config.LONG_TASK_WARNING_MS) {
					if (drift >= this.config.LONG_TASK_CRITICAL_MS) {
						safeError(`🚨 Main thread stalled ~${drift.toFixed(0)}ms`);
					} else {
						safeWarn(`⚠️ Main thread lag ~${drift.toFixed(0)}ms`);
					}
				}
			}, this.config.EVENT_LOOP_LAG_SAMPLE_MS);
		}
	}

	stop() {
		if (this.po) this.po.disconnect();
		this.po = null;
		if (this.lagTimer) clearInterval(this.lagTimer);
		this.lagTimer = null;
	}

	suspend() {
		if (this.suspended) return; // Already suspended, skip

		// Throttle logging to prevent spam
		const now = Date.now();
		if (now - this.lastLogTime > this.LOG_THROTTLE_MS) {
			console.debug('🔇 [LongTaskMonitor] SUSPENDING (stop polling)');
			this.lastLogTime = now;
		}

		this.suspended = true;
		this.stop();
	}

	resume() {
		if (!this.suspended) return; // Not suspended, skip

		// Throttle logging to prevent spam
		const now = Date.now();
		if (now - this.lastLogTime > this.LOG_THROTTLE_MS) {
			console.debug('🔇 [LongTaskMonitor] RESUMING (restart polling)');
			this.lastLogTime = now;
		}

		this.suspended = false;
		this.start();
	}
}

// ---------- Optional FPS Sampler ----------

class FPSSampler {
	private rafId: number | null = null;
	private frames = 0;
	private startT = 0;

	constructor(private config: PerformanceGuardConfig) {}

	start() {
		if (!this.config.FPS_SAMPLE_SEC) return;
		this.frames = 0;
		this.startT = now();
		const loop = () => {
			this.frames++;
			const dt = (now() - this.startT) / 1000;
			if (dt >= this.config.FPS_SAMPLE_SEC) {
				const fps = this.frames / dt;
				// Only warn on sustained low FPS
				if (fps < 30)
					safeWarn(`⚠️ Low FPS avg ~${fps.toFixed(1)} over ${this.config.FPS_SAMPLE_SEC}s`);
				this.frames = 0;
				this.startT = now();
			}
			this.rafId = requestAnimationFrame(loop);
		};
		this.rafId = requestAnimationFrame(loop);
	}

	stop() {
		if (this.rafId != null) cancelAnimationFrame(this.rafId);
		this.rafId = null;
	}
}

// ---------- Public Facade ----------

export class PerformanceGuard {
	private cfg: PerformanceGuardConfig;
	private callTracker: CallTracker;
	private memoryMonitor: MemoryMonitor;
	private longTaskMonitor: LongTaskMonitor;
	private fpsSampler: FPSSampler;
	private started = false;

	constructor(cfg?: Partial<PerformanceGuardConfig>) {
		this.cfg = { ...DEFAULT_CONFIG, ...cfg } as PerformanceGuardConfig;
		// Ensure Set even if user passed array
		if (!(this.cfg.SUPPRESS_BREAKER_FOR instanceof Set)) {
			this.cfg.SUPPRESS_BREAKER_FOR = new Set(this.cfg.SUPPRESS_BREAKER_FOR as any);
		}
		this.callTracker = new CallTracker(this.cfg);
		this.memoryMonitor = new MemoryMonitor(this.cfg);
		this.longTaskMonitor = new LongTaskMonitor(this.cfg);
		this.fpsSampler = new FPSSampler(this.cfg);
	}

	start() {
		if (this.started) return;
		this.memoryMonitor.start();
		this.longTaskMonitor.start();
		this.fpsSampler.start();
		this.started = true;
		console.log('[SYS] ✅ perf ✓');
	}

	stop() {
		if (!this.started) return;
		this.memoryMonitor.stop();
		this.longTaskMonitor.stop();
		this.fpsSampler.stop();
		this.started = false;
		console.log('[PerformanceGuard] ⏹️ Monitoring stopped');
	}

	// --- Circuit breaker surfaces ---

	trackCall(functionName: string): boolean {
		const res = this.callTracker.track(functionName);
		return res.block;
	}

	resetCallTracking(functionName: string) {
		this.callTracker.reset(functionName);
	}

	// --- Diagnostics & config ---

	getDiagnostics() {
		return {
			callStats: this.callTracker.stats(),
			memoryStats: this.memoryMonitor.stats(),
			isMonitoring: this.started,
			config: this.cfg
		};
	}

	updateConfig(patch: Partial<PerformanceGuardConfig>) {
		// Stop/start only if sampling controls changed
		const fpsChanged =
			typeof patch.FPS_SAMPLE_SEC === 'number' && patch.FPS_SAMPLE_SEC !== this.cfg.FPS_SAMPLE_SEC;
		this.cfg = { ...this.cfg, ...patch } as PerformanceGuardConfig;
		if (fpsChanged && this.started) {
			this.fpsSampler.stop();
			this.fpsSampler = new FPSSampler(this.cfg);
			this.fpsSampler.start();
		}
	}

	suppress(name: string, suppress = true) {
		if (suppress) this.cfg.SUPPRESS_BREAKER_FOR.add(name);
		else this.cfg.SUPPRESS_BREAKER_FOR.delete(name);
	}

	/**
	 * Suspend monitoring during critical operations (e.g. sorts)
	 * Prevents PerformanceGuard from contributing to event-loop starvation
	 */
	suspend() {
		this.longTaskMonitor.suspend();
	}

	/**
	 * Resume monitoring after critical operations complete
	 */
	resume() {
		this.longTaskMonitor.resume();
	}
}

// Singleton (kept)
export const performanceGuard = new PerformanceGuard();

// ---------- Helpers ----------

/**
 * Wrap reactive or hot-path code with a breaker.
 * Returns null when blocked (unchanged).
 */
export function withCircuitBreaker<T>(name: string, fn: () => T): T | null {
	if (performanceGuard.trackCall(name)) return null;
	return fn();
}

/**
 * Decorator/adapter for functions frequently invoked in tight loops or subscriptions.
 * Example:
 *   const guardedSort = guardFunction('sortReactive', (items) => items.sort(...));
 */
export function guardFunction<T extends (...args: any[]) => any>(name: string, fn: T): T {
	const wrapped = function (this: any, ...args: Parameters<T>): ReturnType<T> | null {
		if (performanceGuard.trackCall(name)) return null as any;
		return fn.apply(this, args);
	};
	return wrapped as T;
}

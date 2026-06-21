/**
====================================================================
FILE: src/lib/features/sidepanel/storeInstrumentation.ts
LINES: ~106
USED BY: src/lib/features/sidepanel/side-panel-store.ts | P1/P2/P3 panel state management | NOT USED (optional instrumentation)
PURPOSE: Wraps Svelte store operations with comprehensive debugging - enforces mutex to prevent concurrent updates, blocks rapid repeated operations, logs all changes with timestamps for troubleshooting
TRIGGER: Imported by side-panel-store.ts; instrumentStoreUpdate() wrapper applied to store update functions; called on each panel state change
EVENT FLOW: Store update call → forbidRapidRepeat gate → runExclusive mutex → async execute → debug.debug log → return result
FUNCTIONS: instrumentStoreUpdate(storeName, operationName, fn) [export], logStoreSubscription(), logAsyncStoreOperation() [export]
CRITICAL:
- forbidRapidRepeat gate (adaptive threshold ~40% of click delay) prevents update spam - skipped updates logged as warnings
- runExclusive mutex ensures only one store operation runs at a time (no concurrent updates race)
- Async store operations return before promise settles - completion logged asynchronously via .then/.catch
====================================================================
*/
import { createDebugLogger } from '$lib/system/logging/unified-logger';
import { runExclusive } from '$lib/system/ux-controller/race-ops';
import { forbidRapidRepeat } from '$lib/system/ux-controller/action-gate';

const debug = createDebugLogger('StoreInstrumentation');

// Track startup time to skip rapid-repeat check during initialization
const startupTime = performance.now();
const STARTUP_GRACE_PERIOD = 5000; // 5 seconds

/**
 * Wraps a store update function with comprehensive debugging
 */
export function instrumentStoreUpdate<T extends (...args: any[]) => any>(
	storeName: string,
	operationName: string,
	fn: T
): T {
	return ((...args: Parameters<T>) => {
		const operationKey = `${storeName}.${operationName}`;

		// Skip rapid-repeat check during startup grace period
		const isStartup = performance.now() - startupTime < STARTUP_GRACE_PERIOD;

		// Block rapid repeated operations (skip check during startup)
		if (!isStartup && !forbidRapidRepeat(operationKey)) {
			debug.warn('overhead', 'rapidStoreUpdate', 'Store update blocked - too rapid', {
				storeName,
				operationName,
				args: args.length
			});
			return;
		}

		debug.debug('store', 'storeUpdateStart', 'Store update starting', {
			storeName,
			operationName,
			args: args.map((arg, i) => ({ index: i, type: typeof arg, value: arg })),
			timestamp: performance.now()
		});

		const result = runExclusive(operationKey, 'store', operationName, async () => {
			const updateResult = fn(...args);

			debug.debug('store', 'storeUpdateComplete', 'Store update completed', {
				storeName,
				operationName,
				hasResult: !!updateResult,
				timestamp: performance.now()
			});

			return updateResult;
		});

		return result;
	}) as T;
}

/**
 * Comprehensive store subscription logging
 */
export function logStoreSubscription(storeName: string, subscriberName: string, value: unknown) {
	debug.debug('store', 'storeSubscription', 'Store value received by subscriber', {
		storeName,
		subscriberName,
		valueType: typeof value,
		isNull: value === null,
		isUndefined: value === undefined,
		timestamp: performance.now()
	});
}

/**
 * Log async store operations
 */
export function logAsyncStoreOperation(
	storeName: string,
	operationName: string,
	promise: Promise<any>
) {
	debug.debug('store', 'asyncStoreStart', 'Async store operation started', {
		storeName,
		operationName,
		timestamp: performance.now()
	});

	promise
		.then((result) => {
			debug.debug('store', 'asyncStoreSuccess', 'Async store operation completed', {
				storeName,
				operationName,
				hasResult: !!result,
				timestamp: performance.now()
			});
		})
		.catch((error) => {
			debug.warn('store', 'asyncStoreError', 'Async store operation failed', {
				storeName,
				operationName,
				error: error.message,
				stack: error.stack,
				timestamp: performance.now()
			});
		});

	return promise;
}

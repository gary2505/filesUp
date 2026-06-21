/**
 * Lightweight metrics helpers.
 * Safe in dev/prod and in SSR environments.
 */
function now(): number {
	try {
		return performance.now();
	} catch {
		return Date.now();
	}
}

export function mark(name: string) {
	try {
		performance.mark(name);
	} catch {}
}

export function time(name: string) {
	const t0 = now();
	return () => {
		const dt = Math.round(now() - t0);
		if (dt > 16) console.debug(`[metrics] ${name}: ${dt}ms`);
	};
}

export async function slow<T>(
	name: string,
	thresholdMs: number,
	fn: () => Promise<T> | T
): Promise<T> {
	const t0 = now();
	const out = await fn();
	const dt = Math.round(now() - t0);
	if (dt >= thresholdMs) console.warn(`[metrics] slow ${name}: ${dt}ms`);
	return out;
}

export const metrics = { mark, time, slow };

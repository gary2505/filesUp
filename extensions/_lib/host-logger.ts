// Host logger helper for extensions
// Usage: import { logEvent } from 'extensions/_lib/host-logger'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogPayload {
	ts: string;
	level: LogLevel;
	extensionId: string;
	requestId?: string | null;
	event: string;
	message?: string;
	attrs?: Record<string, any>;
	devOnly?: boolean;
}

/**
 * Minimal safe wrapper to log structured events via HostAPI.
 * Host is expected to expose an invoke bridge (window.__HOST__.invoke)
 * that accepts ('log_event', payload).
 * In dev mode this falls back to console.log.
 */
export const extensionId = process.env.EXTENSION_ID || 'com.unknown.extension';

export function buildPayload(
	level: LogLevel,
	event: string,
	attrs: Record<string, any> = {},
	requestId?: string,
	devOnly = false
): LogPayload {
	return {
		ts: new Date().toISOString(),
		level,
		extensionId,
		requestId: requestId || null,
		event,
		message: attrs.message || '',
		attrs,
		devOnly
	};
}

export async function logEvent(
	level: LogLevel,
	event: string,
	attrs: Record<string, any> = {},
	requestId?: string,
	devOnly = false
) {
	const payload = buildPayload(level, event, attrs, requestId, devOnly);
	try {
		// @ts-ignore - host bridge injected by Host (Tauri) environment
		if (
			typeof window !== 'undefined' &&
			(window as any).__HOST__ &&
			typeof (window as any).__HOST__.invoke === 'function'
		) {
			// best-effort - don't await to avoid blocking UI
			(window as any).__HOST__.invoke('log_event', payload).catch(() => {});
			return;
		}
	} catch (e) {
		// fallthrough to console
	}

	// Fallback in dev: console output
	if (devOnly || process.env.NODE_ENV !== 'production') {
		// eslint-disable-next-line no-console
		console.log('[EXT-LOG]', payload);
	}
}

export default { logEvent, buildPayload };

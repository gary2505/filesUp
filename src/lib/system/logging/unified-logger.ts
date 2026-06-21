/**
 * Unified Logger System (FRONTEND API)
 *
 * - Feature code calls logger.* / createDebugLogger / traceOp
 * - This file formats context + message
 * - Actual log routing, level gating, telemetry, and storage
 *   are handled by $lib/system/logging/logService.ts
 *
 * UniLog Enhancement:
 * - Emits ULOG [TAG] format with trace context
 * - Auto-injects sid/rid/span from trace store
 * - Auto-injects panel/path from context store
 */

import { log as coreLog, type LogLevel } from '$lib/system/logging/log-srvice';
import { getTrace, nextSpan } from '$lib/stores/trace.store';
import { getContext } from '$lib/stores/context.store';
// appSettings is no longer read here; loggingBridge handles that.

// Log scopes for categorization
export type LogScope =
	| 'app'
	| 'ui'
	| 'store'
	| 'fs'
	| 'ipc'
	| 'perf'
	| 'selection'
	| 'tree'
	| 'tabs'
	| 'session'
	| 'startup'
	| 'clipboard'
	| 'overhead'
	| 'gps'
	| 'ops'
	| 'settings'
	| 'telemetry'
	| 'i18n'
	| 'window'
	| 'platform';

export type LogCtx = {
	scope: LogScope;
	component?: string;
	action?: string;
	opId?: string;
	panel?: 'P1' | 'P2' | 'P3' | 'P4';
	path?: string;
	key?: string;
	[k: string]: unknown;
};

// Simple ULID-like ID generator (no external dependency)
function generateOpId(): string {
	return Date.now().toString(36) + Math.random().toString(36).slice(2, 11);
}

function getScopeEmoji(scope: LogScope): string {
	const emojis: Record<LogScope, string> = {
		app: '🎬',
		ui: '🖱️',
		store: '📦',
		fs: '📁',
		ipc: '🔌',
		perf: '⚡',
		selection: '🎯',
		tree: '🌳',
		tabs: '📋',
		session: '👤',
		startup: '🚀',
		clipboard: '📋',
		overhead: '⚠️',
		gps: '🛰️',
		ops: '⚙️',
		settings: '⚙️',
		telemetry: '📊',
		i18n: '🌐',
		window: '🪟',
		platform: '💻'
	};
	return emojis[scope] ?? '📝';
}

// Tag mapping for component names (loaded from tags.yml conceptually)
const componentToTag: Record<string, { tag: string; actor: string; emoji: string }> = {
	FolderTreePanel: { tag: 'NAV', actor: 'P2', emoji: '🖱️' },
	'P2-FolderTreePanel': { tag: 'P2', actor: 'P2', emoji: '📂' },
	'P3-FolderTreePanel': { tag: 'P3', actor: 'P3', emoji: '👁️' },
	MyPCPanel: { tag: 'P1', actor: 'P1', emoji: '📁' },
	TreeStore: { tag: 'TRE', actor: 'TreeStore', emoji: '🌳' },
	'tree.store': { tag: 'TRE', actor: 'TreeStore', emoji: '🌳' },
	AdaptiveSortManager: { tag: 'SRT', actor: 'SortCache', emoji: '🔄' },
	ClickController: { tag: 'CLK', actor: 'ClickCtrl', emoji: '🖱️' },
	FolderService: { tag: 'FS', actor: 'FolderScan', emoji: '📂' },
	folderPropertiesStore: { tag: 'FS', actor: 'FolderScan', emoji: '📂' },
	SessionManager: { tag: 'SES', actor: 'Session', emoji: '💾' },
	'sSession-manager': { tag: 'SES', actor: 'Session', emoji: '💾' },
	SessionRestore: { tag: 'SES', actor: 'Session', emoji: '💾' },
	GlobalSelection: { tag: 'SEL', actor: 'Selection', emoji: '✅' },
	ThemeSwitcher: { tag: 'THM', actor: 'Theme', emoji: '🎨' },
	App: { tag: 'APP', actor: 'App', emoji: '🚀' },
	AppLayout: { tag: 'APP', actor: 'App', emoji: '🚀' },
	Main: { tag: 'APP', actor: 'Main', emoji: '🚀' },
	PerfSummary: { tag: 'PRF', actor: 'PerfGuard', emoji: '⚡' },
	FolderStatsCache: { tag: 'FSC', actor: 'StatsCache', emoji: '📊' },
	Tab1Layout: { tag: 'TAB', actor: 'Tab1', emoji: '📑' },
	StoreInstrumentation: { tag: 'STR', actor: 'StoreWatch', emoji: '📦' },
	i18n: { tag: 'I18N', actor: 'i18n', emoji: '🌐' }
};

function getTagInfo(componentName?: string): { tag: string; actor: string; emoji: string } {
	if (!componentName) return { tag: 'DEF', actor: 'Unknown', emoji: '❓' };
	return componentToTag[componentName] || { tag: 'DEF', actor: componentName, emoji: '❓' };
}

function formatMessage(ctx: LogCtx, msg: string, duration?: number): string {
	const emoji = getScopeEmoji(ctx.scope);
	const id = ctx.opId ? ctx.opId.slice(-6) : ctx.component?.slice(0, 3).toUpperCase() || 'SYS';
	const comp = ctx.component || ctx.scope;
	const act = ctx.action || 'op';
	const dur = duration !== undefined ? ` +${duration}ms` : '';
	const method = (ctx as any).method ? ` method=${(ctx as any).method}` : '';
	return `[${id}] ${emoji} ${comp}.${act}${dur}${method} ${msg}`.trim();
}

function formatUniLog(level: LogLevel, ctx: LogCtx, msg: string, duration?: number): string {
	const tagInfo = getTagInfo(ctx.component);
	const trace = getTrace();
	const logCtx = getContext();

	// Increment span for this log
	trace.span = nextSpan(trace.p);

	// Build UniLog JSON
	const unilogData = {
		t: `+${(performance.now() / 1000).toFixed(1)}s`,
		l: level[0].toUpperCase(), // D/I/W/E/C/F
		s: ctx.scope,
		a: tagInfo.actor,
		e: ctx.action || 'op',
		m: msg,
		tr: {
			sid: trace.sid,
			rid: trace.rid,
			span: trace.span,
			...(trace.p !== undefined && { p: trace.p })
		},
		c: {
			...(logCtx.panel && { panel: logCtx.panel }),
			...(logCtx.path && { path: logCtx.path }),
			...(logCtx.selection && { sel: logCtx.selection }),
			...(ctx.panel && { panel: ctx.panel }),
			...(ctx.path && { path: ctx.path })
		},
		d: {
			...(duration !== undefined && { ms: duration }),
			...(ctx.opId && { opId: ctx.opId }),
			...(ctx.key && { key: ctx.key }),
			...((ctx as any).details || {})
		}
	};

	// Remove empty objects
	if (Object.keys(unilogData.c).length === 0) delete (unilogData as any).c;
	if (Object.keys(unilogData.d).length === 0) delete (unilogData as any).d;

	return `ULOG [${tagInfo.tag}] ${unilogData.t} ${tagInfo.emoji} ${JSON.stringify(unilogData)}`;
}

export const logger = {
	log(level: LogLevel, ctx: LogCtx, msg: string, details?: unknown) {
		const duration = (ctx as any).durationMs;

		// Emit UniLog format only
		const unilogFormatted = formatUniLog(level, ctx, msg, duration);

		// Emit UniLog to console (without extra context object)
		coreLog.log(level, ctx.scope, unilogFormatted);
	},

	trace(ctx: LogCtx, msg: string, details?: unknown) {
		this.log('trace', ctx, msg, details);
	},
	debug(ctx: LogCtx, msg: string, details?: unknown) {
		this.log('debug', ctx, msg, details);
	},
	info(ctx: LogCtx, msg: string, details?: unknown) {
		this.log('info', ctx, msg, details);
	},
	warn(ctx: LogCtx, msg: string, details?: unknown) {
		this.log('warn', ctx, msg, details);
	},
	error(ctx: LogCtx, msg: string, details?: unknown) {
		this.log('error', ctx, msg, details);
	},
	critical(ctx: LogCtx, msg: string, details?: unknown) {
		this.log('critical', ctx, msg, details);
	},
	fatal(ctx: LogCtx, msg: string, details?: unknown) {
		this.log('fatal', ctx, msg, details);
	}
};

// Helper for traced operations
export function traceOp<T>(
	scope: LogScope,
	action: string,
	base: Partial<LogCtx>,
	fn: () => Promise<T> | T
): Promise<T> {
	const opId = base.opId ?? generateOpId();
	const start = performance.now();
	logger.debug({ scope, action, opId, ...base }, 'start');

	try {
		const res = fn();
		return Promise.resolve(res)
			.then((value) => {
				const duration = Math.round(performance.now() - start);
				logger.debug(
					{
						scope,
						action,
						opId,
						...base,
						durationMs: duration
					},
					'✓'
				);
				return value;
			})
			.catch((error) => {
				const duration = Math.round(performance.now() - start);
				logger.warn(
					{
						scope,
						action,
						opId,
						...base,
						durationMs: duration
					},
					`ERROR: ${String(error).slice(0, 50)}`
				);
				throw error;
			});
	} catch (error) {
		const duration = Math.round(performance.now() - start);
		logger.warn(
			{
				scope,
				action,
				opId,
				...base,
				durationMs: duration
			},
			`ERROR: ${String(error).slice(0, 50)}`
		);
		throw error;
	}
}

// Component-specific logger factory (modern API)
export function createDebugLogger(componentName: string) {
	return {
		trace: (scope: LogScope, action: string, msg: string, extra?: Partial<LogCtx>) =>
			logger.trace({ scope, component: componentName, action, ...extra }, msg),
		debug: (scope: LogScope, action: string, msg: string, extra?: Partial<LogCtx>) =>
			logger.debug({ scope, component: componentName, action, ...extra }, msg),
		info: (scope: LogScope, action: string, msg: string, extra?: Partial<LogCtx>) =>
			logger.info({ scope, component: componentName, action, ...extra }, msg),
		warn: (scope: LogScope, action: string, msg: string, extra?: Partial<LogCtx>) =>
			logger.warn({ scope, component: componentName, action, ...extra }, msg),
		error: (scope: LogScope, action: string, msg: string, extra?: Partial<LogCtx>) =>
			logger.error({ scope, component: componentName, action, ...extra }, msg),

		// Traced operation helper
		traceOp: <T>(
			scope: LogScope,
			action: string,
			fn: () => Promise<T> | T,
			extra?: Partial<LogCtx>
		) => traceOp(scope, action, { component: componentName, ...extra }, fn)
	};
}

// ============================================================================
// LEGACY COMPATIBILITY WRAPPERS (for migration period)
// ============================================================================

/**
 * @deprecated Use createDebugLogger(componentName) instead
 */
export function createComponentLogger(componentName: string) {
	const dbg = createDebugLogger(componentName);
	return {
		debug: (message: string, ...args: any[]) => {
			dbg.debug('ui', 'debug', message, args.length > 0 ? { args } : undefined);
		},
		info: (message: string, ...args: any[]) => {
			dbg.info('ui', 'info', message, args.length > 0 ? { args } : undefined);
		},
		warn: (message: string, ...args: any[]) => {
			dbg.warn('ui', 'warn', message, args.length > 0 ? { args } : undefined);
		},
		error: (message: string, ...args: any[]) => {
			dbg.error('ui', 'error', message, args.length > 0 ? { args } : undefined);
		}
	};
}

/**
 * @deprecated Legacy conditional logger - use createDebugLogger() instead
 */
export function createConditionalLogger(componentName: string) {
	return createComponentLogger(componentName);
}

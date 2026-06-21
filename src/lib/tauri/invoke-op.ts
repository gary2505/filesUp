// src/lib/tauri/invokeOp.ts
// Hardened Tauri invoke wrapper with GPS orchestration + policies + gates
import { invoke } from '@tauri-apps/api/core';
import { gps } from '$lib/system/GPS';
import type { Panel, ProcessType } from '$lib/system/GPS';
import { request } from '$lib/system/async/request';
import { InflightGate } from '$lib/system/async/inflight-gate';
import { newRequestId } from '$lib/system/async/requestId';

export interface InvokeOpOptions {
	opName: string; // 'fs.loadFolder', 'thumb.batch', etc.
	panel: Panel; // 'P1', 'P2', 'P3', 'GLOBAL'
	processType?: ProcessType; // Auto-detected from opName if not provided
	timeoutMs?: number; // Override default timeout
	latestGate?: InflightGate; // Panel-specific stale guard
	signal?: AbortSignal; // External cancel signal
}

export interface InvokeOpResult<T> {
	promise: Promise<T>;
	opId: string;
	cancel: () => void;
}

export function invokeOp<T = unknown>(
	command: string,
	args?: Record<string, unknown>,
	options?: InvokeOpOptions
): InvokeOpResult<T> {
	const opId = newRequestId();
	const opts = options || { opName: command, panel: 'GLOBAL' };

	// Auto-detect process type from opName
	const processType: ProcessType = opts.processType || detectProcessType(opts.opName);

	// Register with GPS
	gps.startProcess(opId, processType, opts.panel, opts.timeoutMs);

	// Create abort controller for GPS cancel integration
	const controller = new AbortController();
	const unsubscribe = gps.onCancel(opId, (reason, info) => {
		controller.abort();
	});

	// Combine with external signal if provided
	const combinedSignal = opts.signal
		? anySignal([controller.signal, opts.signal])
		: controller.signal;

	// Wrap invoke with request.run for policies + retry + timeout
	const promise = request
		.run<T>(
			{
				opName: opts.opName,
				signal: combinedSignal,
				latestGate: opts.latestGate
			},
			async (signal) => {
				// Add opId to backend command args
				const argsWithOpId = { ...args, op_id: opId };

				// Check if canceled before invoke
				if (signal.aborted) {
					throw new Error('Operation canceled before invoke');
				}

				// Actual Tauri invoke
				const result = await invoke<T>(command, argsWithOpId);

				// Check if canceled after invoke
				if (signal.aborted) {
					throw new Error('Operation canceled after invoke');
				}

				return result;
			}
		)
		.finally(() => {
			// Cleanup GPS tracking
			gps.endProcess(opId);
			unsubscribe();
		});

	return {
		promise,
		opId,
		cancel: () => gps.cancelProcess(opId)
	};
}

// Helper: Detect process type from operation name
function detectProcessType(opName: string): ProcessType {
	if (opName.startsWith('fs.')) return 'folder-load';
	if (opName.startsWith('thumb.')) return 'thumbnail';
	if (opName.startsWith('icon.')) return 'icons';
	if (opName.includes('sort')) return 'sort';
	if (opName.includes('group')) return 'group';
	if (opName.includes('copy')) return 'copy';
	if (opName.includes('cut')) return 'cut';
	if (opName.includes('paste')) return 'paste';
	if (opName.includes('delete')) return 'delete';
	if (opName.includes('rename')) return 'rename';
	if (opName.includes('compress')) return 'compress';
	if (opName.includes('watch')) return 'watcher';
	return 'other';
}

// Helper: Combine multiple abort signals (from existing async/signals.ts)
function anySignal(signals: (AbortSignal | null | undefined)[]): AbortSignal {
	const controller = new AbortController();

	for (const signal of signals) {
		if (signal?.aborted) {
			controller.abort();
			return controller.signal;
		}
		signal?.addEventListener('abort', () => controller.abort(), { once: true });
	}

	return controller.signal;
}

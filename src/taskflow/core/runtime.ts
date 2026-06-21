// src/taskflow/core/runtime.ts
import { traceEvent, resetTrace, getTraceEvents, getTraceSummary } from './trace';

export type ContractResult = {
	name: string;
	input: any;
	expected: any;
	got: any;
	ok: boolean;
};

export type TraceEvent = {
	t: string; // ISO timestamp
	k: string; // key, e.g. "FLOW_START" or "K=10 FAIL boot-contract"
	msg: string;
	data?: any;
};

export type TaskContext = {
	flowName: string;
	addEvent: (k: string, msg: string, data?: any) => void;
	addContract: (c: ContractResult) => void;
};

export type FlowContext = TaskContext;

export type RunFlowOptions = {
	summary?: string; // custom TRACE_SUMMARY (if needed)
	logTail?: string[]; // log tail if available
	appVersion?: string; // metadata (optional)
};

export type FlowImpl<T = any> = (ctx: FlowContext) => Promise<T>;

type DebugBundle = {
	TRACE_SUMMARY: string;
	events: TraceEvent[];
	contracts: ContractResult[];
	logTail: string[];
};

/**
 * Browser-safe debug bundle writer using Tauri invoke.
 * Formats bundle as markdown and sends to backend.
 */
async function writeDebugBundle(bundle: DebugBundle): Promise<void> {
	const lines: string[] = [];

	lines.push('# DEBUG BUNDLE (latest)');
	lines.push('');
	lines.push('## TRACE_SUMMARY');
	lines.push(bundle.TRACE_SUMMARY || 'no summary');
	lines.push('');

	lines.push('## EVENTS');
	for (const e of bundle.events) {
		lines.push(`- ${e.t} [${e.k}] ${e.msg}`);
	}
	lines.push('');

	lines.push('## CONTRACTS');
	for (const c of bundle.contracts) {
		lines.push(`### ${c.name}`);
		lines.push('- ok: ' + c.ok);
		lines.push('- input: `' + JSON.stringify(c.input) + '`');
		lines.push('- expected: `' + JSON.stringify(c.expected) + '`');
		lines.push('- got: `' + JSON.stringify(c.got) + '`');
		lines.push('');
	}

	lines.push('## LOG_TAIL');
	for (const line of bundle.logTail) {
		lines.push(line);
	}

	const md = lines.join('\n');

	try {
		// Dynamic import to avoid issues in test environments
		const { invoke } = await import('@tauri-apps/api/core');
		await invoke('write_debug_bundle', { md });
	} catch (err) {
		console.error('Failed to write debug bundle:', err);
		// Don't throw - bundle write failures shouldn't crash the app
	}
}

/**
 * Unified runtime for any Flows.
 *
 * - resets events/contracts
 * - logs FLOW_START
 * - calls impl(ctx)
 * - writes .ai/bundles/latest.bundle.md
 * - if any contract ok === false → throws error
 */
export async function runFlowWithContracts<T>(
	flowName: string,
	impl: FlowImpl<T>,
	opts: RunFlowOptions = {}
): Promise<T> {
	// Reset trace buffer at start
	resetTrace();

	const contracts: ContractResult[] = [];

	const ctx: FlowContext = {
		flowName,
		addEvent: (k, msg, data) => {
			traceEvent(k, msg, data);
		},
		addContract: (c) => {
			contracts.push(c);
		}
	};

	traceEvent('FLOW_START', `Flow ${flowName} started`, { opts });

	let result: T;

	try {
		result = await impl(ctx);

		const allOk = contracts.every((c) => c.ok);
		const summaryBase =
			opts.summary ??
			(allOk
				? `Flow ${flowName} completed successfully`
				: `Flow ${flowName} completed with contract failures`);

		const failedNames = contracts.filter((c) => !c.ok).map((c) => c.name);
		if (!allOk) {
			traceEvent('FLOW_CONTRACT_FAIL', `Flow ${flowName} has failing contracts`, {
				failedContracts: failedNames
			});
		} else {
			traceEvent('FLOW_CONTRACT_OK', `All contracts passed for ${flowName}`);
		}

		writeDebugBundle({
			TRACE_SUMMARY: summaryBase,
			events: getTraceEvents(),
			contracts,
			logTail: opts.logTail ?? []
		});

		if (!allOk) {
			throw new Error(`Flow ${flowName} has failing contracts: ${failedNames.join(', ')}`);
		}

		return result;
	} catch (err: any) {
		const msg = err?.message ?? String(err);

		traceEvent('FLOW_ERROR', 'Flow threw an error', { errorMessage: msg });

		const summary = opts.summary ?? `Flow ${flowName} threw error: ${msg}`;

		writeDebugBundle({
			TRACE_SUMMARY: summary,
			events: getTraceEvents(),
			contracts,
			logTail: opts.logTail ?? []
		});

		throw err;
	}
}

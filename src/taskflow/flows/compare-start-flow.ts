/**
 * FILE: src/taskflow/flows/compare-start-flow.ts
 * USED BY: p23-actions-panel.svelte (via compare-store.ts)
 * PURPOSE: Orchestrates starting a compare session with contracts + trace logs.
 * TRIGGER: User clicks Compare in P23.
 * EVENT FLOW: UI → Flow → invoke(compare_start) → backend events → store updates → bundle logs
 * FUNCTIONS: runCompareStartFlow
 * CRITICAL:
 * - Fail fast on missing paths.
 * - Always write trace/contract events for QA.
 * ====================================================================
 */

import { runFlowWithContracts } from '../core/runtime';
import type { CompareRequest } from '$lib/features/compare/compare-types';
import { compareStart } from '$lib/features/compare/compare-client';

export async function runCompareStartFlow(req: CompareRequest): Promise<{ sessionId: string }> {
	return await runFlowWithContracts('compare-start', async (ctx) => {
		ctx.addEvent('COMPARE_START', 'Starting compare session', {
			mode: req.mode,
			leftPath: req.leftPath,
			basePath: req.basePath ?? null,
			rightPath: req.rightPath
		});

		// 🔍 SEARCH: "compare-start contract" - minimal validation before invoking backend
		const ok =
			typeof req.leftPath === 'string' &&
			req.leftPath.length > 0 &&
			typeof req.rightPath === 'string' &&
			req.rightPath.length > 0 &&
			(req.mode === 'two-way' || (req.mode === 'three-way' && !!req.basePath));

		ctx.addContract({
			name: 'compare-start-input',
			input: req,
			expected: { ok: true },
			got: { ok },
			ok
		});

		if (!ok) {
			ctx.addEvent('COMPARE_FAIL', 'Invalid compare request', { req });
			throw new Error('compare-start-input failed');
		}

		const out = await compareStart(req);
		ctx.addEvent('COMPARE_OK', 'Compare session started', out);
		return out;
	});
}

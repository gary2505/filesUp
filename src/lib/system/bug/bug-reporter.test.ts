/**
 * FILE: src/lib/system/bug/bug-reporter.test.ts
 * LINES: ≤120
 * USED BY: vitest
 * PURPOSE: Verifies bugReporter payload includes summary/description and current logs, telemetry, and active operations.
 * TRIGGER: `pnpm test:run` or `vitest run`.
 * EVENT FLOW: seed stores -> bugReporter.buildPayload() -> assert structured payload fields.
 * FUNCTIONS: (tests) "buildPayload aggregates runtime evidence"
 */

import { describe, it, expect } from 'vitest';
import { bugReporter } from '$lib/system/bug/bug-reporter';
import { log } from '$lib/system/logging/log-srvice';
import { telemetry } from '$lib/system/telemetry/telemetry-service';
import { operationsStore } from '$lib/system/operations/operation-manager';

describe('bugReporter', () => {
	it('buildPayload aggregates runtime evidence', () => {
		const telemetryBefore = telemetry.flush().length;

		// 🔍 SEARCH: "bug reporter test seed" - seed live stores so payload has deterministic evidence
		// Intent: Ensure report payload actually pulls from active app stores, not empty placeholders.
		log.error('test.bug-reporter', 'Synthetic error for payload test', { code: 'E_TEST' });
		telemetry.track('test.bug-reporter.event', { flag: true });
		operationsStore.upsert({
			opId: 'op-test-1',
			kind: 'copy',
			panel: 'P2',
			phase: 'running',
			createdAt: Date.now(),
			updatedAt: Date.now(),
			progress: 25,
			folders: 0,
			files: 1,
			sizeBytes: 128
		});

		const payload = bugReporter.buildPayload('Crash summary', 'User description');

		expect(payload.summary).toBe('Crash summary');
		expect(payload.description).toBe('User description');
		expect(payload.logs.length).toBeGreaterThan(0);
		expect(payload.telemetry.length).toBeGreaterThanOrEqual(telemetryBefore + 1);
		expect(payload.activeOps.length).toBeGreaterThanOrEqual(1);

		operationsStore.clear();
		log.clear();
	});
});

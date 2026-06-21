// src/lib/core/bug/bugReporter.ts
import { get } from 'svelte/store';
import { logStore, type LogEntry } from '$lib/system/logging/log-srvice';
import { operationsStore } from '$lib/system/operations/operation-manager';
import { telemetry, type TelemetryEvent } from '$lib/system/telemetry/telemetry-service';

export interface BugReportPayload {
	summary: string;
	description: string;
	logs: LogEntry[];
	telemetry: TelemetryEvent[];
	activeOps: unknown[];
}

class BugReporter {
	buildPayload(summary: string, description: string): BugReportPayload {
		const logs = get(logStore);
		const opsMap = get(operationsStore as any) as Map<string, unknown>;
		const activeOps = Array.from(opsMap.values());
		const telem = telemetry.flush();

		return {
			summary,
			description,
			logs,
			telemetry: telem,
			activeOps
		};
	}

	toJson(summary: string, description: string): string {
		const payload = this.buildPayload(summary, description);
		return JSON.stringify(payload, null, 2);
	}
}

export const bugReporter = new BugReporter();

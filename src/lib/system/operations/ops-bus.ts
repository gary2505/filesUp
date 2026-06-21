/**
====================================================================
FILE: src/lib/system/opsBus.ts
LINES: ~35
USED BY: App.svelte (implicit, starts via opsBus.start()), backend Tauri events | NOT USED (legacy): direct imports
PURPOSE: Event bridge connecting Tauri backend progress events (fu://ops/progress) to operationManager for tracking async file operations
TRIGGER: Automatically started via app initialization; Tauri backend emits OperationProgress events during copy/delete/scan operations
EVENT FLOW: Tauri backend → fu://ops/progress event → opsBus listener → operationManager.onProgress() → operationsStore update
FUNCTIONS: start(), stop() [export opsBus instance]
CRITICAL:
- Must call opsBus.start() during app init (before operations) or event listener won't activate
- Tauri events persist across component unmounts - stop() cleans up listener
- Progress events fire frequently (trace level logging) - avoid expensive computations in onProgress
====================================================================
*/
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { operationManager, type OperationProgress } from '$lib/system/operations/operation-manager';
import { log } from '$lib/system/logging/log-srvice';

const OPS_EVENT = 'fu://ops/progress';

class OpsBus {
	private unlisten: UnlistenFn | null = null;
	private started = false;

	async start() {
		if (this.started) return;
		this.started = true;

		this.unlisten = await listen<OperationProgress>(OPS_EVENT, (event) => {
			const payload = event.payload;
			log.trace('core.opsBus', 'Progress event', payload);
			operationManager.onProgress(payload);
		});

		log.info('core.opsBus', `OpsBus listening on ${OPS_EVENT}`);
	}

	async stop() {
		if (!this.unlisten) return;
		await this.unlisten();
		this.unlisten = null;
		this.started = false;
		log.info('core.opsBus', 'OpsBus stopped');
	}
}

export const opsBus = new OpsBus();

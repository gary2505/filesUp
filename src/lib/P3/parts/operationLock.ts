/**
 * Global operation lock to prevent concurrent file operations
 * Prevents paste/delete/rename/cut from running simultaneously
 */

import { llog } from '$lib/system/logging/llog';

export type OperationType = 'paste' | 'delete' | 'rename' | 'cut' | 'compare-copy-right' | 'compare-copy-left' | 'compare-move-right' | 'compare-move-left' | 'compare-sync' | null;

let currentOperation: OperationType = null;

export function isOperationInProgress(): boolean {
	const inProgress = currentOperation !== null;
	if (inProgress) {
		console.warn(`[P3 OperationLock] ⚠️ Operation in progress: ${currentOperation}`);
	}
	return inProgress;
}

export function getCurrentOperation(): OperationType {
	return currentOperation;
}

export function acquireOperationLock(type: OperationType, context: string = ''): boolean {
	if (currentOperation !== null) {
		console.warn(`[P3_OperationLock] ❌ Lock denied for ${type} - held by ${currentOperation}`);
		return false; // Lock already held
	}
	currentOperation = type;
	console.log(`[P3_OperationLock] 🔒 Lock ACQUIRED: ${type}`);
	return true;
}

export function releaseOperationLock(type: OperationType, context: string = ''): void {
	if (currentOperation === type) {
		console.log(`[P3_OperationLock] 🔓 Lock RELEASED: ${type}`);
		currentOperation = null;
	} else if (currentOperation !== null) {
		console.warn(`[P3 OperationLock] ⚠️ Release mismatch: tried ${type}, held ${currentOperation}`);
	}
}

export function getOperationMessage(): string {
	switch (currentOperation) {
		case 'paste':
			return 'A paste operation is in progress. Please wait.';
		case 'delete':
			return 'A delete operation is in progress. Please wait.';
		case 'rename':
			return 'A rename operation is in progress. Please wait.';
		case 'cut':
			return 'A cut operation is in progress. Please wait.';
		default:
			return 'Another operation is in progress. Please wait.';
	}
}

/**
 * FILE: src/lib/shared/types/app-error.ts
 * USED BY: services, validators, flows, UI (notify)
 * PURPOSE: Zero-UI error contract. Low layers return errors; UI decides toast/snackbar/inline.
 * TRIGGER: Imported by service/validation layers
 * EVENT FLOW: Service/validator returns Result → UI calls notifyError → snackbar/toast shows
 * FUNCTIONS: ok, err
 * CRITICAL: No imports from UI here. No side-effects. Pure types only.
 * ====================================================================
 */

export type UiChannel = 'snackbar' | 'toast' | 'inline' | 'none';
export type UiSeverity = 'info' | 'success' | 'warning' | 'error';

export type UiHint = {
	channel: UiChannel;
	severity: UiSeverity;
	messageKey: string;
	params?: Record<string, string | number | boolean | null | undefined>;
};

export type AppError = {
	code: string;
	title: string;
	details?: string;
	cause?: unknown;
	retryable?: boolean;
	ui?: UiHint; // hint only; never render UI in service/validation layer
};

export type Result<T> = { ok: true; value: T } | { ok: false; error: AppError };

export function ok<T>(value: T): Result<T> {
	return { ok: true, value };
}

export function err<T = never>(error: AppError): Result<T> {
	return { ok: false, error };
}

/**
 * This is src/lib/utils/nativeWindowBoot.ts
 * Used by: not used
 * Purpose: Initializes native window document handling for Tauri
 * Trigger: Called to set up native window event listeners
 * Event Flow: Listens for doc:open events, validates paths, opens documents
 * List of functions: isValidFilePath, initializeNativeWindowHandling
 */

// src/lib/utils/nativeWindowBoot.ts
// Native window document handling bootstrapper

// Security: File path validation function
function isValidFilePath(path: string): boolean {
	// Basic security checks for file paths
	if (!path || typeof path !== 'string') return false;

	// Reject paths with dangerous patterns
	const dangerousPatterns = [
		/\.\./, // Parent directory traversal
		/^\/\/[^\/]/, // UNC paths starting with //
		/^[a-zA-Z]:\\$/, // Root drive access (C:\)
		/\\\\|\//, // Multiple consecutive slashes
		/[<>"|?*]/, // Invalid filename characters
		/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i // Windows reserved names
	];

	return !dangerousPatterns.some((pattern) => pattern.test(path));
}

export async function initializeNativeWindowHandling(): Promise<void> {
	try {
		console.log('[NativeWindowBoot] Initializing native window document handling...');

		const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
		const { listen } = await import('@tauri-apps/api/event');

		const current = getCurrentWebviewWindow();
		const windowLabel = current.label;

		console.log(`[NativeWindowBoot] Window label: ${windowLabel}`);

		// Listen for document open events in native windows
		await listen<string>('doc:open', async (ev: { payload: string }) => {
			const path = ev.payload;
			console.log(`[NativeWindowBoot] Received doc:open event for: ${path}`);

			// Security: Validate file path
			if (!isValidFilePath(path)) {
				console.error(`[NativeWindowBoot] Invalid file path rejected: ${path}`);
				return;
			}

			// For document windows (label starts with 'doc-'), open in windowed mode
			if (windowLabel.startsWith('doc-')) {
				console.log(`[NativeWindowBoot] Opening document in native window: ${path}`);
				const { openWindowed } = await import('$lib/stores/openDocs');
				openWindowed(path);
			} else {
				console.log(`[NativeWindowBoot] Main window - handling document normally: ${path}`);
				// Could trigger a different handler for main window
			}
		});

		console.log('[NativeWindowBoot] Native window document handling initialized successfully');
	} catch (e) {
		console.error('[NativeWindowBoot] Failed to initialize native window handling:', e);
	}
}

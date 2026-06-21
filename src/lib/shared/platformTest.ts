/**
 * This is src/lib/utils/platformTest.ts
 * Used by: not used
 * Purpose: Test function for platform detection
 * Trigger: Called from console for testing
 * Event Flow: Logs platform detection results
 * List of functions: testPlatformDetection
 */

import {
	globalIsWindows,
	globalIsMac,
	globalIsLinux,
	globalOSInfo,
	globalIsTauri
} from '$lib/stores/platform-store';

/**
 * Test function to verify global OS detection functions work correctly
 * This can be called from browser console for testing
 */
export async function testPlatformDetection() {
	console.log('=== Platform Detection Test ===');

	// Test global Tauri detection
	console.log('globalIsTauri:', globalIsTauri);

	// Test OS detection functions
	console.log('globalIsWindows():', globalIsWindows());
	console.log('globalIsMac():', globalIsMac());
	console.log('globalIsLinux():', globalIsLinux());

	// Test OS info object
	const osInfo = globalOSInfo();
	console.log('globalOSInfo():', osInfo);

	if (osInfo) {
		console.log('  - OS:', osInfo.os);
		console.log('  - Architecture:', osInfo.arch);
		console.log('  - Family:', osInfo.family);
	}

	// Test platform features
	const { getKeyboardShortcuts, shouldShowWindowControls, getPlatformDisplayName } =
		await import('$lib/shared/platformFeatures');

	console.log('Platform Display Name:', getPlatformDisplayName());
	console.log('Should Show Window Controls:', shouldShowWindowControls());
	console.log('Keyboard Shortcuts:', getKeyboardShortcuts());

	console.log('=== Platform Detection Test Complete ===');
}

// Make it available globally for easy testing
if (typeof window !== 'undefined') {
	(window as any).testPlatformDetection = testPlatformDetection;
}

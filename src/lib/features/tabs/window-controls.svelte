<script lang="ts">
	import {
		initializeWindow,
		minimizeWindow,
		toggleMaximize,
		closeWindow,
		checkIsMaximized
	} from '$lib/tauri/window';
	import { onMount, onDestroy } from 'svelte';
	import { globalIsTauri } from '$lib/stores/platform-store';

	let maximized = $state(false);
	let mounted = false;
	let checkInterval: ReturnType<typeof setInterval> | null = null;

	// Check initial maximized state and set up polling
	onMount(async () => {
		mounted = true;
		if (globalIsTauri) {
			try {
				// Initialize window first
				await initializeWindow();

				// Get initial state
				maximized = await checkIsMaximized();

				// Poll for maximize state changes (in case window is maximized via OS controls)
				checkInterval = setInterval(async () => {
					if (mounted && globalIsTauri) {
						try {
							maximized = await checkIsMaximized();
						} catch (error) {
							console.warn('Failed to check maximized state:', error);
						}
					}
				}, 500);
			} catch (error) {
				console.error('Failed to initialize window controls:', error);
			}
		}
	});

	onDestroy(() => {
		mounted = false;
		if (checkInterval) {
			clearInterval(checkInterval);
			checkInterval = null;
		}
	});

	async function handleMinimize() {
		if (!globalIsTauri) return;
		try {
			await minimizeWindow();
		} catch (error) {
			console.error('Failed to minimize window:', error);
		}
	}

	async function handleMaximize() {
		if (!globalIsTauri) return;
		try {
			await toggleMaximize();
			maximized = await checkIsMaximized();
		} catch (error) {
			console.error('Failed to toggle maximize state:', error);
		}
	}

	async function handleClose() {
		if (!globalIsTauri) return;
		try {
			await closeWindow();
		} catch (error) {
			console.error('Failed to close window:', error);
		}
	}
</script>

{#if globalIsTauri}
	<div id="WindowControls" class="flex items-center gap-1 mr-2 select-none">
		<button
			class="w-8 h-8 flex items-center justify-center hover:bg-base-300 transition-colors border-none bg-transparent"
			title="Minimize"
			aria-label="Minimize window"
			onclick={handleMinimize}
		>
			<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
				<rect y="9" width="12" height="2" rx="1" fill="currentColor" />
			</svg>
		</button>

		<button
			class="w-8 h-8 flex items-center justify-center hover:bg-base-300 transition-colors border-none bg-transparent"
			title={maximized ? 'Restore' : 'Maximize'}
			aria-label={maximized ? 'Restore window' : 'Maximize window'}
			onclick={handleMaximize}
		>
			{#if maximized}
				<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
					<rect
						x="2"
						y="2"
						width="8"
						height="8"
						rx="1"
						fill="none"
						stroke="currentColor"
						stroke-width="1.5"
					/>
					<rect
						x="1"
						y="1"
						width="8"
						height="8"
						rx="1"
						fill="none"
						stroke="currentColor"
						stroke-width="1.5"
					/>
				</svg>
			{:else}
				<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
					<rect
						x="1"
						y="1"
						width="10"
						height="10"
						rx="1"
						fill="none"
						stroke="currentColor"
						stroke-width="1.5"
					/>
				</svg>
			{/if}
		</button>

		<button
			class="w-8 h-8 flex items-center justify-center hover:bg-error hover:text-error-content transition-colors border-none bg-transparent"
			title="Close"
			aria-label="Close window"
			onclick={handleClose}
		>
			<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
				<line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" stroke-width="1.5" />
				<line x1="10" y1="2" x2="2" y2="10" stroke="currentColor" stroke-width="1.5" />
			</svg>
		</button>
	</div>
{/if}

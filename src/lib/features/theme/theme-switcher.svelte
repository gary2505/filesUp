<script lang="ts">
	import { onMount } from 'svelte';
	import { logEx } from '$lib/system/logging/logger-tauri';
	import { llog } from '$lib/system/logging/llog';
	import { updateTheme } from '$lib/features/settings/settings-store';

	let {
		themes = [
			'light',
			'dark',
			'aqua',
			'cupcake',
			'bumblebee',
			'synthwave',
			'valentine',
			'halloween',
			'garden',
			'luxury',
			'night',
			'coffee',
			'winter'
		],
		currentTheme = 'light',
		onThemeChange = () => {},
		onPopupOpen = () => {}
	}: {
		themes?: string[];
		currentTheme?: string;
		onThemeChange?: (theme: string) => void;
		onPopupOpen?: () => void;
	} = $props();

	// Expose method to close popup from parent
	export function closePopup() {
		showPopup = false;
	}

	type ThemeKey = string;
	let showPopup = $state(false);
	let popupOpenTimestamp = 0; // Track when popup was opened
	const themeIcons: Record<string, string> = {
		light:
			'<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" style="pointer-events: none;"><circle cx="12" cy="12" r="5" stroke="currentColor"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>',
		dark: '<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" style="pointer-events: none;"><path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z" fill="currentColor" stroke="currentColor"/></svg>',
		aqua: '<svg class="w-5 h-5" viewBox="0 0 24 24" style="pointer-events: none;"><defs><linearGradient id="aqua"><stop offset="50%" stop-color="#345DA7"/><stop offset="50%" stop-color="#08ECF3"/></linearGradient></defs><circle cx="12" cy="12" r="10" fill="url(#aqua)" stroke="currentColor" stroke-width="1" opacity="0.8"/></svg>',
		bumblebee:
			'<svg class="w-5 h-5" viewBox="0 0 24 24" style="pointer-events: none;"><defs><linearGradient id="bumblebee"><stop offset="50%" stop-color="#FFFFFF"/><stop offset="50%" stop-color="#FFD900"/></linearGradient></defs><circle cx="12" cy="12" r="10" fill="url(#bumblebee)" stroke="currentColor" stroke-width="1" opacity="0.8"/></svg>',
		coffee:
			'<svg class="w-5 h-5" viewBox="0 0 24 24" style="pointer-events: none;"><defs><linearGradient id="coffee"><stop offset="50%" stop-color="#20161F"/><stop offset="50%" stop-color="#DB924B"/></linearGradient></defs><circle cx="12" cy="12" r="10" fill="url(#coffee)" stroke="currentColor" stroke-width="1" opacity="0.8"/></svg>',
		cupcake:
			'<svg class="w-5 h-5" viewBox="0 0 24 24" style="pointer-events: none;"><defs><linearGradient id="cupcake"><stop offset="50%" stop-color="#FAF7F5"/><stop offset="50%" stop-color="#65C3C8"/></linearGradient></defs><circle cx="12" cy="12" r="10" fill="url(#cupcake)" stroke="currentColor" stroke-width="1" opacity="0.8"/></svg>',
		halloween:
			'<svg class="w-5 h-5" viewBox="0 0 24 24" style="pointer-events: none;"><defs><linearGradient id="halloween"><stop offset="50%" stop-color="#212121"/><stop offset="50%" stop-color="#FF8F00"/></linearGradient></defs><circle cx="12" cy="12" r="10" fill="url(#halloween)" stroke="currentColor" stroke-width="1" opacity="0.8"/></svg>',
		garden:
			'<svg class="w-5 h-5" viewBox="0 0 24 24" style="pointer-events: none;"><defs><linearGradient id="garden"><stop offset="50%" stop-color="#E9E7E7"/><stop offset="50%" stop-color="#FE0075"/></linearGradient></defs><circle cx="12" cy="12" r="10" fill="url(#garden)" stroke="currentColor" stroke-width="1" opacity="0.8"/></svg>',
		luxury:
			'<svg class="w-5 h-5" viewBox="0 0 24 24" style="pointer-events: none;"><defs><linearGradient id="luxury"><stop offset="50%" stop-color="#09090B"/><stop offset="50%" stop-color="#DCA54C"/></linearGradient></defs><circle cx="12" cy="12" r="10" fill="url(#luxury)" stroke="currentColor" stroke-width="1" opacity="0.8"/></svg>',
		night:
			'<svg class="w-5 h-5" viewBox="0 0 24 24" style="pointer-events: none;"><defs><linearGradient id="night"><stop offset="50%" stop-color="#0F172A"/><stop offset="50%" stop-color="#38BDF8"/></linearGradient></defs><circle cx="12" cy="12" r="10" fill="url(#night)" stroke="currentColor" stroke-width="1" opacity="0.8"/></svg>',
		synthwave:
			'<svg class="w-5 h-5" viewBox="0 0 24 24" style="pointer-events: none;"><defs><linearGradient id="synthwave"><stop offset="50%" stop-color="#1A103D"/><stop offset="50%" stop-color="#E779C1"/></linearGradient></defs><circle cx="12" cy="12" r="10" fill="url(#synthwave)" stroke="currentColor" stroke-width="1" opacity="0.8"/></svg>',
		valentine:
			'<svg class="w-5 h-5" viewBox="0 0 24 24" style="pointer-events: none;"><defs><linearGradient id="valentine"><stop offset="50%" stop-color="#FAE7F4"/><stop offset="50%" stop-color="#E96D7B"/></linearGradient></defs><circle cx="12" cy="12" r="10" fill="url(#valentine)" stroke="currentColor" stroke-width="1" opacity="0.8"/></svg>',
		winter:
			'<svg class="w-5 h-5" viewBox="0 0 24 24" style="pointer-events: none;"><defs><linearGradient id="winter"><stop offset="50%" stop-color="#FFFFFF"/><stop offset="50%" stop-color="#0069FF"/></linearGradient></defs><circle cx="12" cy="12" r="10" fill="url(#winter)" stroke="currentColor" stroke-width="1" opacity="0.8"/></svg>'
	};

	function handleThemeClick() {
		console.log('🎨 [ThemeSwitcher] handleThemeClick CALLED', { showPopup, currentTheme });
		showPopup = !showPopup;
		if (showPopup) {
			popupOpenTimestamp = Date.now();
			onPopupOpen(); // Notify parent to close other popups
		}
		console.log('🎨 [ThemeSwitcher] popup toggled', { showPopup });
	}

	async function selectTheme(theme: string) {
		console.log('🎨 [ThemeSwitcher] selectTheme CALLED', { theme, currentTheme });
		// 🔍 SEARCH: "theme-switcher-select" - user clicked a theme
		showPopup = false;
		await logEx(`[ThemeSwitcher] Theme changed: ${theme}`, 'log');

		// Apply theme to document immediately
		document.documentElement.setAttribute('data-theme', theme);
		document.body.setAttribute('data-theme', theme);
		console.log('🎨 [ThemeSwitcher] DOM attributes set', { theme });

		// Force a style recalculation
		document.documentElement.offsetHeight;

		// 🔍 SEARCH: "theme-switcher-persist" - ThemeSwitcher owns canonical theme persistence
		// Intent: persist theme before parent notifications so reload cannot lose a visually-applied theme.
		try {
			await updateTheme(theme);
		} catch (err) {
			throw err;
		}

		// Call the parent callback as notification only
		console.log('🎨 [ThemeSwitcher] Calling onThemeChange callback', {
			theme,
			hasCallback: typeof onThemeChange === 'function'
		});
		try {
			await onThemeChange(theme);
		} catch (err) {
			// ignore callback errors
		}
		console.log('🎨 [ThemeSwitcher] onThemeChange callback completed');
	}

	let popupRef: HTMLDivElement | null = $state(null);
	let buttonRef: HTMLButtonElement | null = null;
	const fallbackIcon =
		'<svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /></svg>';

	// Type guard for theme iteration
	const typedThemes = $derived(themes);

	// Reactive statement to ensure theme is always applied when currentTheme changes
	$effect(() => {
		if (currentTheme) {
			document.documentElement.setAttribute('data-theme', currentTheme);
			document.body.setAttribute('data-theme', currentTheme);
		}
	});
	// Close popup only on outside click
	onMount(() => {
		// Apply the current theme immediately on mount
		if (currentTheme) {
			document.documentElement.setAttribute('data-theme', currentTheme);
			document.body.setAttribute('data-theme', currentTheme);
			console.log('[THEME] 🎨 ✓');
		}

		function handleDocumentClick(e: MouseEvent) {
			// Skip if popup isn't open
			if (!showPopup) return;

			// Ignore clicks within 100ms of opening (prevents immediate close)
			if (Date.now() - popupOpenTimestamp < 100) {
				console.log('🎨 [ThemeSwitcher] Within 100ms of open, skipping');
				return;
			}

			const target = e.target as Node;
			// Don't close if clicking the button or popup
			const isInButton = buttonRef?.contains(target);
			const isInPopup = popupRef?.contains(target);
			console.log('🎨 [ThemeSwitcher] Contains check', {
				isInButton,
				isInPopup,
				buttonRef: !!buttonRef,
				popupRef: !!popupRef
			});

			if (isInButton || isInPopup) {
				console.log('🎨 [ThemeSwitcher] Click inside, NOT closing');
				return;
			}
			console.log('🎨 [ThemeSwitcher] Click outside, closing popup');
			showPopup = false;
		}

		function handleKeydown(e: KeyboardEvent) {
			if (e.key === 'Escape' && showPopup) {
				console.log('🎨 [ThemeSwitcher] Esc pressed, closing popup');
				showPopup = false;
			}
		}

		document.addEventListener('click', handleDocumentClick);
		document.addEventListener('keydown', handleKeydown);
		return () => {
			document.removeEventListener('click', handleDocumentClick);
			document.removeEventListener('keydown', handleKeydown);
		};
	});
</script>

<div class="relative inline-block">
	<button
		bind:this={buttonRef}
		class="btn btn-ghost btn-sm flex items-center gap-2 border border-base-300 rounded-full p-1"
		aria-label="Change theme"
		onclick={(e) => { e.stopPropagation();
			console.log('🎨 [ThemeSwitcher] Button clicked!', { event: e, currentTheme, showPopup });
			handleThemeClick();
		}}
		style="color: var(--primary); background: var(--b1);"
	>
		{@html themeIcons[currentTheme] || fallbackIcon}
	</button>
	{#if showPopup}
		{console.log('🎨 [ThemeSwitcher] Rendering popup', { showPopup })}
		<div
			class="absolute right-0 bottom-full mb-2 z-[93] bg-base-100 border border-base-300 rounded-box shadow-lg w-max min-w-[180px] p-2 flex flex-col items-start"
			bind:this={popupRef}
		>
			<ul class="menu p-0 w-full">
				{#each typedThemes as theme (theme)}
					<li>
						<button
							class="flex items-center gap-2 w-full px-2 py-1 text-sm hover:bg-base-200 min-h-0 h-7 {currentTheme ===
							theme
								? 'bg-primary/20 text-primary'
								: ''}"
							onclick={(e) => {
								console.log('🎨 [ThemeSwitcher] Theme item clicked', { theme, event: e });
								selectTheme(theme);
							}}
						>
							<span>{@html themeIcons[theme] || fallbackIcon}</span>
							<span class="flex-1 text-left">{theme.charAt(0).toUpperCase() + theme.slice(1)}</span>
							{#if currentTheme === theme}
								<svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"
									><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" /></svg
								>
							{/if}
						</button>
					</li>
				{/each}
			</ul>
		</div>
	{/if}
</div>

<style>
	/* Theme switcher styles handled by component classes */
</style>

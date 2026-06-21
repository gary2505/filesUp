<script lang="ts">
	import { _, locale, setLang } from '$lib/features/languages/i18n';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';

	const log = createDebugLogger('LanguageSwitcher');
	const SCOPE = 'ui' as const;
	log.debug(SCOPE, 'init', 'Component loading');

	let showLangDropdown = $state(false);
	let dropdownRef: HTMLDivElement;

	const languages = [
		{ code: 'en', label: 'English', flag: '🇺🇸' },
		{ code: 'ar', label: 'العربية', flag: '🇸🇦' },
		{ code: 'zh', label: '中文', flag: '🇨🇳' },
		{ code: 'ja', label: '日本語', flag: '🇯🇵' },
		{ code: 'fr', label: 'Français', flag: '🇫🇷' },
		{ code: 'es', label: 'Español', flag: '🇪🇸' },
		{ code: 'ru', label: 'Русский', flag: '🇷🇺' }
	];

	let currentLang = $derived($locale);
	let currentLangObj = $derived(languages.find((l) => l.code === currentLang) || languages[0]);

	// 🔍 SEARCH: "language switcher await setLang" - ensure UI selection follows canonical settings-backed language update path.
	// CRITICAL for next agent:
	// 1) Keep language persistence delegated to i18n.setLang() (settings.ts-backed).
	// 2) Awaiting avoids stale UI races during rapid language toggles.
	async function selectLang(code: string) {
		log.debug(SCOPE, 'select', 'Language selected', { code });
		await setLang(code);
		showLangDropdown = false;
	}

	function toggleDropdown() {
		showLangDropdown = !showLangDropdown;
		log.debug(SCOPE, 'dropdown', 'Dropdown toggled', { showLangDropdown });
	}

	function handleClickOutside(event: MouseEvent) {
		if (dropdownRef && !dropdownRef.contains(event.target as Node)) {
			log.debug(SCOPE, 'dropdown', 'Click outside detected, closing dropdown');
			showLangDropdown = false;
		}
	}

	$effect(() => {
		if (showLangDropdown) {
			log.debug(SCOPE, 'dropdown', 'Adding click outside listener');
			document.addEventListener('click', handleClickOutside);
		} else {
			log.debug(SCOPE, 'dropdown', 'Removing click outside listener');
			document.removeEventListener('click', handleClickOutside);
		}
	});

	// Cleanup on component destroy
	import { onDestroy } from 'svelte';
	onDestroy(() => {
		console.log('[LanguageSwitcher] Component destroying, cleaning up listeners');
		document.removeEventListener('click', handleClickOutside);
	});
</script>

<div class="relative inline-block" bind:this={dropdownRef}>
	<button class="btn btn-sm btn-ghost" aria-label="Language" onclick={toggleDropdown}>
		<span style="font-size:1.2em;">{currentLangObj.flag}</span>
	</button>
	{#if showLangDropdown}
		<ul
			class="absolute z-10 mt-2 p-2 bg-base-200 rounded shadow border border-base-content/10 min-w-[120px] right-0"
		>
			{#each languages as lang}
				<li>
					<button
						class="btn btn-xs btn-ghost w-full flex items-center gap-2 justify-start"
						onclick={() => selectLang(lang.code)}
					>
						<span>{lang.flag}</span> <span>{lang.label}</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>

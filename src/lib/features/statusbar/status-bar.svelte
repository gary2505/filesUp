<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { statusBarContext, statusBarFormatters } from '$lib/features/statusbar/statusbar.store';
	import StatusBarSection from './status-bar-section.svelte';
	import StatusBarProgress from './status-bar-progress.svelte';
	import ClipboardIndicator from './clipboard-indicator.svelte';
	import CompareStatusBar from '$lib/features/compare/CompareStatusBar.svelte';
	import {
		averagedMetrics,
		enableSystemMetrics,
		disableSystemMetrics
	} from '$lib/system/operations/system-metrics';
	import {
		appSettings,
		defaultSettings,
		currentTheme
	} from '$lib/features/settings/settings-store';
	import { openPathInP2 } from './open-path-in-P2';
	import ThemeSwitcher from '$lib/features/theme/theme-switcher.svelte';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { llog } from '$lib/system/logging/llog';

	// Import i18n
	import { _, locale } from 'svelte-i18n';
	import { setLang, getAvailableLanguages } from '$lib/features/languages/i18n';
	import { navigatorStore } from '$lib/P3/Preview/stores/navigator-overlay.store';

	const log = createDebugLogger('StatusBar');
	const SCOPE = 'ui' as const;

	// Navigator indicator state
	let navigatorState = $state({ visible: false, pinned: false });
	const unsubNav = navigatorStore.subscribe((v) => (navigatorState = v));
	onDestroy(() => unsubNav());

	// Theme management
	const daisyuiThemes = [
		'light',
		'dark',
		'aqua',
		'bumblebee',
		'coffee',
		'cupcake',
		'halloween',
		'garden',
		'luxury',
		'night',
		'synthwave',
		'valentine',
		'winter'
	];

	console.log('🎨 [StatusBar] Theme management initialized', {
		daisyuiThemes,
		currentTheme: $currentTheme
	});

	// Language switcher management
	let showLanguagePopup = $state(false);
	let langPopupRef: HTMLDivElement | null = $state(null);
	let langButtonRef: HTMLButtonElement | null = null;

	const availableLanguages = getAvailableLanguages();
	let currentLocale = $derived($locale);
	let currentLanguage = $derived(
		availableLanguages.find((l) => l.code === currentLocale) || availableLanguages[0]
	);

	// Reload modal state
	let showReloadModal = $state(false);

	async function selectLanguage(langCode: string) {
		console.log('🌐 [StatusBar] selectLanguage CALLED', { langCode });
		showLanguagePopup = false;
		await setLang(langCode);
		console.log('🌐 [StatusBar] selectLanguage DONE', { langCode });
		// Show reload modal after language change
		showReloadModal = true;
	}

	function reloadApp() {
		window.location.reload();
	}

	function dismissReloadModal() {
		showReloadModal = false;
	}

	// Reference to ThemeSwitcher component to close its popup
	let themeSwitcherRef: { closePopup: () => void } | null = $state(null);

	function toggleLanguagePopup(event: MouseEvent) {
		console.log('🌐 [StatusBar] toggleLanguagePopup CALLED', {
			currentState: showLanguagePopup,
			event: event.type,
			target: (event.target as HTMLElement)?.tagName,
			langButtonRef: !!langButtonRef
		});
		event.stopPropagation();
		showLanguagePopup = !showLanguagePopup;
		// Close theme popup when opening language popup
		if (showLanguagePopup && themeSwitcherRef) {
			themeSwitcherRef.closePopup();
		}
		console.log('🌐 [StatusBar] toggleLanguagePopup RESULT', { showLanguagePopup });
	}

	// Called when theme popup opens - close language popup
	function handleThemePopupOpen() {
		showLanguagePopup = false;
	}

	function handleClickOutside(event: MouseEvent) {
		console.log('🌐 [StatusBar] handleClickOutside CALLED', {
			showLanguagePopup,
			target: (event.target as HTMLElement)?.tagName,
			targetClasses: (event.target as HTMLElement)?.className,
			langButtonRef: !!langButtonRef,
			langPopupRef: !!langPopupRef
		});
		if (!showLanguagePopup) {
			console.log('🌐 [StatusBar] handleClickOutside - popup not open, skipping');
			return;
		}
		const target = event.target as Node;
		// Don't close if clicking the button or popup
		const isInButton = langButtonRef?.contains(target);
		const isInPopup = langPopupRef?.contains(target);
		console.log('🌐 [StatusBar] handleClickOutside - contains check', { isInButton, isInPopup });
		if (isInButton || isInPopup) {
			console.log('🌐 [StatusBar] handleClickOutside - click inside, NOT closing');
			return;
		}
		console.log('🌐 [StatusBar] handleClickOutside - click outside, CLOSING popup');
		showLanguagePopup = false;
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && showLanguagePopup) {
			console.log('🌐 [StatusBar] Esc pressed, closing language popup');
			showLanguagePopup = false;
		}
	}

	// Add language popup listeners once on component mount
	onMount(() => {
		console.log('🌐 [StatusBar] onMount - adding click/keydown listeners');
		document.addEventListener('click', handleClickOutside);
		document.addEventListener('keydown', handleKeydown);
		return () => {
			console.log('🌐 [StatusBar] onDestroy - removing click/keydown listeners');
			document.removeEventListener('click', handleClickOutside);
			document.removeEventListener('keydown', handleKeydown);
		};
	});

	async function handleThemeChange(theme: string) {
		// 🔍 SEARCH: "statusbar-theme-notify" - ThemeSwitcher now persists theme before notifying parent
		// Intent: keep parent callback side-effect-light so theme saving has one owner and no duplicate writes.
		console.log('🎨 [StatusBar] handleThemeChange CALLED', { theme, currentTheme: $currentTheme });
		log.debug(SCOPE, 'theme.change', 'StatusBar theme change', { theme });

		document.documentElement.setAttribute('data-theme', theme);
		document.body.setAttribute('data-theme', theme);
		console.log('🎨 [StatusBar] DOM theme attributes set', { theme });

		console.log('🎨 [StatusBar] Theme notification completed', { theme });
		log.debug(SCOPE, 'theme.save', 'Theme already persisted by ThemeSwitcher', { theme });
	}

	// ✅ DEBUG: Track statusbar context changes
	let statusBarUpdates = 0;
	$effect(() => {
		if ($statusBarContext.currentPath) {
			console.log('🔍 [StatusBar] statusBarContext.currentPath:', $statusBarContext.currentPath, {
				currentPanel: $statusBarContext.currentPanel,
				tabType: $statusBarContext.tabType,
				updateCount: ++statusBarUpdates
			});
		}
	});

	// Subscribe to the status bar context
	let context = $derived($statusBarContext);

	// Debug: Track theme changes
	$effect(() => {
		console.log('🎨 [StatusBar] currentTheme reactive update:', $currentTheme);
	});

	// Derive display text from context
	let contextText = $derived(getContextText(context.tabType));
	let selectionText = $derived(statusBarFormatters.formatSelection(
		context.selectionCount,
		context.totalItems,
		context.selectedSize,
		context.selectionDetails,
		context.visibleItems
	));
	let pathText = $derived(statusBarFormatters.formatPath(context.currentPath));

	// Extract disk letter from current path (e.g., "C:\" or "D:\")
	let diskLetter = $derived(extractDiskLetter(context.currentPath));

	function extractDiskLetter(path: string): string {
		if (!path || path === 'This PC') return '';
		// Match drive letter pattern like "C:\" or "D:"
		const match = path.match(/^([A-Za-z]:)[\\/]?/);
		return match ? match[1] + '\\' : '';
	}

	function getContextText(layoutType: string): string {
		switch (layoutType) {
			case 'explorer':
				return 'Explorer';
			case 'transfer':
				return 'Transfer';
			case 'fileDiff':
				return 'File Diff';
			case 'services':
				return 'Services';
			default:
				return 'Ready';
		}
	}

	// System metrics settings + subscriptions
	const defaultSystemSettings = defaultSettings.system;
	let showSystemMetrics = $state(defaultSystemSettings.showStatusBarMetrics);
	let diskWarn = $state(defaultSystemSettings.diskWarnThresholdPercent);
	let cpuWarn = $state(defaultSystemSettings.cpuWarnThresholdPercent);
	let ramWarn = $state(defaultSystemSettings.ramWarnThresholdPercent);

	let currentSystemSettings = $derived($appSettings?.system ?? defaultSystemSettings);
	$effect(() => {
		showSystemMetrics =
			currentSystemSettings.showStatusBarMetrics ?? defaultSystemSettings.showStatusBarMetrics;
		diskWarn =
			currentSystemSettings.diskWarnThresholdPercent ??
			defaultSystemSettings.diskWarnThresholdPercent;
		cpuWarn =
			currentSystemSettings.cpuWarnThresholdPercent ??
			defaultSystemSettings.cpuWarnThresholdPercent;
		ramWarn =
			currentSystemSettings.ramWarnThresholdPercent ??
			defaultSystemSettings.ramWarnThresholdPercent;

		if (showSystemMetrics) {
			enableSystemMetrics();
		} else {
			disableSystemMetrics();
		}
	});

	let metrics = $derived($averagedMetrics);
	const CPU_DANGER = 95;
	const RAM_DANGER = 95;
	let cpuOver = $derived(metrics ? metrics.cpuAvg >= cpuWarn && metrics.cpuAvg < CPU_DANGER : false);
	let cpuDanger = $derived(metrics ? metrics.cpuAvg >= CPU_DANGER : false);
	let ramOver = $derived(metrics ? metrics.ramPercent >= ramWarn && metrics.ramPercent < RAM_DANGER : false);
	let ramDanger = $derived(metrics ? metrics.ramPercent >= RAM_DANGER : false);
	let diskOver = $derived(metrics?.disk ? metrics.disk.used_percent >= diskWarn : false);
	let cpuDisplay = $derived(metrics ? metrics.cpuAvg.toFixed(0) : '--');
	let ramDisplay = $derived(metrics ? metrics.ramPercent.toFixed(0) : '--');

	let lastMetricsSignature: string | null = null;
	$effect(() => {
		const signature = metrics
			? `${metrics.cpuAvg.toFixed(2)}-${metrics.ramPercent.toFixed(2)}-${metrics.disk ? metrics.disk.used_percent.toFixed(2) : 'none'}`
			: 'empty';
		if (signature !== lastMetricsSignature) {
			lastMetricsSignature = signature;
			console.debug('[StatusBar] Metrics updated', {
				signature,
				metrics,
				cpuDisplay,
				ramDisplay,
				cpuOver,
				ramOver,
				diskOver
			});
		}
	});

	let systemTooltip = $derived(metrics
		? `CPU avg: ${metrics.cpuAvg.toFixed(1)}% | RAM: ${metrics.ramPercent.toFixed(1)}%${metrics.disk ? ` | Disk: ${metrics.disk.used_percent.toFixed(1)}% (${metrics.disk.mount_point})` : ''}`
		: 'System metrics: awaiting data');

	function handleDiskClick() {
		if (!metrics?.disk) return;
		openPathInP2(metrics.disk.mount_point);
	}

	onDestroy(() => {
		disableSystemMetrics();
		document.removeEventListener('click', handleClickOutside);
		document.removeEventListener('keydown', handleKeydown);
	});
</script>

<div class="status-bar" role="status" aria-live="polite">
	<!-- Left Section: Context Information -->
	<div class="status-left">
		<StatusBarSection text={contextText} icon="📁" tooltip="Current tab mode" />

		<div class="status-separator"></div>

		<StatusBarSection
			text={diskLetter}
			icon="�"
			tooltip={context.currentPath || 'No folder selected'}
		/>

		<div class="status-separator"></div>

		<StatusBarSection
			text={selectionText}
			tooltip={context.selectionCount > 0
				? `${context.selectionCount} of ${context.totalItems} items selected`
				: `${context.totalItems} total items`}
		/>
		<div class="status-separator"></div>

		<CompareStatusBar />	</div>

	<!-- Center Section: Operation Status -->
	<div class="status-center">
		{#if context.operation}
			<StatusBarProgress
				text={context.operation.text}
				value={context.operation.progress}
				indeterminate={context.operation.indeterminate}
				showPercentage={!context.operation.indeterminate}
			/>
		{:else if context.message && context.message !== 'Ready'}
			<span
				class="status-message-pill text-xs px-2 py-0.5 rounded font-medium"
				class:bg-warning={context.messageType === 'warning'}
				class:text-warning-content={context.messageType === 'warning'}
				class:bg-error={context.messageType === 'error'}
				class:text-error-content={context.messageType === 'error'}
				class:bg-success={context.messageType === 'success'}
				class:text-success-content={context.messageType === 'success'}
			>{context.message}</span>
		{/if}
	</div>

	<!-- Right Section: Quick Info -->
	<div class="status-right">
		<!-- 🔍 SEARCH: "navigator status chip" - shows when minimap is active in P3 preview -->
		{#if navigatorState.visible || navigatorState.pinned}
			<span
				class="text-xs px-2 py-0.5 rounded-full border cursor-default select-none {navigatorState.pinned ? 'bg-primary text-primary-content border-primary' : 'bg-base-200 border-base-300 text-base-content/70'}"
				title="Navigator minimap {navigatorState.pinned ? '(pinned)' : '(auto)'} — press M to toggle"
			>
				🗺️ Nav
			</span>
		{/if}
		<ClipboardIndicator />

		<!-- Language Switcher -->
		<div class="relative inline-block">
			<button
				bind:this={langButtonRef}
				class="btn btn-ghost btn-sm flex items-center gap-1 border border-base-300 rounded-full px-2"
				aria-label="Change language"
				onclick={(e) => { e.stopPropagation();
					console.log('🌐 [StatusBar] Language BUTTON clicked!', {
						target: e.target,
						showLanguagePopup
					});
					toggleLanguagePopup(e);
				}}
				style="color: var(--primary); background: var(--b1);"
			>
				<span class="text-base">🌐</span>
				<span class="text-xs">{currentLanguage?.flag || '🇺🇸'}</span>
			</button>
			{#if showLanguagePopup}
				{console.log('🌐 [StatusBar] Rendering language popup', { showLanguagePopup })}
				<div
					bind:this={langPopupRef}
					class="absolute right-0 bottom-full mb-2 z-[93] bg-base-100 border border-base-300 rounded-box shadow-lg w-max min-w-[180px] p-2 flex flex-col items-start"
				>
					<ul class="menu p-0 w-full">
						{#each availableLanguages as lang (lang.code)}
							<li>
								<button
									class="flex items-center gap-2 w-full px-2 py-1 text-sm hover:bg-base-200 min-h-0 h-7 {currentLocale ===
									lang.code
										? 'bg-primary/20 text-primary'
										: ''}"
									onclick={() => selectLanguage(lang.code)}
								>
									<span class="text-base">{lang.flag}</span>
									<span class="flex-1 text-left">{lang.name}</span>
									{#if currentLocale === lang.code}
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

		<!-- Theme Switcher - Debug -->
		{#if true}
			<div class="theme-switcher-wrapper">
				{console.log('🎨 [StatusBar] Rendering ThemeSwitcher', {
					currentTheme: $currentTheme,
					daisyuiThemes
				})}
				<ThemeSwitcher
					bind:this={themeSwitcherRef}
					themes={daisyuiThemes}
					currentTheme={$currentTheme}
					onThemeChange={handleThemeChange}
					onPopupOpen={handleThemePopupOpen}
				/>
			</div>
		{:else}
			<span style="color: red;">ThemeSwitcher Hidden</span>
		{/if}

		{#if showSystemMetrics}
			<div class="system-metrics" role="region" aria-label="System metrics">
				<div class="metrics-content tooltip tooltip-top" data-tip={systemTooltip}>
					<span class="metric">
						<span>CPU</span>
						<span class={`metric-value ${cpuDanger ? 'metric-value-danger' : cpuOver ? 'metric-value-alert' : ''}`}>{cpuDisplay}%</span>
					</span>

					<span class="metric-separator">|</span>

					<span class="metric">
						<span>RAM</span>
						<span class={`metric-value ${ramDanger ? 'metric-value-danger' : ramOver ? 'metric-value-alert' : ''}`}>{ramDisplay}%</span>
					</span>

					{#if diskOver && metrics?.disk}
						<span class="metric-separator">|</span>
						<button class="metric disk-alert" onclick={handleDiskClick} type="button">
							<span class="metric-icon">⚠</span>
							Disk {metrics.disk.used_percent.toFixed(0)}% ({metrics.disk.mount_point})
						</button>
					{/if}
				</div>
			</div>
		{/if}
	</div>
</div>

<!-- Reload Modal -->
{#if showReloadModal}
	<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions -->
	<div
		class="modal-overlay"
		onclick={dismissReloadModal}
		onkeydown={(e) => e.key === 'Escape' && dismissReloadModal()}
		role="dialog"
		aria-modal="true"
		tabindex="-1"
	>
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div class="modal-box" role="document" onclick={(e) => { e.stopPropagation();}}>
			<h3 class="modal-title">🌐 Language Changed</h3>
			<p class="modal-text">Please reload the app to fully apply the language change.</p>
			<div class="modal-actions">
				<button class="btn btn-ghost btn-sm" onclick={dismissReloadModal}>Later</button>
				<button class="btn btn-primary btn-sm" onclick={reloadApp}>Reload Now</button>
			</div>
		</div>
	</div>
{/if}

<style>
	.status-bar {
		display: flex;
		align-items: center;
		width: 100%;
		height: 24px;
		background: oklch(var(--b2));
		border-top: 1px solid oklch(var(--bc) / 0.2);
		font-size: 12px;
		color: oklch(var(--bc) / 0.8);
		user-select: text;
		z-index: 42;
		overflow: visible; /* Allow popups to overflow above status bar */
		box-sizing: border-box;
	}

	.status-left {
		display: flex;
		align-items: center;
		flex-shrink: 0;
		min-width: 0;
	}

	.status-center {
		display: flex;
		align-items: center;
		justify-content: center;
		flex: 1;
		min-width: 0;
		padding: 0 16px;
	}

	.status-right {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-shrink: 0;
		min-width: auto;
		position: relative; /* For popup positioning */
		overflow: visible; /* Allow popup to overflow */
		padding-right: 0.5rem;
	}

	.theme-switcher-wrapper {
		display: flex;
		align-items: center;
		height: 24px;
		position: relative; /* For popup positioning */
		overflow: visible; /* Allow popup to overflow */
	}

	.theme-switcher-wrapper :global(.btn) {
		height: 20px;
		min-height: 20px;
		padding: 2px 6px;
	}

	.system-metrics {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 11px;
		line-height: 1.1;
		color: inherit;
		padding: 0.25rem 0.5rem;
		border-radius: 4px;
	}

	.metric {
		display: inline-flex;
		align-items: center;
		gap: 0.2rem;
		transition: color 0.2s ease;
	}

	.metric-icon {
		font-size: 10px;
		line-height: 1;
	}

	.metric-value {
		display: inline-flex;
		align-items: center;
		margin-left: 0.2rem;
		transition: color 0.2s ease;
	}

	.metric-value-alert {
		color: oklch(var(--wa));
		font-weight: 600;
	}

	.metric-value-danger {
		color: oklch(var(--er));
		font-weight: 600;
	}

	.metric-separator {
		opacity: 0.6;
	}

	.disk-alert {
		border: none;
		background: none;
		padding: 0;
		cursor: pointer;
	}

	.disk-alert:hover {
		text-decoration: underline;
	}

	.status-separator {
		width: 1px;
		height: 16px;
		background-color: oklch(var(--bc) / 0.2);
		margin: 0 4px;
	}

	/* Responsive design */
	@media (max-width: 768px) {
		.status-center {
			display: none;
		}

		.status-right {
			margin-left: auto;
		}
	}

	@media (max-width: 480px) {
		.status-separator {
			display: none;
		}

		.status-right :global(.status-section) {
			padding: 0 4px;
		}
	}

	/* Reload Modal Styles */
	.modal-overlay {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		bottom: 0;
		background: rgba(0, 0, 0, 0.5);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 80;
	}

	.modal-box {
		background: oklch(var(--b1));
		border: 1px solid oklch(var(--bc) / 0.2);
		border-radius: 12px;
		padding: 24px;
		max-width: 400px;
		box-shadow: 0 10px 40px rgba(0, 0, 0, 0.3);
	}

	.modal-title {
		font-size: 18px;
		font-weight: 600;
		margin: 0 0 12px 0;
		color: oklch(var(--bc));
	}

	.modal-text {
		font-size: 14px;
		color: oklch(var(--bc) / 0.8);
		margin: 0 0 20px 0;
	}

	.modal-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>

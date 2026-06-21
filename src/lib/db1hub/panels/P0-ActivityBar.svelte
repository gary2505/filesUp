<!--
FILE: src/lib/db1hub/panels/P0-ActivityBar.svelte
PURPOSE: Narrow icon strip (48px) — pack/section switcher. Keyboard: Ctrl+1..Ctrl+8
-->
<script lang="ts">
	import type { PackId } from '../types/db1hub.types';

	interface Props {
		activePack?: PackId;
		onPackChange?: (pack: PackId) => void;
	}

	let { activePack = 'dashboard', onPackChange }: Props = $props();

	// 🔍 SEARCH: P0 activity bar pack list
	const packs: { id: PackId; icon: string; label: string; shortcut: string }[] = [
		{ id: 'dashboard',    icon: '⊞',  label: 'Dashboard',    shortcut: 'Ctrl+1' },
		{ id: 'query-lab',    icon: '▶',  label: 'Query Lab',    shortcut: 'Ctrl+2' },
		{ id: 'schema',       icon: '⬡',  label: 'Schema',       shortcut: 'Ctrl+3' },
		{ id: 'infra-monitor',icon: '⬡',  label: 'Infra Monitor',shortcut: 'Ctrl+4' },
		{ id: 'migration',    icon: '⇄',  label: 'Migration',    shortcut: 'Ctrl+5' },
		{ id: 'cluster',      icon: '◉',  label: 'Cluster',      shortcut: 'Ctrl+6' },
		{ id: 'ai-panel',     icon: '✦',  label: 'AI Agent',     shortcut: 'Ctrl+7' },
		{ id: 'settings',     icon: '⚙',  label: 'Settings',     shortcut: 'Ctrl+8' },
	];

	function select(id: PackId) {
		onPackChange?.(id);
	}
</script>

<nav class="dbhub-p0 flex flex-col items-center gap-1 py-2 bg-base-200 border-r border-base-300"
     style="width:48px; min-width:48px;">
	{#each packs as pack}
		<button
			class="p0-btn w-10 h-10 flex items-center justify-center rounded-lg text-lg
				{activePack === pack.id ? 'bg-primary text-primary-content' : 'hover:bg-base-300 text-base-content/60'}"
			title="{pack.label} ({pack.shortcut})"
			onclick={() => select(pack.id)}
			aria-label={pack.label}
		>
			{pack.icon}
		</button>
	{/each}
</nav>

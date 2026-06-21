<script lang="ts">
	let { text = '', icon = '', tooltip = '', align = 'left', width = 'auto', onclick }: {
		text?: string;
		icon?: string;
		tooltip?: string;
		align?: 'left' | 'center' | 'right';
		width?: string;
		onclick?: () => void;
	} = $props();

	function handleClick() {
		// Completely disabled to prevent any popups
		return;
	}
</script>

<div
	class="status-section"
	class:align-left={align === 'left'}
	class:align-center={align === 'center'}
	class:align-right={align === 'right'}
	style="width: {width};"
	title={tooltip}
	role="status"
>
	{#if icon}
		<span class="status-icon">{icon}</span>
	{/if}
	<span class="status-text">{text}</span>
</div>

<style>
	.status-section {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 0 8px;
		font-size: 12px;
		color: oklch(var(--bc) / 0.8);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.align-left {
		justify-content: flex-start;
	}

	.align-center {
		justify-content: center;
	}

	.align-right {
		justify-content: flex-end;
	}

	.status-icon {
		flex-shrink: 0;
	}

	.status-text {
		overflow: hidden;
		text-overflow: ellipsis;
	}
</style>

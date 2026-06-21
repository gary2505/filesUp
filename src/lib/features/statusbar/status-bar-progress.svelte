<script lang="ts">
	let { value = 0, text = '', showPercentage = true, indeterminate = false, size = 'sm' }: {
		value?: number;
		text?: string;
		showPercentage?: boolean;
		indeterminate?: boolean;
		size?: 'sm' | 'md';
	} = $props();
</script>

<div class="status-progress">
	{#if text}
		<span class="progress-text">{text}</span>
	{/if}

	<div class="progress-container">
		<div
			class="progress-bar"
			class:progress-sm={size === 'sm'}
			class:progress-md={size === 'md'}
			class:indeterminate
		>
			<div
				class="progress-fill"
				style="width: {indeterminate ? '100%' : Math.min(Math.max(value, 0), 100)}%"
			></div>
		</div>

		{#if showPercentage && !indeterminate}
			<span class="progress-percentage">{Math.round(value)}%</span>
		{/if}
	</div>
</div>

<style>
	.status-progress {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 12px;
		color: oklch(var(--bc) / 0.8);
	}

	.progress-container {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.progress-text {
		white-space: nowrap;
	}

	.progress-percentage {
		font-size: 11px;
		min-width: 30px;
		text-align: right;
	}

	.progress-bar {
		background-color: oklch(var(--b3));
		border-radius: 2px;
		overflow: hidden;
		position: relative;
	}

	.progress-bar.progress-sm {
		width: 80px;
		height: 4px;
	}

	.progress-bar.progress-md {
		width: 120px;
		height: 6px;
	}

	.progress-fill {
		height: 100%;
		background-color: oklch(var(--p));
		transition: width 300ms ease;
		border-radius: inherit;
	}

	.progress-bar.indeterminate .progress-fill {
		animation: indeterminate 1.5s infinite linear;
		background: linear-gradient(90deg, transparent 0%, oklch(var(--p)) 50%, transparent 100%);
		width: 30% !important;
	}

	@keyframes indeterminate {
		0% {
			transform: translateX(-100%);
		}
		100% {
			transform: translateX(400%);
		}
	}
</style>

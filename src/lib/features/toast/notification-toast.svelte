<script lang="ts">
		import type { ToastNotification } from '$lib/shared/core-types';

	let { notifications = [], onclose }: {
		notifications?: ToastNotification[];
		onclose?: (detail: { index: number }) => void;
	} = $props();

	function removeNotification(index: number): void {
		notifications = notifications.filter((_, i) => i !== index);
		onclose?.({ index });
	}

	function alertClass(type: ToastNotification['type']): string {
		switch (type) {
			case 'success':
				return 'alert-success';
			case 'error':
				return 'alert-error';
			case 'warning':
				return 'alert-warning';
			default:
				return 'alert-info';
		}
	}

	function shouldPulse(type: ToastNotification['type']): boolean {
		return type === 'error' || type === 'warning';
	}

	// Auto-remove notifications after 5 seconds
	function autoRemove(index: number): void {
		setTimeout(() => {
			removeNotification(index);
		}, 5000);
	}

	// Watch for new notifications and auto-remove them
	$effect(() => {
		notifications.forEach((_, index: number) => {
			autoRemove(index);
		});
	});
</script>

<div class="notification-container fixed top-4 right-4 z-50 space-y-2">
	{#each notifications as notification, index}
		<div
			class={`alert shadow-lg max-w-sm ${alertClass(notification.type)}`}
			class:animate-pulse={shouldPulse(notification.type)}
		>
			<div class="flex items-start">
				<svg class="w-5 h-5 mr-2 flex-shrink-0" fill="currentColor" viewBox="0 0 24 24">
					{#if notification.type === 'success'}
						<path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
					{:else if notification.type === 'error'}
						<path d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
					{:else if notification.type === 'warning'}
						<path
							d="M12 9v4m0 4h.01M4.93 19h14.14c1.54 0 2.5-1.67 1.73-3L13.73 4c-.77-1.33-2.69-1.33-3.46 0L3.2 16c-.77 1.33.19 3 1.73 3z"
						/>
					{:else}
						<path d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
					{/if}
				</svg>

				<div class="flex-1">
					<div class="text-sm font-medium" style="white-space: pre-wrap;">
						{notification.message}
					</div>
				</div>

				<button
					class="btn btn-sm btn-ghost btn-circle ml-2"
					onclick={() => removeNotification(index)}
					aria-label="Close notification"
				>
					<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M6 18L18 6M6 6l12 12"
						/>
					</svg>
				</button>
			</div>
		</div>
	{/each}
</div>

<style>
	.notification-container {
		pointer-events: none;
	}

	.alert {
		pointer-events: all;
		animation: slideIn 0.3s ease-out;
	}

	@keyframes slideIn {
		from {
			transform: translateX(100%);
			opacity: 0;
		}
		to {
			transform: translateX(0);
			opacity: 1;
		}
	}
</style>

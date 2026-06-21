<!--
FILE: src/lib/db1hub/panels/P4-AIPanel.svelte
PURPOSE: AI Agent panel. Two states: collapsed (48px icon strip) and expanded (full chat).
         Default: collapsed. Ctrl+Shift+A to toggle.
-->
<script lang="ts">
	// 🔍 SEARCH: P4 AI panel chat messages send
	import { chatMessages, aiThinking, sendAIMessage, clearChat } from '../stores/ai-chat.store';
	import { DB_DRIVER_PROMPTS } from '../ai/ai-orchestrator.service';
	import { activeConnection } from '../stores/connection.store';
	import { tick } from 'svelte';

	interface Props {
		open?: boolean;
		onToggle?: () => void;
		width?: number;
	}

	let { open = false, onToggle, width = 320 }: Props = $props();

	let inputText       = $state('');
	let messagesEl: HTMLDivElement | undefined = $state();
	let showPromptInfo  = $state(false);

	let conn         = $derived($activeConnection);
	let driver       = $derived(conn?.driver?.toLowerCase() ?? '');
	let driverPrompt = $derived(DB_DRIVER_PROMPTS[driver] ?? '');

	async function handleSend() {
		const text = inputText.trim();
		if (!text) return;
		inputText = '';
		await sendAIMessage(text);
		await tick();
		messagesEl?.scrollTo({ top: messagesEl.scrollHeight, behavior: 'smooth' });
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			handleSend();
		}
	}
</script>

{#if open}
	<!-- Expanded state -->
	<aside
		class="dbhub-p4 flex flex-col h-full bg-base-200 border-l border-base-300 overflow-hidden"
		style="width:{width}px; min-width:{width}px;"
	>
		<!-- Header -->
		<div class="flex items-center justify-between px-3 py-2 border-b border-base-300 flex-shrink-0">
			<span class="text-sm font-semibold flex items-center gap-1.5">✦ AI Agent</span>
			<div class="flex items-center gap-1">
				{#if driverPrompt}
					<button
						class="btn btn-ghost btn-xs opacity-50 hover:opacity-100 {showPromptInfo ? 'btn-active' : ''}"
						onclick={() => (showPromptInfo = !showPromptInfo)}
						title="View active DB prompt"
						aria-label="View active DB prompt"
					>
						<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
					</button>
				{/if}
				<button class="btn btn-ghost btn-xs opacity-40 hover:opacity-80" onclick={clearChat} title="Clear chat" aria-label="Clear chat">🗑</button>
				<button class="btn btn-ghost btn-xs" onclick={onToggle} aria-label="Collapse AI panel">✕</button>
			</div>
		</div>

		<!-- 🔍 SEARCH: "P4 driver prompt viewer" — read-only inline panel -->
		{#if showPromptInfo && driverPrompt}
			<div class="border-b border-base-300 bg-base-200/60 flex flex-col shrink-0 max-h-52">
				<div class="flex items-center justify-between px-3 py-1.5 shrink-0">
					<span class="text-xs font-semibold opacity-60">Active prompt · {driver}</span>
					<button class="btn btn-ghost btn-xs px-1 opacity-50 hover:opacity-100" onclick={() => (showPromptInfo = false)} aria-label="Close">
						<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
					</button>
				</div>
				<div class="overflow-y-auto px-3 pb-2">
					<pre class="text-[10px] opacity-70 whitespace-pre-wrap leading-relaxed font-sans">{driverPrompt}</pre>
				</div>
			</div>
		{/if}

		<!-- Messages -->
		<div bind:this={messagesEl} class="flex-1 overflow-y-auto p-3 flex flex-col gap-3">
			{#each $chatMessages as msg (msg.id)}
				<div class="flex flex-col gap-0.5 {msg.role === 'user' ? 'items-end' : 'items-start'}">
					<div
						class="max-w-[90%] rounded-xl px-3 py-2 text-xs whitespace-pre-wrap break-words
							{msg.role === 'user'
								? 'bg-primary text-primary-content rounded-br-none'
								: 'bg-base-100 text-base-content border border-base-300 rounded-bl-none'}"
					>{msg.content}</div>
					<span class="text-[10px] opacity-30">
						{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
					</span>
				</div>
			{/each}

			{#if $aiThinking}
				<div class="flex items-start">
					<div class="bg-base-100 border border-base-300 rounded-xl rounded-bl-none px-3 py-2 text-xs flex items-center gap-1.5 text-base-content/50">
						<span class="loading loading-dots loading-xs"></span> Thinking…
					</div>
				</div>
			{/if}
		</div>

		<!-- Input -->
		<div class="p-2 border-t border-base-300 flex-shrink-0">
			<div class="flex gap-1">
				<textarea
					bind:value={inputText}
					onkeydown={handleKeydown}
					rows="2"
					placeholder="Ask AI… (Enter to send, Shift+Enter for newline)"
					class="textarea textarea-sm flex-1 bg-base-100 resize-none text-xs"
					aria-label="AI input"
					disabled={$aiThinking}
				></textarea>
				<button
					class="btn btn-primary btn-sm self-end"
					onclick={handleSend}
					disabled={$aiThinking || !inputText.trim()}
					aria-label="Send"
				>▶</button>
			</div>
		</div>
	</aside>
{:else}
	<!-- Collapsed state — 48px strip with hint -->
	<aside
		class="dbhub-p4-collapsed flex flex-col items-center py-2 gap-2 bg-base-200 border-l border-base-300"
		style="width:48px; min-width:48px;"
	>
		<button
			class="w-10 h-10 flex items-center justify-center rounded-lg hover:bg-base-300 text-lg"
			onclick={onToggle}
			title="Open AI Agent (Ctrl+Shift+A)"
			aria-label="Open AI Agent"
		>✦</button>
	</aside>
{/if}

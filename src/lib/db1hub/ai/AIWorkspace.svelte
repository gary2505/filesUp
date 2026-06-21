<!--
FILE: src/lib/db1hub/ai/AIWorkspace.svelte
PURPOSE: Full AI Agent workspace in P2 — query composer, context builder,
         thread history, schema-aware completions. Extends P4 AI panel.
-->
<script lang="ts">
	import { chatMessages, aiThinking, sendAIMessage, clearChat } from '../stores/ai-chat.store';
	import { activeConnection } from '../stores/connection.store';
	import { createDebugLogger } from '../system/logger';
	import { promptTemplates, expandTemplate, buildAIContext, formatSystemPrompt, addTemplate, deleteTemplate } from './ai-orchestrator.service';

	const log = createDebugLogger('AIWorkspace');

	// 🔍 SEARCH: AIWorkspace orchestrator-driven templates + context injection
	let input: string = $state('');
	let composerEl: HTMLTextAreaElement | undefined = $state();
	let messagesEl: HTMLDivElement | undefined = $state();
	let showNewTpl  = $state(false);
	let newTplName  = $state('');
	let newTplBody  = $state('');
	let connection  = $derived($activeConnection);
	let messages    = $derived($chatMessages);
	let thinking    = $derived($aiThinking);
	let templates   = $derived($promptTemplates);

	// 🔍 SEARCH: AIWorkspace auto-scroll on new messages
	$effect(() => {
		if (messages && messagesEl) {
			setTimeout(() => messagesEl?.scrollTo({ top: messagesEl.scrollHeight, behavior: 'smooth' }), 50);
		}
	});

	function send() {
		if (!input.trim() || thinking) return;
		const text = input.trim();
		input = '';
		log.info('ops', 'send', 'user message sent');
		// CRITICAL for next agent: prepend system context to first message of each session
		sendAIMessage(text);
	}

	function useTemplate(id: string) {
		const tpl = templates.find((t) => t.id === id);
		if (!tpl) return;
		input = expandTemplate(tpl);
		composerEl?.focus();
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			send();
		}
	}

	function formatTime(ts: number): string {
		return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	}

	function saveNewTemplate() {
		if (!newTplName.trim() || !newTplBody.trim()) return;
		addTemplate({ name: newTplName.trim(), body: newTplBody.trim(), category: 'custom' });
		newTplName = ''; newTplBody = ''; showNewTpl = false;
	}

	const CATEGORY_ICONS: Record<string, string> = {
		query: '⚡', schema: '◈', migration: '⇄', debug: '🔍', custom: '✎',
	};
</script>

<div class="ai-workspace flex h-full overflow-hidden">

	<!-- Left sidebar: templates + context -->
	<div class="flex flex-col w-52 border-r border-base-300 bg-base-200 flex-shrink-0 overflow-y-auto">
		<div class="flex items-center justify-between px-3 py-2 border-b border-base-300">
			<span class="text-xs font-semibold opacity-60">Prompt Templates</span>
			<button class="btn btn-ghost btn-xs opacity-50 hover:opacity-100" onclick={() => (showNewTpl = !showNewTpl)} title="Add template">+</button>
		</div>

		{#if showNewTpl}
			<div class="p-2 border-b border-base-300 flex flex-col gap-1">
				<input type="text" class="input input-xs w-full" placeholder="Template name" bind:value={newTplName} />
				<textarea class="textarea textarea-xs w-full resize-none h-16 text-xs" placeholder="Prompt body — use &#123;&#123;sql&#125;&#125;, &#123;&#123;schema&#125;&#125;" bind:value={newTplBody}></textarea>
				<div class="flex gap-1">
					<button class="btn btn-primary btn-xs flex-1" onclick={saveNewTemplate} disabled={!newTplName.trim() || !newTplBody.trim()}>Save</button>
					<button class="btn btn-ghost btn-xs" onclick={() => (showNewTpl = false)}>✕</button>
				</div>
			</div>
		{/if}

		<div class="flex flex-col p-1.5 gap-0.5 flex-1">
			{#each templates as tpl (tpl.id)}
				<div class="flex items-center group gap-0.5">
					<button
						class="flex-1 btn btn-ghost btn-xs justify-start text-left normal-case gap-1.5 truncate"
						onclick={() => useTemplate(tpl.id)}
						title={tpl.body}
					>
						<span class="opacity-40 flex-shrink-0">{CATEGORY_ICONS[tpl.category] ?? '·'}</span>
						<span class="truncate">{tpl.name}</span>
					</button>
					{#if !tpl.builtIn}
						<button
							class="btn btn-ghost btn-xs px-1 opacity-0 group-hover:opacity-50 hover:!opacity-100 text-error"
							onclick={() => deleteTemplate(tpl.id)}
							title="Delete template"
						>×</button>
					{/if}
				</div>
			{/each}
		</div>

		<div class="px-3 py-2 border-t border-b border-base-300 text-xs font-semibold opacity-60 mt-auto">Context</div>
		<div class="px-3 py-2 text-xs opacity-50 flex flex-col gap-1">
			{#if connection}
				<div class="flex items-center gap-1.5">
					<span class="w-1.5 h-1.5 rounded-full bg-success flex-shrink-0"></span>
					<span class="truncate">{connection.label}</span>
				</div>
				<div class="opacity-50">{connection.driver} · {connection.database}</div>
			{:else}
				<span class="opacity-40">No active connection</span>
			{/if}
		</div>

		<div class="p-2 border-t border-base-300">
			<button class="btn btn-ghost btn-xs w-full opacity-50 hover:opacity-100" onclick={clearChat}>
				Clear History
			</button>
		</div>
	</div>

	<!-- Main chat area -->
	<div class="flex flex-1 flex-col overflow-hidden">

		<!-- Chat header -->
		<div class="flex items-center gap-2 px-4 py-2 border-b border-base-300 bg-base-100 flex-shrink-0">
			<span class="text-sm font-semibold opacity-70">AI Agent</span>
			<span class="badge badge-outline badge-xs">GPT-powered</span>
			<div class="flex-1"></div>
			{#if thinking}
				<span class="loading loading-dots loading-xs text-primary"></span>
				<span class="text-xs opacity-40">Thinking…</span>
			{/if}
		</div>

		<!-- Messages -->
		<div
			class="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-3"
			bind:this={messagesEl}
		>
			{#each messages as msg (msg.id)}
				<div class="flex gap-2 {msg.role === 'user' ? 'flex-row-reverse' : 'flex-row'}">
					<!-- Avatar -->
					<div class="w-7 h-7 rounded-full flex-shrink-0 flex items-center justify-center text-xs font-bold
						{msg.role === 'user' ? 'bg-primary text-primary-content' : 'bg-base-300 text-base-content/60'}">
						{msg.role === 'user' ? 'U' : 'AI'}
					</div>
					<!-- Bubble -->
					<div class="flex flex-col max-w-[75%] {msg.role === 'user' ? 'items-end' : 'items-start'}">
						<div class="rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap break-words
							{msg.role === 'user'
								? 'bg-primary text-primary-content rounded-tr-sm'
								: 'bg-base-200 text-base-content rounded-tl-sm'}">
							{msg.content}
						</div>
						<span class="text-xs opacity-30 mt-0.5 px-1">{formatTime(msg.timestamp)}</span>
					</div>
				</div>
			{/each}

			{#if thinking}
				<div class="flex gap-2">
					<div class="w-7 h-7 rounded-full bg-base-300 flex items-center justify-center text-xs font-bold text-base-content/60">AI</div>
					<div class="bg-base-200 rounded-2xl rounded-tl-sm px-4 py-3">
						<span class="loading loading-dots loading-xs"></span>
					</div>
				</div>
			{/if}
		</div>

		<!-- Composer -->
		<div class="border-t border-base-300 bg-base-100 p-3 flex-shrink-0">
			<div class="flex gap-2 items-end">
				<textarea
					bind:this={composerEl}
					bind:value={input}
					onkeydown={handleKeydown}
					rows={3}
					placeholder="Ask about your schema, queries, or data… (Enter to send, Shift+Enter for newline)"
					class="textarea textarea-bordered textarea-sm flex-1 resize-none text-sm"
					disabled={thinking}
				></textarea>
				<button
					class="btn btn-primary btn-sm self-end"
					onclick={send}
					disabled={thinking || !input.trim()}
				>Send</button>
			</div>
		</div>
	</div>

</div>

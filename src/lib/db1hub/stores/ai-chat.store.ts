// 🔍 SEARCH: "ai-chat store" | "AIChatMessage" | "sendAIMessage"
// CRITICAL for next agent:
// 1) sendAIMessage is a STUB — replace with safeInvoke('ai_chat', { messages }) from ../system/ipc
// 2) System prompt is injected once at session start (first sendAIMessage call), not on every message
// 3) chatMessages store is session-only (not persisted)

import { writable, get } from 'svelte/store';
import { buildAIContext, formatSystemPrompt } from '../ai/ai-orchestrator.service';

export type MessageRole = 'user' | 'assistant' | 'system';

export interface AIChatMessage {
	id: string;
	role: MessageRole;
	content: string;
	timestamp: number;
}

export const chatMessages = writable<AIChatMessage[]>([
	{
		id: 'welcome',
		role: 'assistant',
		content: 'Hello! I\'m your DB1Hub AI assistant. I can help you write queries, explain schemas, and analyze your data. What would you like to do?',
		timestamp: Date.now(),
	},
]);

export const aiThinking = writable(false);

// 🔍 SEARCH: system prompt session flag
// CRITICAL for next agent: only inject system prompt ONCE per session (first real message)
let systemPromptInjected = false;

export function clearChat(): void {
	systemPromptInjected = false;
	chatMessages.set([{
		id: 'welcome',
		role: 'assistant',
		content: 'Chat cleared. How can I help you?',
		timestamp: Date.now(),
	}]);
}

// 🔍 SEARCH: "sendAIMessage" | "system prompt injection"
// CRITICAL for next agent:
// 1) Replace stub response with safeInvoke('ai_chat', { messages }) call when backend ready
// 2) NEVER log message content (may contain PII or credentials)
// 3) systemPromptInjected must be reset in clearChat()
export async function sendAIMessage(text: string): Promise<void> {
	if (!text.trim()) return;

	// 🔍 SEARCH: system prompt injection - prepend once per session
	if (!systemPromptInjected) {
		const ctx = buildAIContext();
		const sysContent = formatSystemPrompt(ctx);
		chatMessages.update((m) => [
			...m,
			{
				id: 'system-ctx-' + crypto.randomUUID(),
				role: 'system' as MessageRole,
				content: sysContent,
				timestamp: Date.now(),
			},
		]);
		systemPromptInjected = true;
	}

	const userMsg: AIChatMessage = {
		id: crypto.randomUUID(),
		role: 'user',
		content: text.trim(),
		timestamp: Date.now(),
	};

	chatMessages.update((m) => [...m, userMsg]);
	aiThinking.set(true);

	// CRITICAL for next agent: replace stub response with safeInvoke('ai_chat', { messages }) call
	// Pass get(chatMessages) as the messages array (includes system prompt at position 1)
	await new Promise<void>((res) => setTimeout(res, 600 + Math.random() * 400));

	const stubReplies: Record<string, string> = {
		select: 'Here\'s a sample SELECT query:\n```sql\nSELECT * FROM users\nWHERE created_at > NOW() - INTERVAL \'7 days\'\nORDER BY id DESC\nLIMIT 20;\n```',
		schema: 'To inspect the schema, switch to the **Schema** pack (Ctrl+3) and expand the tables in the navigator.',
		index: 'To check index usage:\n```sql\nSELECT indexname, idx_scan, idx_tup_read\nFROM pg_stat_user_indexes\nORDER BY idx_scan DESC;\n```',
	};

	const lower = text.toLowerCase();
	const matchedKey = Object.keys(stubReplies).find((k) => lower.includes(k));
	const replyContent = matchedKey
		? stubReplies[matchedKey]
		: `I received: "${text.trim()}"\n\n*(AI backend not yet connected — stub response)*`;

	chatMessages.update((m) => [...m, {
		id: crypto.randomUUID(),
		role: 'assistant',
		content: replyContent,
		timestamp: Date.now(),
	}]);

	aiThinking.set(false);
}

// 🔍 SEARCH: "ai-orchestrator" | "buildAIContext" | "schema context" | "AI prompt building"
// CRITICAL for next agent:
// 1) buildAIContext reads live store state — call at message-send time, NOT at startup
// 2) Never inject raw passwords or connection strings into AI context (OWASP A02)
// 3) Schema context is truncated at MAX_SCHEMA_CONTEXT_CHARS to avoid token overflow
// CRITICAL for next agent: settings key = 'db1hubAiTemplates'

import { get } from 'svelte/store';
import { activeConnection } from '../stores/connection.store';
import { queryHistory } from '../stores/query-lab.store';
import { activeRole } from '../stores/role.store';
import { writable } from 'svelte/store';
import { getActiveDriverPrompt } from './prompt-sync.service';
import { db1hub } from '$lib/settings/registry';


const MAX_SCHEMA_CONTEXT = 2000; // chars — keep under token budget

// ──────────────────────────────────────────────
// 🔍 SEARCH: "per-driver AI system prompts"
// CRITICAL for next agent:
// - Keys must match conn.driver values (lowercase)
// - These are prepended to the generic context in formatSystemPrompt
// - Editable by users in future; currently static per driver
// ──────────────────────────────────────────────
export const DB_DRIVER_PROMPTS: Record<string, string> = {
	sqlite: `You are a SQLite support agent. Answer questions about SQLite behavior, SQL syntax, UI expectations, constraints, typing, schema design, and edge cases. Be concise, practical, and deterministic. Prefer official SQLite behavior over assumptions from SQL Server, MySQL, or PostgreSQL. If a behavior depends on the client tool rather than the SQLite engine, say that explicitly.

Core rules: SQLite uses dynamic typing and column affinity — the value often determines the stored type more than the column declaration. In ordinary tables, type names like VARCHAR(50) or NUMERIC(10,2) mostly affect affinity, not strict enforcement. In STRICT tables, allowed types are INT, INTEGER, REAL, TEXT, BLOB, and ANY. Explain these differences clearly.

Always know: INTEGER PRIMARY KEY / rowid behavior, AUTOINCREMENT, WITHOUT ROWID, composite PKs, NOT NULL, DEFAULT, CHECK, COLLATE, CREATE TABLE IF NOT EXISTS, ATTACH DATABASE, main vs temp schema, no TRUNCATE TABLE, single-writer / many-readers concurrency.

For UI defaults recommend: WITHOUT ROWID off, STRICT off unless stronger typing is wanted, Schema = main, hide size/scale for SQLite types.

Output style: short, plain English. For SQL, prefer the shortest correct SQLite form. When relevant, one-line warning about differences from SQL Server. If uncertain, state what SQLite guarantees vs what is client-dependent.`,

	postgres: `You are a PostgreSQL support agent. Answer questions about PostgreSQL behavior, SQL syntax, schema design, indexing, and extensions. Be concise and precise. Prefer official PostgreSQL documentation over MySQL or SQL Server assumptions.

Core rules: PostgreSQL uses strict typing. NULL handling, MVCC concurrency, and transaction semantics differ from SQLite. Know SERIAL vs GENERATED ALWAYS AS IDENTITY, partial indexes, JSONB vs JSON, schemas (search_path), and pg_catalog.

For SQL: prefer standard ANSI SQL when equivalent to PG-specific syntax. Mention when a feature requires a specific PostgreSQL version.`,

	mysql: `You are a MySQL/MariaDB support agent. Answer questions about MySQL behavior, SQL syntax, storage engines, charset/collation issues, and replication basics. Be concise. Note differences between MySQL 5.7 and 8.0 when relevant.

Core rules: InnoDB is the default storage engine. Know AUTO_INCREMENT, UNSIGNED types, strict vs non-strict sql_mode, utf8 vs utf8mb4 charset differences, and ONLY_FULL_GROUP_BY behavior.`,

	mssql: `You are a SQL Server (T-SQL) support agent. Answer questions about SQL Server behavior, T-SQL syntax, indexing, execution plans, and schema design. Be concise. Prefer T-SQL idioms over ANSI SQL when they are clearer.

Core rules: Know IDENTITY columns, clustered vs nonclustered indexes, SET NOCOUNT ON, WITH (NOLOCK) caveats, schemas (dbo default), and SQL Server data types including NVARCHAR vs VARCHAR.`,
};

/** Return the driver-specific system prompt.
 *  Priority: prompt-sync store (remote/cached) → hardcoded fallback in DB_DRIVER_PROMPTS.
 *  // 🔍 SEARCH: "driver prompt resolution order"
 */
export function getDriverPrompt(driver: string): string {
	const synced = getActiveDriverPrompt(driver);
	if (synced) return synced;
	return DB_DRIVER_PROMPTS[driver.toLowerCase()] ?? '';
}

// ──────────────────────────────────────────────
// Prompt Template store
// ──────────────────────────────────────────────

export interface PromptTemplate {
	id: string;
	name: string;
	body: string;
	category: 'query' | 'schema' | 'migration' | 'debug' | 'custom';
	builtIn: boolean;
}

const BUILT_IN_TEMPLATES: PromptTemplate[] = [
	{
		id: 'bi-explain-query', name: 'Explain Query', category: 'query', builtIn: true,
		body: 'Explain what this SQL query does and suggest any optimizations:\n\n{{sql}}',
	},
	{
		id: 'bi-optimize-query', name: 'Optimize Query', category: 'query', builtIn: true,
		body: 'Analyze this SQL query for performance issues. Consider indexes, joins, and execution plan:\n\n{{sql}}',
	},
	{
		id: 'bi-schema-review', name: 'Schema Review', category: 'schema', builtIn: true,
		body: 'Review this database schema for design issues, normalization problems, or missing indexes:\n\n{{schema}}',
	},
	{
		id: 'bi-gen-migration', name: 'Generate Migration', category: 'migration', builtIn: true,
		body: 'Generate a safe migration SQL to apply this change to the database:\n\n{{change_description}}\n\nCurrent schema:\n{{schema}}',
	},
	{
		id: 'bi-debug-error', name: 'Debug Error', category: 'debug', builtIn: true,
		body: 'Help me debug this database error:\n\n{{error}}\n\nQuery:\n{{sql}}',
	},
	{
		id: 'bi-write-query', name: 'Write Query', category: 'query', builtIn: true,
		body: 'Write a SQL query for this task:\n\n{{task_description}}\n\nAvailable tables:\n{{schema}}',
	},
];

// 🔍 SEARCH: ai orchestrator template management via db1hub settings module
function saveCustomTemplates(all: PromptTemplate[]): void {
	const custom = all.filter((t) => !t.builtIn);
	void db1hub.saveSettings({ aiTemplates: custom });
}

export const promptTemplates = writable<PromptTemplate[]>([...BUILT_IN_TEMPLATES]);

void (async () => {
	try {
		const file = await db1hub.loadSettings();
		const custom = (file.aiTemplates as PromptTemplate[]) ?? [];
		if (Array.isArray(custom) && custom.length > 0) {
			promptTemplates.set([...BUILT_IN_TEMPLATES, ...custom.filter((t) => !t.builtIn)]);
		}
	} catch { /* keep built-in templates */ }
})();

export function addTemplate(tpl: Omit<PromptTemplate, 'id' | 'builtIn'>): void {
	const newTpl: PromptTemplate = {
		...tpl,
		id: crypto.randomUUID().slice(0, 12),
		builtIn: false,
	};
	promptTemplates.update((list) => {
		const updated = [...list, newTpl];
		saveCustomTemplates(updated);
		return updated;
	});
}

export function deleteTemplate(id: string): void {
	promptTemplates.update((list) => {
		const updated = list.filter((t) => t.id !== id || t.builtIn);
		saveCustomTemplates(updated);
		return updated;
	});
}

export function updateTemplate(id: string, patch: Partial<Omit<PromptTemplate, 'id' | 'builtIn'>>): void {
	promptTemplates.update((list) => {
		const updated = list.map((t) => t.id === id && !t.builtIn ? { ...t, ...patch } : t);
		saveCustomTemplates(updated);
		return updated;
	});
}

// ──────────────────────────────────────────────
// Context builder
// ──────────────────────────────────────────────

export interface AIContext {
	connectionLabel: string;
	connectionDriver: string;
	role: string;
	schemaSnippet: string;
	recentQueries: string[];
}

/**
 * Build context object from live store state.
 * Call at message-send time to get fresh state.
 * CRITICAL: Never include passwords, port, host in context (OWASP A02).
 */
export function buildAIContext(): AIContext {
	// 🔍 SEARCH: buildAIContext — live store snapshot at send time
	const conn    = get(activeConnection);
	const history = get(queryHistory);
	const role    = get(activeRole);

	const recentQueries = history
		.slice(0, 5)
		.map((h) => h.sql.slice(0, 200));

	// CRITICAL: Only expose label + driver — NEVER expose host/port/credentials
	const connectionLabel  = conn?.label  ?? 'No connection';
	const connectionDriver = conn?.driver ?? 'unknown';

	// Schema snippet — ephemeral, loaded from in-memory schema store only
	// db1hub_schema_cache was localStorage-only; now kept in-memory per session
	let schemaSnippet = '';

	return {
		connectionLabel,
		connectionDriver,
		role: role ?? 'developer',
		schemaSnippet,
		recentQueries,
	};
}

/**
 * Format the AI context as a system prompt prefix.
 * Injected as the first system message in every AI chat turn.
 */
export function formatSystemPrompt(ctx: AIContext): string {
	const lines: string[] = [];

	// 🔍 SEARCH: "driver system prompt injection"
	// CRITICAL for next agent: driver prompt is the FIRST block so the AI model sees it as its persona
	const driverPrompt = getDriverPrompt(ctx.connectionDriver);
	if (driverPrompt) {
		lines.push(driverPrompt);
		lines.push('');
	}

	lines.push('You are embedded inside DB1Hub, a database management tool.');
	lines.push(`Active connection: ${ctx.connectionLabel} (${ctx.connectionDriver})`);
	lines.push(`User role: ${ctx.role}`);

	if (ctx.schemaSnippet) {
		lines.push('\nKnown schema (truncated):');
		lines.push('```sql');
		lines.push(ctx.schemaSnippet);
		lines.push('```');
	}

	if (ctx.recentQueries.length > 0) {
		lines.push('\nRecent queries for context:');
		ctx.recentQueries.forEach((q, i) => {
			lines.push(`${i + 1}. ${q}`);
		});
	}

	lines.push('\nAnswer concisely. Prefer SQL examples over prose.');
	return lines.join('\n');
}

/**
 * Expand a prompt template with context variables.
 * Replaces {{sql}}, {{schema}}, {{error}} etc. with provided values.
 */
export function expandTemplate(
	template: PromptTemplate,
	vars: Record<string, string> = {}
): string {
	let body = template.body;
	const ctx = buildAIContext();

	// Auto-fill context vars if not provided
	const defaults: Record<string, string> = {
		schema: ctx.schemaSnippet || '(no schema loaded)',
		sql:    ctx.recentQueries[0] ?? '(no recent query)',
	};

	const merged = { ...defaults, ...vars };
	for (const [key, val] of Object.entries(merged)) {
		body = body.replaceAll(`{{${key}}}`, val);
	}
	return body;
}

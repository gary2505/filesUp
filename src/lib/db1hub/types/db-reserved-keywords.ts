// 🔍 SEARCH: "reserved keywords" | "identifier quoting" | "quoteIdentifier"
// CRITICAL for next agent:
// 1) initKeywords() must be called once on app startup (DbHubShell onMount)
// 2) quoteIdentifier() never throws — falls back to double-quote for unknown driver
// 3) autoCorrectIdentifiers() is applied only to SQL sent to backend — never mutates textarea
// 4) isReservedKeyword() is case-insensitive — normalises to UPPERCASE
// 5) MSSQL uses [brackets], MySQL uses `backticks`, SQLite/Postgres use "double-quotes"

// ── Quote characters per driver ────────────────────────────────────────────────────────────────
const QUOTE_OPEN: Record<string, string> = {
	sqlite:   '"',
	postgres: '"',
	mysql:    '`',
	mssql:    '[',
};
const QUOTE_CLOSE: Record<string, string> = {
	sqlite:   '"',
	postgres: '"',
	mysql:    '`',
	mssql:    ']',
};

// ── Module-level cache ──────────────────────────────────────────────────────────────────────────
const keywordSets = new Map<string, Set<string>>();

// ── Loader ─────────────────────────────────────────────────────────────────────────────────────
/**
 * Fetch all 4 keyword lists in parallel from static/reserved-keywords/{driver}.json.
 * Safe to call multiple times — only fetches if not already cached.
 */
export async function initKeywords(): Promise<void> {
	const drivers = ['sqlite', 'postgres', 'mysql', 'mssql'];
	await Promise.all(
		drivers.map(async (d) => {
			if (keywordSets.has(d)) return;
			try {
				const res = await fetch(`/reserved-keywords/${d}.json`);
				if (!res.ok) return;
				const data: { keywords: string[] } = await res.json();
				keywordSets.set(d, new Set(data.keywords.map((k) => k.toUpperCase())));
			} catch {
				// silent — will fall back to no-op quoting
			}
		})
	);
}

// ── Public API ─────────────────────────────────────────────────────────────────────────────────

/**
 * Returns true when `name` is a reserved keyword for the given driver.
 * Case-insensitive. Returns false if keyword list not yet loaded.
 */
export function isReservedKeyword(driver: string, name: string): boolean {
	return keywordSets.get(driver)?.has(name.toUpperCase()) ?? false;
}

/**
 * Wraps `name` in the correct identifier quotes for the driver.
 * - sqlite/postgres: "name" (inner double-quotes escaped as "")
 * - mysql: `name` (inner backticks escaped as ``)
 * - mssql: [name] ONLY when reserved keyword or name contains special chars;
 *          plain safe identifiers are returned unquoted (e.g. Company → Company).
 *          Falls back to always-bracket when keyword list not yet loaded.
 * - unknown driver: "name" fallback
 * Never throws.
 *
 * 🔍 SEARCH: "quoteIdentifier mssql conditional"
 * CRITICAL for next agent:
 * 1) For MSSQL DDL generation (CreateTablePanel), do NOT call this — use inline [${s}] directly
 *    so DDL always brackets regardless of keyword-load state
 * 2) For query editor helpers (qi, qs, autoCorrect), call this — it implements the T-SQL rule
 * 3) A safe identifier is /^[A-Za-z_][A-Za-z0-9_]*$/ — no spaces, hyphens, dots etc.
 *    Special-char names are ALWAYS bracketed even if not reserved
 */
export function quoteIdentifier(driver: string, name: string): string {
	const open  = QUOTE_OPEN[driver]  ?? '"';
	const close = QUOTE_CLOSE[driver] ?? '"';
	// 🔍 SEARCH: "mssql bracket-only-reserved" — official T-SQL rule: bracket only reserved keywords
	// CRITICAL for next agent:
	// 1) Only skip brackets when: keywords list IS loaded + name NOT reserved + name is a safe bare identifier
	// 2) Special-char names (hyphens, spaces, dots) are ALWAYS bracketed — bare identifiers only skip when clean
	// 3) When keyword list not loaded yet: fall back to always-bracket (safe default for startup race)
	if (driver === 'mssql') {
		const kws = keywordSets.get('mssql');
		const isSafeId = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
		if (kws && isSafeId && !kws.has(name.toUpperCase())) {
			return name; // plain identifier, not reserved — no brackets needed
		}
	}
	// Escape any inner close-quote chars
	let escaped: string;
	if (driver === 'mssql') {
		escaped = name.replace(/]/g, ']]');
	} else if (driver === 'mysql') {
		escaped = name.replace(/`/g, '``');
	} else {
		escaped = name.replace(/"/g, '""');
	}
	return `${open}${escaped}${close}`;
}

// ── Auto-correct ────────────────────────────────────────────────────────────────────────────────

/**
 * Replaces bare reserved-word tokens that appear in identifier positions
 * (i.e., after CREATE TABLE, ALTER TABLE column names, or standalone SELECT column aliases)
 * with properly quoted equivalents.
 *
 * Rules:
 * - Applied only to SQL sent to backend — NOT to textarea content.
 * - Skips content inside string literals ('...') and comments (-- ... / * ... * /)
 * - Does NOT quote SQL syntax keywords (SELECT, FROM, WHERE, etc.) — only identifiers
 *   that happen to share a name with a reserved word.
 * - A token is considered an identifier position when it follows: TABLE, INTO, FROM, JOIN,
 *   UPDATE, VIEW, INDEX, ON (in CREATE INDEX), or is a column name in a column list.
 *
 * This is a best-effort pass — complex expressions may not be fully corrected.
 * Always quote identifiers by convention rather than relying on auto-correct.
 */
export function autoCorrectIdentifiers(driver: string, sql: string): string {
	if (!keywordSets.has(driver)) return sql;

	// Strip string literals and comments for safe tokenisation
	// We'll do a character-by-character pass to build a token stream
	const result: string[] = [];
	let i = 0;
	const len = sql.length;

	// State machine modes
	type Mode = 'normal' | 'single_quote' | 'line_comment' | 'block_comment' | 'dq_ident' | 'bracket_ident' | 'backtick_ident';
	let mode: Mode = 'normal';

	// Token accumulator for 'normal' mode
	let tokenBuf = '';

	// We track the last non-whitespace, non-comment token to detect identifier positions.
	// '(' and ',' cover column-definition lists: CREATE TABLE t (col1 TYPE, col2 TYPE).
	// CRITICAL for next agent:
	// 1) identKeywords drives "next token is an identifier" — add SQL keywords here that INTRODUCE names
	// 2) Do NOT add a !identKeywords.has(up) guard — tokens like `select` used as table names SHOULD be quoted
	// 3) '(' and ',' must stay in this set to handle column definition lists
	const identKeywords = new Set([
		'TABLE','INTO','FROM','JOIN','UPDATE','VIEW','INDEX','DATABASE','SCHEMA',
		'REFERENCES','ON','AS','TO','SET','COLUMN',
		'(', ',',
	]);

	// Flush the current normal-mode token buffer, potentially quoting it
	let prevToken = '';
	function flushToken() {
		if (!tokenBuf) return;
		const up = tokenBuf.toUpperCase();
		// Quote when: previous token indicates identifier position AND this token is a reserved word.
		// No !identKeywords.has(up) guard — a token like `select` used as a table name MUST be quoted.
		if (identKeywords.has(prevToken) && isReservedKeyword(driver, tokenBuf)) {
			result.push(quoteIdentifier(driver, tokenBuf));
		} else {
			result.push(tokenBuf);
		}
		if (!/^\s+$/.test(tokenBuf)) prevToken = up;
		tokenBuf = '';
	}

	while (i < len) {
		const ch = sql[i];
		const next = i + 1 < len ? sql[i + 1] : '';

		switch (mode) {
			case 'single_quote':
				result.push(ch);
				if (ch === "'" && next === "'") { result.push(next); i += 2; continue; }
				if (ch === "'") { mode = 'normal'; }
				i++; continue;

			case 'line_comment':
				result.push(ch);
				if (ch === '\n') { mode = 'normal'; }
				i++; continue;

			case 'block_comment':
				result.push(ch);
				if (ch === '*' && next === '/') { result.push(next); i += 2; mode = 'normal'; continue; }
				i++; continue;

			case 'dq_ident':
				result.push(ch);
				if (ch === '"' && next === '"') { result.push(next); i += 2; continue; }
				// CRITICAL for next agent: reset prevToken after quoted ident so trailing keywords
				// (e.g. ADD after "tablename") are not treated as identifier-position tokens
				if (ch === '"') { mode = 'normal'; prevToken = ''; }
				i++; continue;

			case 'bracket_ident':
				result.push(ch);
				if (ch === ']' && next === ']') { result.push(next); i += 2; continue; }
				if (ch === ']') { mode = 'normal'; prevToken = ''; }
				i++; continue;

			case 'backtick_ident':
				result.push(ch);
				if (ch === '`' && next === '`') { result.push(next); i += 2; continue; }
				if (ch === '`') { mode = 'normal'; prevToken = ''; }
				i++; continue;

			default: { // normal
				if (ch === "'" ) { flushToken(); result.push(ch); mode = 'single_quote'; i++; continue; }
				if (ch === '-' && next === '-') { flushToken(); result.push(ch); mode = 'line_comment'; i++; continue; }
				if (ch === '/' && next === '*') { flushToken(); result.push(ch); mode = 'block_comment'; i++; continue; }
				if (ch === '"') { flushToken(); result.push(ch); mode = 'dq_ident'; i++; continue; }
				if (ch === '[') { flushToken(); result.push(ch); mode = 'bracket_ident'; i++; continue; }
				if (ch === '`') { flushToken(); result.push(ch); mode = 'backtick_ident'; i++; continue; }

				// Word boundary (alphanumeric + underscore)
				if (/\w/.test(ch)) {
					tokenBuf += ch;
				} else {
					flushToken();
					result.push(ch);
					// Track prev token for punctuation that resets context
					if (/[,;()]/.test(ch)) prevToken = ch;
				}
				i++; continue;
			}
		}
	}
	flushToken();
	return result.join('');
}

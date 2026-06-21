<!--
FILE: src/lib/db1hub/connection-hub/ConnectSqliteModal.svelte
LINES: ≤250 target
USED BY: src/lib/db1hub/panels/P1-Navigator.svelte
PURPOSE: Dedicated SQLite connection modal with file-first workflow.
TRIGGER: Opened from navigator "SQLite" action.
EVENT FLOW: UI modal → validate path/options → add connection profile → optional ping/connect
FUNCTIONS: validateInput, buildProfile, connect, testConnection, closeWithGuard
CRITICAL:
- Title must remain exactly: "Connect to SQLite Database"
- This modal is SQLite-only and must always produce driver='sqlite'
- Database field stores file path for current DB1Hub profile shape
-->
<script lang="ts">
	// 🔍 SEARCH: "sqlite connection modal" | "connect sqlite database" - dedicated SQLite connect flow
	// CRITICAL for next agent:
	// 1) Keep title text exactly: "Connect to SQLite Database"
	// 2) driver must stay hardcoded to 'sqlite'
	// 3) DB1Hub profile currently stores SQLite file path in `database`
	import { addConnection, pingConnection, setActiveConnection, removeConnection } from './connection-hub.service';
	import { connections, activeConnection } from '../stores/connection.store';
	import { safeInvoke } from '../system/ipc';
	import type { ConnectionProfile } from '../types/db1hub.types';

	type Mode = 'open' | 'create';
	type SqliteDbType = 'sqlite3' | 'sqlcipher' | 'wxsqlite3';
	type TestStatus = 'idle' | 'testing' | 'ok' | 'fail';

	interface Props {
		onClose: () => void;
	}

	let { onClose }: Props = $props();

	let connectionName = $state('');
	let databaseFile = $state('');
	let mode: Mode = $state('open' as Mode);
	let openReadOnly = $state(true);
	let rememberConnection = $state(true);
	let dbType: SqliteDbType = $state('sqlite3' as SqliteDbType);
	let password = $state('');
	let showAdvanced = $state(false);
	let error = $state('');
	let dirty = $state(false);
	let testStatus: TestStatus = $state('idle');

	let needsPassword = $derived(dbType === 'sqlcipher' || dbType === 'wxsqlite3');
	// 🔍 SEARCH: "sqlite db type tooltip" | "sqlcipher tooltip" - contextual encryption guidance
	// CRITICAL for next agent:
	// 1) Keep SQLCipher and wxSQLite3 helper copy product-approved and exact
	// 2) Only show tooltip text for encrypted db types
	// 3) Do not display encryption hints for Auto-detect/SQLite 3
	let dbTypeTooltip = $derived.by(() => {
		if (dbType === 'sqlcipher') {
			return {
				title: 'SQLCipher tooltip',
				line1: 'A password-protected SQLite database.',
				line2: 'Choose this if your database asks for a password to open.',
			};
		}
		if (dbType === 'wxsqlite3') {
			return {
				title: 'wxSQLite3 tooltip',
				line1: 'Another type of password-protected SQLite database used by some apps.',
				line2: 'Try this if SQLCipher doesn\'t work.',
			};
		}
		return null;
	});

	function markDirty() {
		dirty = true;
		if (error) error = '';
		if (testStatus !== 'idle') testStatus = 'idle';
	}

	function normalizePath(input: string): string {
		return input.trim().replace(/\\+/g, '/');
	}

	function fileNameFromPath(path: string): string {
		const normalized = normalizePath(path);
		const parts = normalized.split('/').filter(Boolean);
		const file = parts[parts.length - 1] ?? 'sqlite-db';
		return file.replace(/\.(db|sqlite|sqlite3)$/i, '') || 'sqlite-db';
	}

	function isSqliteFile(path: string): boolean {
		return /\.(db|sqlite|sqlite3)$/i.test(path.trim());
	}

	function validateInput(): boolean {
		const path = normalizePath(databaseFile);
		if (!path) {
			error = 'Database file is required.';
			return false;
		}
		if (!isSqliteFile(path)) {
			error = 'File must end with .db, .sqlite, or .sqlite3';
			return false;
		}
		if (needsPassword && !password.trim()) {
			error = 'Password is required for selected database type.';
			return false;
		}
		return true;
	}

	// 🔍 SEARCH: "sqlite browse" | "pick_sqlite_database_path" - native OS picker for DB path
	// CRITICAL for next agent:
	// 1) keep this call through db1hub safeInvoke adapter (never raw invoke in db1hub)
	// 2) create mode uses save dialog; open mode uses open-file dialog (backend)
	// 3) selected path must update `databaseFile` and mark form dirty
	async function browseDatabaseFile() {
		error = '';
		const selected = await safeInvoke<string | null>(
			'pick_sqlite_database_path',
			{
				suggestedPath: databaseFile.trim() || null,
				createMode: mode === 'create',
			},
			() => null
		);

		const picked = (selected ?? '').trim();
		if (!picked) return;
		databaseFile = picked;
		markDirty();
	}

	function buildProfile(): Omit<ConnectionProfile, 'id' | 'status'> {
		const path = normalizePath(databaseFile);
		const label = connectionName.trim() || fileNameFromPath(path);
		return {
			label,
			driver: 'sqlite',
			host: mode === 'create' ? 'sqlite-create' : openReadOnly ? 'sqlite-readonly' : 'sqlite',
			port: 0,
			database: path,
		};
	}

	// 🔍 SEARCH: "sqlite connect action" | "remember connection" - connect and activate profile
	async function connect() {
		error = '';
		if (!validateInput()) return;

		const profile = buildProfile();

		if (rememberConnection) {
			const created = addConnection(profile);
			setActiveConnection(created.id);
		} else {
			const ephemeral: ConnectionProfile = {
				...profile,
				id: crypto.randomUUID(),
				status: 'disconnected',
			};
			connections.update((list) => [...list, ephemeral]);
			activeConnection.set(ephemeral);
		}

		onClose();
	}

	// 🔍 SEARCH: "sqlite test connection" - lightweight validation through existing ping flow
	async function testConnection() {
		error = '';
		if (!validateInput()) return;

		testStatus = 'testing';
		const tmp = addConnection(buildProfile());
		try {
			await pingConnection(tmp.id);
			testStatus = 'ok';
		} catch {
			testStatus = 'fail';
		} finally {
			removeConnection(tmp.id);
		}
	}

	function closeWithGuard() {
		if (!dirty) {
			onClose();
			return;
		}
		if (confirm('Discard unsaved SQLite connection changes?')) {
			onClose();
		}
	}
</script>

<div
	class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center"
	role="dialog"
	aria-modal="true"
	aria-label="Connect to SQLite Database"
>
	<div
		class="absolute inset-0"
		role="button"
		tabindex="-1"
		onclick={closeWithGuard}
		onkeydown={(e) => e.key === 'Escape' && closeWithGuard()}
	></div>

	<div class="relative bg-base-100 rounded-xl shadow-2xl w-[520px] max-w-[95vw] p-6">
		<h2 class="text-base font-semibold mb-4">Connect to SQLite Database</h2>

		<form onsubmit={(e) => { e.preventDefault(); connect(); }} class="flex flex-col gap-3">
			<!-- 🔍 SEARCH: "sqlite dialog order" | "database type first" - keep DB type selector as first row -->

			<label class="form-control">
				<span class="label-text text-xs mb-1">Database type</span>
				<select
					class="select select-sm select-bordered w-full"
					bind:value={dbType}
					onchange={markDirty}
				>
					<option value="sqlite3">SQLite 3 (default)</option>
					<option value="sqlcipher">SQLCipher (encrypted)</option>
					<option value="wxsqlite3">wxSQLite3 (custom encryption)</option>
				</select>
				{#if dbTypeTooltip}
					<p class="text-xs text-base-content/60 mt-1" title={dbTypeTooltip.title}>
						{dbTypeTooltip.line1}<br />{dbTypeTooltip.line2}
					</p>
				{/if}
			</label>

			<label class="form-control">
				<span class="label-text text-xs mb-1">Mode</span>
				<select
					class="select select-sm select-bordered w-full"
					bind:value={mode}
					onchange={markDirty}
				>
					<option value="open">Open existing file</option>
					<option value="create">Create new database</option>
				</select>
			</label>

			<label class="form-control">
				<span class="label-text text-xs mb-1">Database file</span>
				<div class="flex gap-2">
					<input
						class="input input-sm input-bordered w-full"
						type="text"
						placeholder=""
						bind:value={databaseFile}
						oninput={markDirty}
					/>
					<button
						type="button"
						class="btn btn-outline btn-sm"
						onclick={browseDatabaseFile}
					>
						Browse
					</button>
				</div>
			</label>

			<label class="form-control">
				<span class="label-text text-xs mb-1">Display Name (optional)</span>
				<input
					class="input input-sm input-bordered w-full"
					type="text"
					placeholder="Display name in sidebar"
					bind:value={connectionName}
					oninput={markDirty}
				/>
			</label>

			{#if needsPassword}
				<label class="form-control">
					<span class="label-text text-xs mb-1">Password</span>
					<input
						class="input input-sm input-bordered w-full"
						type="password"
						placeholder="Hidden unless needed"
						bind:value={password}
						oninput={markDirty}
					/>
				</label>
			{/if}

			<div class="collapse collapse-arrow border border-base-300 bg-base-100">
				<input type="checkbox" bind:checked={showAdvanced} onchange={markDirty} />
				<div class="collapse-title text-sm font-medium">Advanced options</div>
				<div class="collapse-content text-sm">
					<label class="label cursor-pointer justify-start gap-2 py-1">
						<input
							type="checkbox"
							class="checkbox checkbox-sm"
							bind:checked={openReadOnly}
							disabled={mode === 'create'}
							onchange={markDirty}
						/>
						<span class="label-text text-xs">Open as read-only</span>
					</label>

					<label class="label cursor-pointer justify-start gap-2 py-1">
						<input
							type="checkbox"
							class="checkbox checkbox-sm"
							bind:checked={rememberConnection}
							onchange={markDirty}
						/>
						<span class="label-text text-xs">Remember connection (save in workspace)</span>
					</label>
				</div>
			</div>

			{#if error}
				<p class="text-error text-xs">{error}</p>
			{/if}

			{#if testStatus === 'fail'}
				<p class="text-error text-xs">✗ Connection failed</p>
			{/if}

			<!-- 🔍 SEARCH: "sqlite dialog footer split" | "test connection left" - keep 50/50 actions row -->
			<div class="grid grid-cols-2 items-center mt-2 gap-2">
				<div class="flex justify-start items-center gap-2">
					<button
						type="button"
						class="btn btn-outline btn-sm"
						onclick={testConnection}
						disabled={testStatus === 'testing'}
					>
						{#if testStatus === 'testing'}
							<span class="loading loading-spinner loading-xs"></span> Testing…
						{:else}
							Test Connection
						{/if}
					</button>
					{#if testStatus === 'ok'}<span class="text-success font-bold">✓</span>{/if}
				</div>
				<div class="flex justify-end gap-2">
					<button type="submit" class="btn btn-primary btn-sm">Connect</button>
					<button type="button" class="btn btn-ghost btn-sm" onclick={closeWithGuard}>Cancel</button>
				</div>
			</div>
		</form>
	</div>
</div>
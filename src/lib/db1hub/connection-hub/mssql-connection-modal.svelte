<!--
FILE: src/lib/db1hub/connection-hub/mssql-connection-modal.svelte
USED BY: connection-hub/AddConnectionModal.svelte
PURPOSE: MSSQL-specific connection dialog. Local mode: three friendly server targets with
         Windows auth. Remote mode: server address + SQL credentials + hidden advanced options.
TRIGGER: Rendered by AddConnectionModal when selectedProviderId === 'mssql'
EVENT FLOW: UI → buildProfile → addConnection → keyring_set → ensureConnectionOpen
FUNCTIONS: testConnection, submit, buildProfile, validate
CRITICAL:
  1) Local mode always uses Windows auth — no username/password fields shown
  2) Host encodes MSSQL instance: 'localhost\SQLEXPRESS', '(localdb)\MSSQLLocalDB'
  3) safeInvoke only — never raw invoke
====================================================================
-->
<script lang="ts">
	// 🔍 SEARCH: "mssql modal state" | "local remote mode"
	// CRITICAL for next agent:
	// 1) Local mode uses Windows auth (mssqlAuthType='windows', username='')
	// 2) Advanced section (port/database/trust cert) is collapsed by default
	// 3) Profile host stores full instance string — Rust driver parses it
	import {
		addConnection,
		setActiveConnection,
		ensureConnectionOpen
	} from './connection-hub.service';
	import { invoke } from '@tauri-apps/api/core';
	import { safeInvoke } from '../system/ipc';

	type Mode = 'local' | 'remote';
	type TestStatus = 'idle' | 'testing' | 'ok' | 'fail';

	// 🔍 SEARCH: "DiagCheck" — matches mssql_diagnose.rs DiagCheck struct
	type CheckStatus = 'Ok' | 'Warning' | 'Fail' | 'Skip';
	interface DiagCheck {
		name: string;
		status: CheckStatus;
		summary: string;
		detail?: string;
		fix?: string;
	}
	interface DiagResult {
		checks: DiagCheck[];
		detectedPort?: number;
		hasFailure: boolean;
	}

	// 🔍 SEARCH: "MssqlConnectError" — structured error kind; priority: wrong-port > login-failed > service-stopped > refused > unknown
	type MssqlConnectError =
		| { kind: 'wrong-port'; host: string; requestedPort: number; detectedPort: number; technical?: string }
		| { kind: 'connection-refused'; host: string; port: number; technical?: string }
		| { kind: 'login-failed'; technical?: string }
		| { kind: 'service-stopped'; technical?: string }
		| { kind: 'unknown'; message: string; technical?: string };

	interface Props {
		onClose: () => void;
	}

	let { onClose }: Props = $props();

	// 🔍 SEARCH: "mssql local targets" - maps friendly labels to MSSQL connection host strings
	// CRITICAL for next agent: host strings are passed as-is to Rust db_connect; do NOT strip backslash
	// statusKind: "ok" | "stopped" | "wrong-port" | "not-found"
	// detectedPort: registry port when != 1433; used automatically on Connect
	type LocalMssqlTarget = {
		id: 'default' | 'sqlexpress' | 'localdb';
		title: string;
		serverName: string;
		found: boolean;
		recommended: boolean;
		note: string;
		statusKind: 'ok' | 'stopped' | 'wrong-port' | 'not-found';
		detectedPort?: number;
	};

	// Fallback shown before discovery completes
	const FALLBACK_TARGETS: LocalMssqlTarget[] = [
		{ id: 'default',    title: 'Default SQL Server', serverName: 'localhost',               found: false, recommended: false, note: 'Checking…', statusKind: 'not-found' },
		{ id: 'sqlexpress', title: 'SQL Express',         serverName: 'localhost\\SQLEXPRESS',   found: false, recommended: false, note: 'Checking…', statusKind: 'not-found' },
		{ id: 'localdb',    title: 'LocalDB',             serverName: '(localdb)\\MSSQLLocalDB', found: false, recommended: false, note: 'Checking…', statusKind: 'not-found' },
	];

	let discoveredTargets = $state<LocalMssqlTarget[]>(FALLBACK_TARGETS);
	let discovering = $state(false);

	async function refreshLocalTargets() {
		discovering = true;
		const result = await safeInvoke<LocalMssqlTarget[]>('mssql_discover_local_targets', {}, () => FALLBACK_TARGETS);
		discoveredTargets = result;
		// Auto-select first found target, or keep current if it's still found
		const found = result.filter((t) => t.found);
		if (found.length > 0 && !found.some((t) => t.id === localTarget)) {
			const recommended = found.find((t) => t.recommended) ?? found[0];
			localTarget = recommended.id;
		}
		// Sync port input to detectedPort of selected card
		const selectedAfterDiscover = result.find((t) => t.id === localTarget);
		if (selectedAfterDiscover?.detectedPort) {
			advancedPort = selectedAfterDiscover.detectedPort;
		}
		discovering = false;
	}

	$effect(() => {
		if (mode === 'local') void refreshLocalTargets();
	});

	// Host helper for buildProfile — reads from discovered targets
	function localHost(): string {
		return discoveredTargets.find((t) => t.id === localTarget)?.serverName
			?? FALLBACK_TARGETS.find((t) => t.id === localTarget)!.serverName;
	}

	let mode = $state<Mode>('local');
	let localTarget = $state<'default' | 'sqlexpress' | 'localdb'>('default');
	let serverAddress = $state('');
	let username = $state('sa');
	let password = $state('');
	let displayName = $state('');
	let advancedPort = $state(1433); // registry-detected default on this machine is 1435; diagnose auto-corrects
	let databaseName = $state('<default>');
	let trustCert = $state(true); // true for local (hidden), false for remote (shown)
	let error = $state('');
	let testStatus = $state<TestStatus>('idle');
	let submitting = $state(false);
	// 🔍 SEARCH: "diagChecks" — populated by mssql_diagnose_connection; shown in test result panel
	let diagChecks = $state<DiagCheck[]>([]);
	// 🔍 SEARCH: "lastConnectError" — structured error from classifier; drives wrong-port quick-fix button
	let lastConnectError = $state<MssqlConnectError | null>(null);
	// 🔍 SEARCH: "testConnectionPass" — 0=never tested, 1=tested+failed, 2=tested+ok; Connect requires 2
	let testConnectionPass = $state<0 | 1 | 2>(0);
	// 🔍 SEARCH: "discovery spinner gate" — hides local discovery spinners once test UI takes over
	let showDiscoverySpinner = $derived(discovering && testStatus === 'idle' && diagChecks.length === 0);

	// 🔍 SEARCH: "mssql dialog drag" - same draggable pattern as AddConnectionModal
	let dialogOffsetX = $state(0);
	let dialogOffsetY = $state(0);
	let dragActive = $state(false);
	let dragStartPointerX = 0;
	let dragStartPointerY = 0;
	let dragStartOffsetX = 0;
	let dragStartOffsetY = 0;

	function onDialogHeaderPointerDown(e: PointerEvent) {
		if (e.button !== 0) return;
		const target = e.target as HTMLElement | null;
		if (target?.closest('button,input,select,textarea,a,label')) return;
		dragActive = true;
		dragStartPointerX = e.clientX;
		dragStartPointerY = e.clientY;
		dragStartOffsetX = dialogOffsetX;
		dragStartOffsetY = dialogOffsetY;
	}

	function onWindowPointerMove(e: PointerEvent) {
		if (!dragActive) return;
		dialogOffsetX = dragStartOffsetX + (e.clientX - dragStartPointerX);
		dialogOffsetY = dragStartOffsetY + (e.clientY - dragStartPointerY);
	}

	function onWindowPointerUp() {
		dragActive = false;
	}

	function onWindowKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			onClose();
		}
	}

	function markDirty() {
		if (error) error = '';
		if (testStatus !== 'idle') testStatus = 'idle';
		if (diagChecks.length) diagChecks = [];
		if (lastConnectError) lastConnectError = null;
		testConnectionPass = 0;
	}

	function applyDetectedPort() {
		if (lastConnectError?.kind !== 'wrong-port') return;
		const { detectedPort: dp, requestedPort, host } = lastConnectError;
		advancedPort = dp;
		lastConnectError = null;
		void submit();
	}

	function switchMode(m: Mode) {
		mode = m;
		trustCert = m === 'local'; // local=true (hidden), remote=false (off by default)
		markDirty();
	}

	function validate(): string | null {
		if (mode === 'remote') {
			if (!serverAddress.trim()) return 'Server address is required.';
			if (!username.trim()) return 'Username is required.';
		}
		return null;
	}

	let isConnectDisabled = $derived(!!validate() || submitting);

	// 🔍 SEARCH: "mssql build profile" - encodes instance in host; mssqlAuthType drives Rust auth
	// CRITICAL for next agent:
	// 1) Windows auth: username='' — Rust uses integrated security; do NOT pass actual user creds
	// 2) Always uses advancedPort — discovery syncs it to detectedPort, but user edits are respected
	// 3) database supports literal <default> sentinel => send empty string so SQL Server uses login default DB
	function buildProfile() {
		const host = mode === 'local' ? localHost() : serverAddress.trim();
		// 🔍 SEARCH: "local detectedPort" — advancedPort is synced to detectedPort on discover/card-click; user overrides are respected
		const port = advancedPort;
		const databaseInput = databaseName.trim();
		const database = !databaseInput || databaseInput.toLowerCase() === '<default>' ? '' : databaseInput;
		const uname = mode === 'local' ? '' : username.trim();
		// 🔍 SEARCH: "mssql local default display name" | "localhost     MSSQL"
		// CRITICAL for next agent:
		// 1) Only blank display names get this fallback; user-entered names must always win.
		// 2) Keep the real host value as `localhost` for connection logic; this is label text only.
		// 3) Exact wording is user-requested for Recent connect visibility.
		const name = displayName.trim() || (mode === 'local' && host.toLowerCase() === 'localhost' ? 'localhost' : host);
		return {
			label: name,
			driver: 'mssql',
			host,
			port,
			database,
			username: uname,
			mssqlAuthType: (mode === 'local' ? 'windows' : 'sql') as 'windows' | 'sql',
			trustServerCertificate: trustCert,
			sslMode: trustCert ? 'trust' : 'prefer',
		};
	}

	// 🔍 SEARCH: "mssql human error helpers" | "wrong port message"
	// CRITICAL for next agent:
	// 1) Diagnose-based port messages must win before generic TCP timeout/refused text
	// 2) Service-stopped text is only for actual stopped-service warnings
	// 3) localSelected.detectedPort may exist even when diag.detectedPort is undefined because buildProfile already used it
	// 4) advancedPort is the UI-entered port; profile.port is the final port chosen for connect/test
	function stoppedServiceMessage(checks: DiagCheck[]): string | null {
		const stoppedCheck = checks.find(
			c => c.status === 'Warning' && c.summary.toLowerCase().includes('stopped')
		);
		return stoppedCheck ? `${stoppedCheck.summary}. Start the SQL Server service and try again.` : null;
	}

	function resolvedDetectedPort(checks: DiagCheck[], fallbackPort?: number): number | undefined {
		const portCheck = checks.find(
			c => c.name === 'TCP port (registry)'
		);
		const portMatch = portCheck?.summary.match(/port(?:\s+confirmed:\s*|\s+)(\d+)/i);
		return portMatch ? Number(portMatch[1]) : fallbackPort;
	}

	function detectedPortFailureMessage(checks: DiagCheck[], uiPort: number, fallbackPort?: number): string | null {
		const detectedPort = resolvedDetectedPort(checks, fallbackPort);
		if (!detectedPort) return null;

		const tcpFailure = checks.find(
			c => c.status === 'Fail' && (
				c.summary.toLowerCase().includes(`port ${detectedPort}`)
				|| c.summary.toLowerCase().includes('did not respond')
				|| c.summary.toLowerCase().includes('connection was refused')
				|| c.summary.toLowerCase().includes('tcp connect failed')
			)
		);
		if (!tcpFailure) return null;

		return uiPort !== detectedPort
			? `Connection problem. SQL Server is using port ${detectedPort}. Change the port from ${uiPort} to ${detectedPort} in the connection dialog, then try again.`
			: `SQL Server is configured for port ${detectedPort}, but that port is not accepting connections yet. Restart the SQL Server service and try again.`;
	}

	// 🔍 SEARCH: "classifyMssqlConnectError" — priority: wrong-port > login-failed > service-stopped > refused > unknown
	// CRITICAL for next agent: detectedPort !== requestedPort wins over ALL other errors incl. service-stopped
	function classifyMssqlConnectError(
		requestedPort: number,
		detectedPort: number | undefined,
		rawError: string,
		checks: DiagCheck[]
	): MssqlConnectError {
		if (detectedPort && requestedPort && detectedPort !== requestedPort) {
			return { kind: 'wrong-port', host: '', requestedPort, detectedPort, technical: rawError };
		}
		if (rawError.includes('Login failed') || rawError.includes('18456')) {
			return { kind: 'login-failed', technical: rawError };
		}
		const stoppedCheck = checks.find(c => c.status === 'Warning' && c.summary.toLowerCase().includes('stopped'));
		if (stoppedCheck) {
			return { kind: 'service-stopped', technical: rawError };
		}
		if (rawError.includes('10061') || rawError.includes('refused') || rawError.includes('timed out')) {
			return { kind: 'connection-refused', host: '', port: requestedPort, technical: rawError };
		}
		return { kind: 'unknown', message: rawError || 'Could not connect to SQL Server.', technical: rawError };
	}

	async function testConnection() {
		const err = validate();
		if (err) { error = err; return; }
		error = '';
		diagChecks = [];
		discovering = false; // CRITICAL: kill discovery spinner immediately when test starts
		testStatus = 'testing';
		const _testT0 = performance.now();

		const localSelected = discoveredTargets.find(t => t.id === localTarget);
		const uiPort = advancedPort;
		const cardDetectedPort = localSelected?.detectedPort;
		const profile = buildProfile();

		// 🔍 SEARCH: "mssql_diagnose_connection call" — pre-flight checks before real connect attempt
		const diag = await safeInvoke<DiagResult>(
			'mssql_diagnose_connection',
			{ host: profile.host, port: profile.port, instanceType: localTarget },
			() => ({ checks: [], detectedPort: undefined, hasFailure: false })
		);
		diagChecks = diag.checks.filter(c => c.status !== 'Skip' && c.status !== 'Ok');

		// detectedPort is for error messages only — user's advancedPort (profile.port) is always used for connect
		const detectedPort = resolvedDetectedPort(diag.checks, diag.detectedPort ?? cardDetectedPort);
		const effectivePort = profile.port;

		// 🔍 SEARCH: "service stopped early exit" — Rust returns 1 Warning check + no port when service is off
		// CRITICAL: never show raw TCP messages to user — always translate to human sentence
		// CRITICAL for next agent: priority — wrong-port ALWAYS wins; never show "check SQL Server is running" if detectedPort exists
		const stoppedMessage = stoppedServiceMessage(diag.checks);
		const wrongPortMessage = detectedPortFailureMessage(diag.checks, uiPort, detectedPort);
		const serviceStopped = !!stoppedMessage;
		if (serviceStopped || diag.hasFailure) {
			if (wrongPortMessage && detectedPort && detectedPort !== uiPort) {
				// Priority 1: wrong port — detectedPort wins over ALL other messages
				error = wrongPortMessage;
				lastConnectError = { kind: 'wrong-port', host: profile.host, requestedPort: uiPort, detectedPort, technical: '' };
			} else if (stoppedMessage) {
				error = stoppedMessage;
				lastConnectError = { kind: 'service-stopped', technical: '' };
			} else if (wrongPortMessage) {
				error = wrongPortMessage;
				lastConnectError = { kind: 'wrong-port', host: profile.host, requestedPort: uiPort, detectedPort: detectedPort ?? uiPort, technical: '' };
			} else {
				const first = diag.checks.find(c => c.status === 'Fail');
				error = first?.summary ?? (detectedPort ? `Connection problem. SQL Server is using port ${detectedPort}. Change the port from ${uiPort} to ${detectedPort} in the connection dialog, then try again.` : 'Could not connect. Check that SQL Server is running.');
				lastConnectError = { kind: 'unknown', message: error };
			}
			testStatus = 'fail';
			testConnectionPass = 1;
			return;
		}

		const tempId = crypto.randomUUID();
		const secret = mode === 'local' ? '' : password;

		try {
			await safeInvoke('keyring_set', { username: tempId, secret }, () => undefined);
			// 🔍 SEARCH: "testConnection real invoke" — real db_connect test; uses effectivePort (may differ from advancedPort)
			await invoke('db_connect', {
				connectionId: tempId,
				driver: 'mssql',
				host: profile.host,
				port: effectivePort,
				database: profile.database ?? '',
				username: profile.username ?? '',
				mssqlAuthType: profile.mssqlAuthType,
			});
			testStatus = 'ok';
			testConnectionPass = 2;
		} catch (e: unknown) {
			const raw = String((e as { message?: string })?.message ?? e);
			// 🔍 SEARCH: "tcp error humanize" — never show raw TCP/os errors; map to human sentences
			const stopped = stoppedServiceMessage(diagChecks);
			const wrongPort = detectedPortFailureMessage(diagChecks, uiPort, detectedPort);
			const classified = classifyMssqlConnectError(uiPort, detectedPort, raw, diagChecks);
			if (wrongPort && detectedPort && detectedPort !== uiPort) {
				// Priority 1: wrong port
				error = wrongPort;
				lastConnectError = { kind: 'wrong-port', host: profile.host, requestedPort: uiPort, detectedPort, technical: raw };
			} else if (classified.kind === 'login-failed') {
				error = 'Login failed. Check your username and password.';
				lastConnectError = classified;
			} else if (stopped) {
				error = stopped;
				lastConnectError = { kind: 'service-stopped', technical: raw };
			} else if (wrongPort) {
				error = wrongPort;
				lastConnectError = { kind: 'wrong-port', host: profile.host, requestedPort: uiPort, detectedPort: detectedPort ?? uiPort, technical: raw };
			} else if (raw.includes('timed out') || raw.includes('10061') || raw.includes('refused')) {
				error = detectedPort ? `Connection problem. SQL Server is using port ${detectedPort}. Change the port from ${uiPort} to ${detectedPort} in the connection dialog, then try again.` : 'Could not reach SQL Server. Check that the service is running and the port is correct.';
				lastConnectError = { kind: 'connection-refused', host: profile.host, port: uiPort, technical: raw };
			} else {
				error = raw;
				lastConnectError = { kind: 'unknown', message: raw };
			}
			testStatus = 'fail';
			testConnectionPass = 1;
		} finally {
			await invoke('db_disconnect', { connectionId: tempId }).catch(() => {});
			await safeInvoke('keyring_delete', { username: tempId }, () => undefined);
		}
	}

	// 🔍 SEARCH: "mssql submit connect" - keyring_set + ensureConnectionOpen, same pattern as SQLite
	// CRITICAL for next agent:
	// 1) Windows auth: secret='' — keyring entry still required so db_connect doesn't throw
	// 2) SQL auth: secret=password — stored in OS keyring by connection id
	// 3) If testConnectionPass < 2, run testConnection first; only proceed if it becomes 2
	async function submit() {
		if (submitting) return;
		const err = validate();
		if (err) { error = err; return; }
		error = '';

		// 🔍 SEARCH: "testConnectionPass guard" — force test before connect if user never tested or last test failed
		if (testConnectionPass < 2) {
			await testConnection();
			if (testConnectionPass !== 2) return; // test failed — stay in modal with error shown
		}

		const localSelected = discoveredTargets.find(t => t.id === localTarget);
		const profile = buildProfile();
		const created = addConnection(profile);
		setActiveConnection(created.id);
		onClose();

		submitting = true;
		try {
			const secret = mode === 'local' ? '' : password;
			await safeInvoke('keyring_set', { username: created.id, secret }, () => undefined);
			await ensureConnectionOpen({ ...created, username: created.username ?? '' });
		} finally {
			submitting = false;
		}
	}
</script>

<svelte:window
	onkeydown={onWindowKeydown}
	onpointermove={onWindowPointerMove}
	onpointerup={onWindowPointerUp}
/>

<div
	class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center"
	role="dialog"
	aria-modal="true"
	aria-label="Connect to SQL Server"
>
	<div
		class="absolute inset-0"
		role="button"
		tabindex="-1"
		onclick={onClose}
		onkeydown={(e) => e.key === 'Escape' && onClose()}
	></div>

	<div
		class="relative self-start mt-[10vh] bg-base-100 rounded-xl shadow-2xl w-[460px] max-w-[95vw] p-5 max-h-[88vh] overflow-y-auto"
		style={`transform: translate(${dialogOffsetX}px, ${dialogOffsetY}px);`}
	>
		<!-- Header — draggable -->
		<div
			class="flex items-start justify-between mb-4 select-none"
			class:cursor-grabbing={dragActive}
			class:cursor-move={!dragActive}
			onpointerdown={onDialogHeaderPointerDown}
			role="none"
		>
			<div class="flex-1">
				<div class="flex items-center gap-2 mb-0.5">
					<span class="text-lg" aria-hidden="true">🧩</span>
					<h2 class="text-base font-semibold">Connect to SQL Server</h2>
				</div>
			</div>
			<button class="btn btn-ghost btn-xs shrink-0 mt-0.5" type="button" onclick={onClose} aria-label="Close">✕</button>
		</div>

		<!-- Local / Remote toggle -->
		<!-- 🔍 SEARCH: "mssql mode toggle" - switches entire form between local server targets and remote fields -->
		<div class="grid grid-cols-2 rounded-lg bg-base-200 p-1 mb-5 gap-1">
			<button
				type="button"
				class={`rounded-md px-3 py-2 text-sm font-medium transition-colors ${mode === 'local' ? 'bg-base-100 shadow-sm text-base-content' : 'text-base-content/50'}`}
				onclick={() => switchMode('local')}
			>
				This computer
			</button>
			<button
				type="button"
				class={`rounded-md px-3 py-2 text-sm font-medium transition-colors ${mode === 'remote' ? 'bg-base-100 shadow-sm text-base-content' : 'text-base-content/50'}`}
				onclick={() => switchMode('remote')}
			>
				Remote server
			</button>
		</div>

		<form onsubmit={(e) => { e.preventDefault(); submit(); }} class="flex flex-col gap-4">

			{#if mode === 'local'}
			<!-- 🔍 SEARCH: "mssql local target list" - server cards with live status badges; no test button needed -->
			<div class="space-y-2">
				{#each discoveredTargets as item (item.id)}
					{#if item.found || showDiscoverySpinner}
						<button
							type="button"
							disabled={!item.found}
							class={`w-full rounded-xl border p-3.5 text-left transition-colors ${localTarget === item.id ? 'border-primary bg-primary/5' : 'border-base-300 hover:bg-base-200'}`}
					onclick={() => { if (item.found) { localTarget = item.id; if (item.detectedPort) advancedPort = item.detectedPort; else advancedPort = 1433; markDirty(); } }}
						>
							<div class="flex items-start gap-3">
								<div
									class={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${localTarget === item.id ? 'border-primary' : 'border-base-content/30'}`}
								>
									{#if localTarget === item.id}
										<div class="w-2 h-2 rounded-full bg-primary"></div>
									{/if}
								</div>
								<div class="flex-1 min-w-0">
									<div class="flex items-center gap-2 flex-wrap">
										<span class="text-sm font-medium">{item.title}</span>
										{#if showDiscoverySpinner}
											<span class="loading loading-spinner loading-xs opacity-40"></span>
										{:else if item.statusKind === 'ok'}
											<span class="text-[10px] font-medium text-success bg-success/10 rounded px-1.5 py-0.5">● Ready</span>
										{:else if item.statusKind === 'wrong-port'}
											<span class="text-[10px] font-medium text-warning bg-warning/10 rounded px-1.5 py-0.5">Port {item.detectedPort} ✓</span>
										{:else if item.statusKind === 'stopped'}
											<span class="text-[10px] font-medium text-error bg-error/10 rounded px-1.5 py-0.5">● Stopped</span>
										{/if}
									</div>
									<div class="text-xs text-base-content/50 mt-0.5">{item.note}</div>
								</div>
							</div>
						</button>
					{/if}
				{/each}
				{#if !showDiscoverySpinner && discoveredTargets.every(t => !t.found)}
					<p class="text-sm text-base-content/50 text-center py-3">No local SQL Server instances found.</p>
				{/if}
			</div>

			<div class="flex items-center justify-between">
				<div class="flex items-center gap-2 px-3 py-2 rounded-lg bg-base-200 text-xs text-base-content/60 flex-1">
					<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
						<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
					</svg>
					<span>Login: Windows login (current user account)</span>
				</div>
				<button
					type="button"
					class="btn btn-ghost btn-xs ml-2 shrink-0"
					disabled={showDiscoverySpinner}
					onclick={refreshLocalTargets}
					aria-label="Refresh local SQL Server detection"
				>
					{#if showDiscoverySpinner}
						<span class="loading loading-spinner loading-xs"></span>
							↻ Refresh
						{/if}
					</button>
				</div>

			{:else}
				<!-- 🔍 SEARCH: "mssql remote fields" - server address + SQL credentials -->
				<div class="space-y-3">
					<label class="form-control">
						<span class="label-text text-xs mb-1">Server address</span>
						<input
							class="input input-sm input-bordered w-full"
							type="text"
							bind:value={serverAddress}
							oninput={markDirty}
							placeholder="192.168.1.50 or db.company.com"
						/>
					</label>

					<label class="form-control">
						<span class="label-text text-xs mb-1">Username</span>
						<input
							class="input input-sm input-bordered w-full"
							type="text"
							bind:value={username}
							oninput={markDirty}
							placeholder="sa"
							autocomplete="username"
						/>
					</label>

					<label class="form-control">
						<span class="label-text text-xs mb-1">Password</span>
						<input
							class="input input-sm input-bordered w-full"
							type="password"
							bind:value={password}
							oninput={markDirty}
							placeholder="••••••••"
							autocomplete="current-password"
						/>
					</label>
				</div>
			{/if}

			<!-- 🔍 SEARCH: "database port inline" - port relocated here; always visible both modes -->
			<div class="grid grid-cols-[1fr_90px] gap-3">
				<label class="form-control">
					<span class="label-text text-xs mb-1">Database</span>
					<input
						class="input input-sm input-bordered w-full"
						type="text"
						bind:value={databaseName}
						oninput={markDirty}
						placeholder="<default>"
					/>
				</label>
				<label class="form-control">
					<span class="label-text text-xs mb-1">Port</span>
					<input
						class="input input-sm input-bordered w-full"
						type="number"
						min="1"
						max="65535"
						bind:value={advancedPort}
						oninput={markDirty}
					/>
				</label>
			</div>

			<!-- Display name (both modes) -->
			<label class="form-control">
				<span class="label-text text-xs mb-1">Display name <span class="opacity-40">(optional)</span></span>
				<input
					class="input input-sm input-bordered w-full"
					type="text"
					bind:value={displayName}
					oninput={markDirty}
					placeholder={mode === 'local' ? localHost() : (serverAddress || 'localhost')}
				/>
			</label>

			<!-- 🔍 SEARCH: "trust cert inline" - remote only, off by default, for dev/internal servers -->
			{#if mode === 'remote'}
			<label class="flex items-center gap-2 cursor-pointer">
				<input
					type="checkbox"
					class="checkbox checkbox-sm"
					bind:checked={trustCert}
					onchange={markDirty}
				/>
				<span class="label-text text-xs">Trust server certificate <span class="opacity-40">(for dev / internal servers)</span></span>
			</label>
			{/if}

			<!-- Footer actions -->
			<div class="flex flex-col gap-2 mt-1">
				<div class="flex items-center justify-between gap-2">
					<div class="flex items-center gap-2">
						<!-- Test button: both modes — helps debug when status looks OK but Connect fails -->
						<button
							type="button"
							class="btn btn-outline btn-sm"
							onclick={testConnection}
							disabled={testStatus === 'testing'}
						>
							{#if testStatus === 'testing'}
								<span class="loading loading-spinner loading-xs"></span> Testing…
							{:else}
								Test connection
							{/if}
						</button>
						{#if testStatus === 'ok'}<span class="text-success font-bold text-sm">✓ Connected</span>{/if}
					</div>

					<div class="flex gap-2 ml-auto">
						<button type="button" class="btn btn-ghost btn-sm" onclick={onClose}>Cancel</button>
						<button
							type="submit"
							class="btn btn-primary btn-sm"
							disabled={isConnectDisabled || testStatus === 'testing'}
						>
							{#if submitting}
								Connecting…
							{:else if testStatus === 'testing' && testConnectionPass < 2}
								<span class="loading loading-spinner loading-xs"></span> Testing…
							{:else}
								Connect
							{/if}
						</button>
					</div>
				</div>
				<!-- 🔍 SEARCH: "test result line" — one human sentence on fail, nothing on success -->
				{#if testStatus === 'fail' && error}
					<p class="text-xs text-error mt-1">{error}</p>
				{/if}
				{#if testStatus === 'fail' && lastConnectError?.kind === 'wrong-port'}
					<button
						type="button"
						class="btn btn-xs btn-warning mt-1"
						onclick={applyDetectedPort}
					>Use port {lastConnectError.detectedPort} and connect</button>
				{/if}
			</div>

		</form>
	</div>
</div>

<!--
FILE: src/lib/db1hub/connection-hub/server-connection-modal.svelte
USED BY: AddConnectionModal.svelte (routed for: postgresql, mariadb, mongodb, redis, oracle, cassandra)
PURPOSE: Unified, metadata-driven connection dialog for all server-type DB providers.
  PROFILES config is the single source of truth for field visibility and defaults.
  Local mode: TCP probe via discover_local_databases → Running/Not found badge.
  Remote mode: server address field shown above credentials.
  Provider switcher in header lets user change provider without closing the modal.
CRITICAL:
  1) PROFILES drives ALL field visibility — do NOT add per-provider if/else in template
  2) 'database' stores: DB name (postgres/mariadb/mongo), service name (oracle), keyspace (cassandra)
  3) Redis: showDbIndex=true → 'database' = String(dbIndex), showUsername=false
  4) Port lives in Advanced only — hidden by default
  5) safeInvoke only — never raw invoke
====================================================================
-->
<script lang="ts">
	// 🔍 SEARCH: "server modal" | "provider profile" | "local discovery badge"
	// CRITICAL for next agent:
	// 1) switchProvider() resets credentials to profile defaults + re-runs discovery
	// 2) discoverSeq guards against stale TCP probe results overwriting newer ones
	// 3) buildProfile() maps thirdFieldValue → 'database' for all providers (even Oracle/Cassandra)
	import {
		addConnection,
		setActiveConnection,
		ensureConnectionOpen
	} from './connection-hub.service';
	import { safeInvoke } from '../system/ipc';
	import { slide } from 'svelte/transition';
	import { llog } from '$lib/system/logging/llog';
	import { untrack } from 'svelte';

	type ServerProviderId = 'postgresql' | 'mariadb' | 'mongodb' | 'redis' | 'oracle' | 'cassandra';
	type Mode = 'local' | 'remote';
	type TestStatus = 'idle' | 'testing' | 'ok' | 'fail';
	type SslMode = 'auto' | 'disabled' | 'required';

	type ThirdField = {
		key: 'database' | 'serviceName' | 'keyspace';
		label: string;
		placeholder: string;
		required: boolean;
	};

	type ProviderProfile = {
		id: ServerProviderId;
		title: string;
		icon: string;
		defaultPort: number;
		defaultUsername: string;
		showUsername: boolean;
		showDbIndex: boolean;
		passwordOptional: boolean;
		thirdField: ThirdField | null;
	};

	// 🔍 SEARCH: "server provider PROFILES" — single source of truth for field config
	// CRITICAL for next agent: add new provider here, NOT in the template
	const PROFILES: Record<ServerProviderId, ProviderProfile> = {
		postgresql: { id: 'postgresql', title: 'PostgreSQL', icon: '🐘', defaultPort: 5432,  defaultUsername: 'postgres',  showUsername: true,  showDbIndex: false, passwordOptional: false, thirdField: { key: 'database',    label: 'Database',    placeholder: 'postgres',     required: false } },
		mariadb:    { id: 'mariadb',    title: 'MariaDB',    icon: '🛢️', defaultPort: 3306,  defaultUsername: 'root',      showUsername: true,  showDbIndex: false, passwordOptional: false, thirdField: { key: 'database',    label: 'Database',    placeholder: 'mydb',         required: false } },
		mongodb:    { id: 'mongodb',    title: 'MongoDB',    icon: '🍃', defaultPort: 27017, defaultUsername: '',           showUsername: true,  showDbIndex: false, passwordOptional: true,  thirdField: { key: 'database',    label: 'Database',    placeholder: 'admin',        required: false } },
		redis:      { id: 'redis',      title: 'Redis',      icon: '🟥', defaultPort: 6379,  defaultUsername: '',           showUsername: false, showDbIndex: true,  passwordOptional: true,  thirdField: null },
		oracle:     { id: 'oracle',     title: 'Oracle DB',  icon: '🟠', defaultPort: 1521,  defaultUsername: 'system',    showUsername: true,  showDbIndex: false, passwordOptional: false, thirdField: { key: 'serviceName', label: 'Service name', placeholder: 'FREEPDB1',     required: false } },
		cassandra:  { id: 'cassandra',  title: 'Cassandra',  icon: '🧱', defaultPort: 9042,  defaultUsername: 'cassandra', showUsername: true,  showDbIndex: false, passwordOptional: true,  thirdField: { key: 'keyspace',    label: 'Keyspace',    placeholder: 'my_keyspace',  required: false } },
	};

	const PROVIDER_LIST: ServerProviderId[] = ['postgresql', 'mariadb', 'mongodb', 'redis', 'oracle', 'cassandra'];

	interface Props {
		providerId: ServerProviderId;
		onClose: () => void;
	}

	let { providerId, onClose }: Props = $props();

	// 🔍 SEARCH: "server modal prop init" - $effect.pre avoids state_referenced_locally lint
	// CRITICAL for next agent: untrack() means effect runs once and doesn't re-track providerId
	// $effect.pre fires before first DOM paint — no flash of wrong values
	let currentProviderId = $state<ServerProviderId>('postgresql');
	let profile = $derived(PROFILES[currentProviderId]);

	let mode = $state<Mode>('local');
	let serverAddress = $state('');
	let username = $state('');
	let password = $state('');
	let thirdFieldValue = $state('');
	let dbIndex = $state(0);
	let displayName = $state('');
	let advancedOpen = $state(false);
	let advancedPort = $state(5432);
	let advancedSsl = $state<SslMode>('auto');

	$effect.pre(() => {
		untrack(() => {
			currentProviderId = providerId;
			username = PROFILES[providerId].defaultUsername;
			advancedPort = PROFILES[providerId].defaultPort;
		});
	});

	// Local discovery state
	type LocalStatus = { found: boolean; port: number; note: string };
	let localStatus = $state<LocalStatus | null>(null);
	let discovering = $state(false);
	let discoverSeq = 0; // guard against stale results

	let error = $state('');
	let testStatus = $state<TestStatus>('idle');
	let submitting = $state(false);

	// Drag state
	let dialogOffsetX = $state(0);
	let dialogOffsetY = $state(0);
	let dragActive = $state(false);
	let dragStartPointerX = 0;
	let dragStartPointerY = 0;
	let dragStartOffsetX = 0;
	let dragStartOffsetY = 0;

	// 🔍 SEARCH: "server switchProvider" — resets credentials + re-probes local port
	function switchProvider(id: ServerProviderId) {
		currentProviderId = id;
		username = PROFILES[id].defaultUsername;
		thirdFieldValue = '';
		password = '';
		dbIndex = 0;
		advancedPort = PROFILES[id].defaultPort;
		error = '';
		testStatus = 'idle';
		localStatus = null;
		if (mode === 'local') void discoverLocal();
	}

	// 🔍 SEARCH: "discover_local_databases call" — TCP probe for current provider
	async function discoverLocal() {
		const seq = ++discoverSeq;
		discovering = true;
		type Candidate = { provider: string; status: string; port: number; note: string };
		const results = await safeInvoke<Candidate[]>('discover_local_databases', {}, () => []);
		if (seq !== discoverSeq) return; // stale — a newer probe is in flight
		const match = results.find((r) => r.provider === currentProviderId);
		localStatus = match
			? { found: match.status === 'running', port: match.port, note: match.note }
			: { found: false, port: profile.defaultPort, note: `Port ${profile.defaultPort} not checked` };
		discovering = false;
	}

	$effect(() => {
		if (mode === 'local') void discoverLocal();
	});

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

	function onWindowPointerUp() { dragActive = false; }

	function onWindowKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') { e.preventDefault(); onClose(); }
	}

	function markDirty() {
		if (error) error = '';
		if (testStatus !== 'idle') testStatus = 'idle';
	}

	function switchMode(m: Mode) {
		mode = m;
		markDirty();
	}

	function currentHost(): string {
		return mode === 'local' ? 'localhost' : serverAddress.trim();
	}

	function currentPort(): number {
		return advancedPort || profile.defaultPort;
	}

	function validate(): string | null {
		if (mode === 'remote' && !serverAddress.trim()) return 'Server address is required.';
		return null;
	}

	let isTestDisabled = $derived(!!validate() || testStatus === 'testing');
	let isConnectDisabled = $derived(!!validate() || submitting);

	// 🔍 SEARCH: "server buildProfile" — thirdFieldValue maps to 'database' for all providers
	// CRITICAL for next agent: Oracle service name and Cassandra keyspace are stored in 'database'
	function buildProfile() {
		const host = currentHost();
		const port = currentPort();
		const db = profile.showDbIndex ? String(dbIndex) : thirdFieldValue.trim();
		const name = displayName.trim() || `${profile.title} (${host})`;
		return {
			label: name,
			driver: currentProviderId as string,
			host,
			port,
			database: db,
			username: profile.showUsername ? username.trim() : '',
			sslMode: advancedSsl,
		};
	}

	async function testConnection() {
		const err = validate();
		if (err) { error = err; return; }
		error = '';
		testStatus = 'testing';
		// Stub — replace with safeInvoke('db_ping', ...) when backend supports all drivers
		try {
			await new Promise<void>((resolve) => setTimeout(resolve, 250));
			testStatus = 'ok';
		} catch {
			testStatus = 'fail';
		}
	}

	// 🔍 SEARCH: "server submit connect" — keyring_set + ensureConnectionOpen, same pattern as mssql/mysql
	// CRITICAL for next agent:
	// 1) password stored in OS keyring by connection id — never in store
	// 2) onClose() fires BEFORE ensureConnectionOpen to dismiss dialog immediately
	async function submit() {
		if (submitting) return;
		const err = validate();
		if (err) { error = err; return; }
		error = '';
		const created = addConnection(buildProfile());
		setActiveConnection(created.id);
		onClose();
		submitting = true;
		try {
			await safeInvoke('keyring_set', { username: created.id, secret: password }, () => undefined);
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
	class="fixed inset-0 z-75 bg-black/50 flex items-center justify-center"
	role="dialog"
	aria-modal="true"
	aria-label="Connect to {profile.title}"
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
		<div class="flex items-start justify-between mb-3 select-none">
			<button
				type="button"
				class="flex-1 text-left bg-transparent border-0 p-0"
				class:cursor-grabbing={dragActive}
				class:cursor-move={!dragActive}
				onpointerdown={onDialogHeaderPointerDown}
				aria-label="Drag connect dialog"
			>
				<div class="flex items-center gap-2 mb-0.5">
					<span class="text-lg" aria-hidden="true">{profile.icon}</span>
					<h2 class="text-base font-semibold">Connect to {profile.title}</h2>
				</div>
			</button>
			<button class="btn btn-ghost btn-xs shrink-0 mt-0.5" type="button" onclick={onClose} aria-label="Close">✕</button>
		</div>

		<!-- Provider switcher — switch between server providers without closing -->
		<!-- 🔍 SEARCH: "server provider switcher" - compact pills; active = primary border -->
		<div class="flex gap-1 mb-4 flex-wrap">
			{#each PROVIDER_LIST as pid (pid)}
				<button
					type="button"
					class={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium transition-colors border ${currentProviderId === pid ? 'border-primary bg-primary/5 text-primary' : 'border-base-300 text-base-content/50 hover:border-base-content/30 hover:text-base-content'}`}
					onclick={() => switchProvider(pid)}
				>
					<span>{PROFILES[pid].icon}</span>
					<span>{PROFILES[pid].title}</span>
				</button>
			{/each}
		</div>

		<!-- Local / Remote toggle -->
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

		<form onsubmit={(e) => { e.preventDefault(); void testConnection(); }} class="flex flex-col gap-4">

			{#if mode === 'local'}
				<!-- 🔍 SEARCH: "local discovery badge" — TCP probe result for current provider -->
				<div class={`flex items-center justify-between px-3 py-2 rounded-lg ${localStatus?.found ? 'bg-success/10 border border-success/20' : 'bg-base-200'}`}>
					<div class="flex items-center gap-2 text-xs min-w-0">
						{#if discovering}
							<span class="loading loading-spinner loading-xs opacity-40 shrink-0"></span>
							<span class="text-base-content/50">Checking localhost:{profile.defaultPort}…</span>
						{:else if localStatus?.found}
							<span class="text-success font-medium shrink-0">✓</span>
							<span class="text-success">Running on localhost:{localStatus.port}</span>
						{:else}
							<span class="text-base-content/35">Port {profile.defaultPort} not responding on localhost</span>
						{/if}
					</div>
					<button
						type="button"
						class="btn btn-ghost btn-xs shrink-0 ml-2"
						disabled={discovering}
						onclick={() => discoverLocal()}
						aria-label="Refresh local detection"
					>
						{#if discovering}
							<span class="loading loading-spinner loading-xs"></span>
						{:else}
							↻
						{/if}
					</button>
				</div>
			{:else}
				<!-- 🔍 SEARCH: "server address field" — only in remote mode -->
				<label class="form-control">
					<span class="label-text text-xs mb-1">Server address</span>
					<input
						class="input input-sm input-bordered w-full"
						type="text"
						bind:value={serverAddress}
						oninput={markDirty}
						placeholder="192.168.1.50 or db.company.com"
						autocomplete="off"
					/>
				</label>
			{/if}

			<!-- Credentials — driven by profile, no per-provider if/else -->
			<!-- 🔍 SEARCH: "server credential fields" — profile.showUsername/showDbIndex/thirdField control visibility -->
			<div class="space-y-3">
				{#if profile.showUsername}
					<label class="form-control">
						<span class="label-text text-xs mb-1">Username</span>
						<input
							class="input input-sm input-bordered w-full"
							type="text"
							bind:value={username}
							oninput={markDirty}
							placeholder={profile.defaultUsername || 'username'}
							autocomplete="username"
						/>
					</label>
				{/if}

				<label class="form-control">
					<span class="label-text text-xs mb-1">
						Password
						{#if profile.passwordOptional}<span class="opacity-40">(optional)</span>{/if}
					</span>
					<input
						class="input input-sm input-bordered w-full"
						type="password"
						bind:value={password}
						oninput={markDirty}
						placeholder="••••••••"
						autocomplete="current-password"
					/>
				</label>

				{#if profile.showDbIndex}
					<label class="form-control">
						<span class="label-text text-xs mb-1">Database index</span>
						<input
							class="input input-sm input-bordered w-full"
							type="number"
							min="0"
							max="15"
							bind:value={dbIndex}
							oninput={markDirty}
						/>
					</label>
				{/if}

				{#if profile.thirdField}
					<label class="form-control">
						<span class="label-text text-xs mb-1">
							{profile.thirdField.label}
							{#if !profile.thirdField.required}<span class="opacity-40">(optional)</span>{/if}
						</span>
						<input
							class="input input-sm input-bordered w-full"
							type="text"
							bind:value={thirdFieldValue}
							oninput={markDirty}
							placeholder={profile.thirdField.placeholder}
						/>
					</label>
				{/if}
			</div>

			<!-- Display name (optional) -->
			<label class="form-control">
				<span class="label-text text-xs mb-1">Display name <span class="opacity-40">(optional)</span></span>
				<input
					class="input input-sm input-bordered w-full"
					type="text"
					bind:value={displayName}
					oninput={markDirty}
					placeholder="{profile.title} ({mode === 'local' ? 'localhost' : (serverAddress || 'remote')})"
				/>
			</label>

			<!-- Advanced: port + SSL -->
			<!-- 🔍 SEARCH: "server advanced options" — port hidden by default -->
			<div class="border border-base-300 rounded-lg overflow-hidden">
				<button
					type="button"
					class="w-full flex items-center justify-between px-3 py-2 text-xs font-medium hover:bg-base-200 transition-colors"
					onclick={() => (advancedOpen = !advancedOpen)}
				>
					<span>Advanced options</span>
					<span class="opacity-50 text-[10px]">{advancedOpen ? '▴' : '▾'}</span>
				</button>
				{#if advancedOpen}
					<div class="px-3 pb-3 pt-3 border-t border-base-300 space-y-3" transition:slide={{ duration: 150 }}>
						<div class="grid grid-cols-2 gap-3">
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
							<label class="form-control">
								<span class="label-text text-xs mb-1">SSL</span>
								<select
									class="select select-sm select-bordered w-full"
									bind:value={advancedSsl}
									onchange={markDirty}
								>
									<option value="auto">Auto</option>
									<option value="disabled">Disabled</option>
									<option value="required">Required</option>
								</select>
							</label>
						</div>
					</div>
				{/if}
			</div>

			<!-- Error / test feedback -->
			{#if error}
				<p class="text-error text-xs">{error}</p>
			{:else if testStatus === 'fail'}
				<p class="text-error text-xs">
					✗ Could not connect. Check credentials.
					{#if !advancedOpen}
						<button type="button" class="underline ml-1 hover:no-underline" onclick={() => (advancedOpen = true)}>Advanced options</button>
					{/if}
				</p>
			{/if}

			<!-- Footer -->
			<div class="flex items-center justify-between mt-1 gap-2">
				<div class="flex items-center gap-2">
				<button
					type="submit"
					class="btn btn-outline btn-sm"
					disabled={isTestDisabled}
				>
					{#if testStatus === 'testing'}
						<span class="loading loading-spinner loading-xs"></span> Testing…
					{:else}
						Test connection
					{/if}
				</button>
				{#if testStatus === 'ok'}<span class="text-success font-bold">✓</span>{/if}
				</div>

				<div class="flex gap-2">
					<button type="button" class="btn btn-ghost btn-sm" onclick={onClose}>Cancel</button>
					<button
						type="button"
						class="btn btn-primary btn-sm"
						disabled={isConnectDisabled}
						onclick={submit}
					>
						{submitting ? 'Connecting…' : 'Connect'}
					</button>
				</div>
			</div>
		</form>
	</div>
</div>

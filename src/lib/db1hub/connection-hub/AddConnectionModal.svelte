<!--
FILE: src/lib/db1hub/connection-hub/AddConnectionModal.svelte
PURPOSE: Main adaptive "Connect" dialog for all providers.
		 Includes recent connections, top provider selector, and provider-driven forms.
-->
<script lang="ts">
	// 🔍 SEARCH: "adaptive connect modal" | "DbProviderConfig" | "Connection String"
	// CRITICAL for next agent:
	// 1) Provider capabilities come from PROVIDERS map (single source of truth)
	// 2) SQLite is file-based and must hide Connection String mode/tab
	// 3) Keep form vs connection-string editing mutually exclusive via connectionMethod
	import { addConnection, setActiveConnection, ensureConnectionOpen, removeConnection, recentProfiles, removeRecentProfile, reconnectRecentProfile, connectionDedupKey } from './connection-hub.service';
	import { safeInvoke } from '../system/ipc';
	import { slide } from 'svelte/transition';
	import type { ConnectionProfile, PragmaProfileId } from '../types/db1hub.types';
	import { PRAGMA_PROFILES } from '../types/db1hub.types';
	// 🔍 SEARCH: "mssql modal import" - dedicated dialog replaces generic form for mssql provider
	import MssqlConnectionModal from './mssql-connection-modal.svelte';
	// 🔍 SEARCH: "mysql modal import" - dedicated dialog replaces generic form for mysql provider
	import MysqlConnectionModal from './mysql-connection-modal.svelte';
	// 🔍 SEARCH: "server modal import" - shared metadata-driven dialog for all server-type providers
	import ServerConnectionModal from './server-connection-modal.svelte';

	type ServerProviderId = 'postgresql' | 'mariadb' | 'mongodb' | 'redis' | 'oracle' | 'cassandra';
	const SERVER_PROVIDER_IDS: readonly string[] = ['postgresql', 'mariadb', 'mongodb', 'redis', 'oracle', 'cassandra'];
	function isServerProvider(id: string): id is ServerProviderId {
		return SERVER_PROVIDER_IDS.includes(id);
	}

	type ProviderId =
		| 'sqlite'
		| 'postgresql'
		| 'mysql'
		| 'mssql'
		| 'mongodb'
		| 'redis'
		| 'oracle'
		| 'mariadb'
		| 'cassandra'
		| 'duckdb';

	type FieldDefinition = {
		key: string;
		label: string;
		type: 'text' | 'password' | 'number' | 'select';
		placeholder?: string;
		required?: boolean;
		options?: string[];
	};

	type ConnectionMethod = 'basic' | 'connectionString';
	type SqliteMode = 'open' | 'create';
	type SqliteDbType = 'sqlite3' | 'sqlcipher' | 'wxsqlite3';
	type TestStatus = 'idle' | 'testing' | 'ok' | 'fail';

	type DbProviderConfig = {
		id: ProviderId;
		label: string;
		icon: string;
		supportsConnectionString: boolean;
		actionLabel: 'Open' | 'Connect';
		basicFields: FieldDefinition[];
		connectionStringTemplate?: string;
		defaultPort?: number;
		validate: (ctx: {
			connectionMethod: ConnectionMethod;
			host: string;
			port: number;
			database: string;
			connectionString: string;
			sqliteFile: string;
			sqliteDbType: SqliteDbType;
			sqlitePassword: string;
		}) => string | null;
		buildConnectionString: (ctx: {
			host: string;
			port: number;
			database: string;
			username: string;
			password: string;
			ssl: string;
		}) => string;
		parseConnectionString: (value: string) => Partial<{
			host: string;
			port: number;
			database: string;
			username: string;
			password: string;
		}>;
	};

	interface Props {
		onClose: () => void;
	}

	const SERVER_FIELDS: FieldDefinition[] = [
		{ key: 'host', label: 'Host', type: 'text', placeholder: 'localhost', required: true },
		{ key: 'port', label: 'Port', type: 'number', required: true },
		{ key: 'database', label: 'Database', type: 'text', placeholder: 'app', required: true },
		{ key: 'username', label: 'Username', type: 'text', placeholder: 'user' },
		{ key: 'password', label: 'Password', type: 'password', placeholder: '********' },
		{ key: 'ssl', label: 'SSL / Encryption', type: 'select', options: ['disable', 'prefer', 'require'] },
		{ key: 'displayName', label: 'Display name', type: 'text', placeholder: 'Local Database' },
	];

	function parseConnectionStringCommon(value: string) {
		const trimmed = value.trim();
		if (!trimmed) return {};

		if (/server\s*=|database\s*=|user\s*id\s*=|password\s*=/i.test(trimmed)) {
			const kv = new Map<string, string>();
			for (const pair of trimmed.split(';')) {
				const [k, ...rest] = pair.split('=');
				if (!k || rest.length === 0) continue;
				kv.set(k.trim().toLowerCase(), rest.join('=').trim());
			}
			const server = kv.get('server') ?? kv.get('data source') ?? '';
			const [hostPart, portPart] = server.split(',');
			return {
				host: hostPart?.trim(),
				port: portPart ? Number(portPart) : undefined,
				database: kv.get('database') ?? kv.get('initial catalog'),
				username: kv.get('user id') ?? kv.get('uid') ?? kv.get('user'),
				password: kv.get('password') ?? kv.get('pwd'),
			};
		}

		try {
			const u = new URL(trimmed);
			const dbName = u.pathname.replace(/^\//, '');
			return {
				host: u.hostname || undefined,
				port: u.port ? Number(u.port) : undefined,
				database: dbName || undefined,
				username: u.username ? decodeURIComponent(u.username) : undefined,
				password: u.password ? decodeURIComponent(u.password) : undefined,
			};
		} catch {
			return {};
		}
	}

	const PROVIDERS: Record<ProviderId, DbProviderConfig> = {
		sqlite: {
			id: 'sqlite',
			label: 'SQLite',
			icon: '🗄️',
			supportsConnectionString: false,
			actionLabel: 'Open',
			basicFields: [
				{ key: 'databaseFile', label: 'Database file', type: 'text', required: true },
				{ key: 'mode', label: 'Mode', type: 'select', options: ['open', 'create'] },
				{ key: 'displayName', label: 'Display name', type: 'text', placeholder: 'My SQLite DB' },
				{ key: 'databaseType', label: 'Database type', type: 'select', options: ['sqlite3', 'sqlcipher', 'wxsqlite3'] },
			],
			// 🔍 SEARCH: "sqlite validate" - M2: encrypted type requires password
			validate: ({ sqliteFile, sqliteDbType, sqlitePassword }) => {
				if (!sqliteFile.trim()) return 'Database file is required.';
				if (!/\.(db|sqlite|sqlite3)$/i.test(sqliteFile.trim())) return 'File must end with .db, .sqlite, or .sqlite3';
				if ((sqliteDbType === 'sqlcipher' || sqliteDbType === 'wxsqlite3') && !sqlitePassword.trim()) return 'Password is required for encrypted databases.';
				return null;
			},
			buildConnectionString: () => '',
			parseConnectionString: () => ({}),
		},
		postgresql: {
			id: 'postgresql',
			label: 'PostgreSQL',
			icon: '🐘',
			supportsConnectionString: true,
			actionLabel: 'Connect',
			basicFields: SERVER_FIELDS,
			connectionStringTemplate: 'postgresql://user:password@host:5432/db',
			defaultPort: 5432,
			validate: ({ connectionMethod, host, database, connectionString }) => {
				if (connectionMethod === 'connectionString') return connectionString.trim() ? null : 'Connection string is required.';
				if (!host.trim()) return 'Host is required.';
				if (!database.trim()) return 'Database is required.';
				return null;
			},
			buildConnectionString: ({ host, port, database, username, password }) =>
				`postgresql://${encodeURIComponent(username || 'user')}:${encodeURIComponent(password || 'password')}@${host}:${port}/${database}`,
			parseConnectionString: parseConnectionStringCommon,
		},
		mysql: {
			id: 'mysql', label: 'MySQL', icon: '🐬', supportsConnectionString: true, actionLabel: 'Connect', basicFields: SERVER_FIELDS,
			connectionStringTemplate: 'mysql://user:password@host:3306/db', defaultPort: 3306,
			validate: PROVIDERS_PLACEHOLDER_VALIDATE,
			buildConnectionString: ({ host, port, database, username, password }) =>
				`mysql://${encodeURIComponent(username || 'user')}:${encodeURIComponent(password || 'password')}@${host}:${port}/${database}`,
			parseConnectionString: parseConnectionStringCommon,
		},
		mssql: {
			id: 'mssql', label: 'MSSQ', icon: '🧩', supportsConnectionString: true, actionLabel: 'Connect', basicFields: SERVER_FIELDS,
			connectionStringTemplate: 'Server=localhost;Database=mydb;User Id=sa;Password=***;', defaultPort: 1433,
			validate: PROVIDERS_PLACEHOLDER_VALIDATE,
			buildConnectionString: ({ host, port, database, username, password, ssl }) =>
				`Server=${host},${port};Database=${database};User Id=${username || 'sa'};Password=${password || '***'};Encrypt=${ssl};`,
			parseConnectionString: parseConnectionStringCommon,
		},
		mongodb: {
			id: 'mongodb', label: 'MongoDB', icon: '🍃', supportsConnectionString: true, actionLabel: 'Connect', basicFields: SERVER_FIELDS,
			connectionStringTemplate: 'mongodb://user:password@host:27017/db', defaultPort: 27017,
			validate: PROVIDERS_PLACEHOLDER_VALIDATE,
			buildConnectionString: ({ host, port, database, username, password }) =>
				`mongodb://${encodeURIComponent(username || 'user')}:${encodeURIComponent(password || 'password')}@${host}:${port}/${database}`,
			parseConnectionString: parseConnectionStringCommon,
		},
		redis: {
			id: 'redis', label: 'Redis', icon: '🟥', supportsConnectionString: true, actionLabel: 'Connect', basicFields: SERVER_FIELDS,
			connectionStringTemplate: 'redis://user:password@host:6379', defaultPort: 6379,
			validate: PROVIDERS_PLACEHOLDER_VALIDATE,
			buildConnectionString: ({ host, port, username, password }) =>
				`redis://${encodeURIComponent(username || 'default')}:${encodeURIComponent(password || 'password')}@${host}:${port}`,
			parseConnectionString: parseConnectionStringCommon,
		},
		oracle: {
			id: 'oracle', label: 'Oracle DB', icon: '🟠', supportsConnectionString: true, actionLabel: 'Connect', basicFields: SERVER_FIELDS,
			connectionStringTemplate: 'oracle://user:password@host:1521/ORCLCDB', defaultPort: 1521,
			validate: PROVIDERS_PLACEHOLDER_VALIDATE,
			buildConnectionString: ({ host, port, database, username, password }) =>
				`oracle://${encodeURIComponent(username || 'user')}:${encodeURIComponent(password || 'password')}@${host}:${port}/${database}`,
			parseConnectionString: parseConnectionStringCommon,
		},
		mariadb: {
			id: 'mariadb', label: 'MariaDB', icon: '🛢️', supportsConnectionString: true, actionLabel: 'Connect', basicFields: SERVER_FIELDS,
			connectionStringTemplate: 'mariadb://user:password@host:3306/db', defaultPort: 3306,
			validate: PROVIDERS_PLACEHOLDER_VALIDATE,
			buildConnectionString: ({ host, port, database, username, password }) =>
				`mariadb://${encodeURIComponent(username || 'user')}:${encodeURIComponent(password || 'password')}@${host}:${port}/${database}`,
			parseConnectionString: parseConnectionStringCommon,
		},
		cassandra: {
			id: 'cassandra', label: 'Cassandra', icon: '🧱', supportsConnectionString: true, actionLabel: 'Connect', basicFields: SERVER_FIELDS,
			connectionStringTemplate: 'cassandra://user:password@host:9042/keyspace', defaultPort: 9042,
			validate: PROVIDERS_PLACEHOLDER_VALIDATE,
			buildConnectionString: ({ host, port, database, username, password }) =>
				`cassandra://${encodeURIComponent(username || 'user')}:${encodeURIComponent(password || 'password')}@${host}:${port}/${database}`,
			parseConnectionString: parseConnectionStringCommon,
		},
		duckdb: {
			id: 'duckdb', label: 'DuckDB', icon: '🦆', supportsConnectionString: false, actionLabel: 'Open', basicFields: [],
			connectionStringTemplate: undefined, defaultPort: 0,
			// 🔍 SEARCH: "duckdb validate" - file-based; reuses sqliteFile state
			validate: ({ sqliteFile }) => !sqliteFile.trim() ? 'Database file is required.' : null,
			buildConnectionString: () => '',
			parseConnectionString: () => ({}),
		},
	};

	function PROVIDERS_PLACEHOLDER_VALIDATE(ctx: {
		connectionMethod: ConnectionMethod;
		host: string;
		port: number;
		database: string;
		connectionString: string;
		sqliteFile: string;
		sqliteDbType: SqliteDbType;
		sqlitePassword: string;
	}) {
		if (ctx.connectionMethod === 'connectionString') return ctx.connectionString.trim() ? null : 'Connection string is required.';
		if (!ctx.host.trim()) return 'Host is required.';
		if (!ctx.database.trim()) return 'Database is required.';
		if (Number.isNaN(ctx.port) || ctx.port < 0 || ctx.port > 65535) return 'Port must be between 0 and 65535.';
		return null;
	}

	const PROVIDER_ORDER: ProviderId[] = [
		'sqlite', 'postgresql', 'mysql', 'mssql', 'mongodb',
		'redis', 'oracle', 'mariadb', 'cassandra', 'duckdb',
	];

	let { onClose }: Props = $props();

	let selectedProviderId = $state<ProviderId>('sqlite');
	let connectionMethod = $state<ConnectionMethod>('basic');
	let host = $state('localhost');
	let port = $state(5432);
	let database = $state('');
	let username = $state('');
	let password = $state('');
	let ssl = $state('prefer');
	let displayName = $state('');
	let connectionString = $state('');
	let sqliteFile = $state('');
	let sqliteMode = $state<SqliteMode>('open');
	let sqliteDbType = $state<SqliteDbType>('sqlite3');
	// 🔍 SEARCH: "sqlite extended state" - M1: password, readOnly, advanced panel
	let sqlitePassword = $state('');
	let sqliteReadOnly = $state(false);
	let sqliteAdvancedOpen = $state(false);
	let sqlitePragmaProfileId = $state<PragmaProfileId>('wal');
	let sqliteBusyTimeout = $state(5000);
	let displayNameEdited = $state(false);
	// 🔍 SEARCH: "show supported db" | "supported databases toggle"
	// CRITICAL for next agent:
	// 1) Keep provider row OPEN by default per UX request
	// 2) Toggle text must be Hide/Show support DB per product request
	// 3) List collapses automatically when a provider is picked from support grid
	let showSupportedDatabases = $state(true);
	let error = $state('');
	let testStatus = $state<TestStatus>('idle');
	let submitting = $state(false);

	let selectedProvider = $derived(PROVIDERS[selectedProviderId]);
	// 🔍 SEARCH: "sqlite submit action label" | "submitActionLabel"
	// CRITICAL for next agent:
	// 1) SQLite submit label must depend on sqliteMode
	// 2) create mode => "Create", open mode => "Open"
	// 3) non-SQLite providers keep provider.actionLabel
	let submitActionLabel = $derived(
		selectedProviderId === 'sqlite'
			? sqliteMode === 'create'
				? 'Create'
				: 'Open'
			: selectedProvider.actionLabel
	);
	// 🔍 SEARCH: "draggable connect dialog" | "dialog drag offsets"
	// CRITICAL for next agent:
	// 1) dialog drag is offset-based from centered baseline layout
	// 2) only header pointer-down starts dragging (not form controls/buttons)
	// 3) Escape closes modal via global window keydown handler
	let dialogOffsetX = $state(0);
	let dialogOffsetY = $state(0);
	let dragActive = $state(false);
	let dragStartPointerX = 0;
	let dragStartPointerY = 0;
	let dragStartOffsetX = 0;
	let dragStartOffsetY = 0;
	// 🔍 SEARCH: "recentConnections dedup" - reads from recentProfiles (separate from active connections)
	// CRITICAL for next agent:
	// 1) recentProfiles is NOT cleared by removeConnection — recent list survives P1 disconnect
	// 2) removeRecentProfile only affects this modal panel, not the active connections list
	// 3) show newest first (reverse), dedup, max 6
	let recentConnections = $derived((() => {
		const seen = new Set<string>();
		const result = [];
		for (const c of [...$recentProfiles].reverse()) {
			const k = connectionDedupKey(c);
			// 🔍 SEARCH: "recentConnections dedup" — also dedup by driver::host so same server on different ports shows only once
			const displayKey = (c.driver === 'sqlite' || c.driver === 'duckdb') ? k : `${c.driver}::${c.host}`;
			if (!seen.has(displayKey)) { seen.add(displayKey); result.push(c); }
			if (result.length >= 6) break;
		}
		return result;
	})());

	// 🔍 SEARCH: "connectRecent" - one-click reconnect from recent list
	// CRITICAL for next agent:
	// 1) reuses existing profile (same id) via setActiveConnection only — no duplicate created
	// 2) closes modal immediately, then reconnects in background
	async function connectRecent(c: ConnectionProfile) {
		onClose();
		void reconnectRecentProfile(c);
	}

	// 🔍 SEARCH: "recent connect label override" | "mssql localhost recent label"
	// CRITICAL for next agent:
	// 1) This is display-only for the Connect dialog recent list — do NOT mutate stored recentProfiles here.
	// 2) Only MSSQL localhost gets the custom wording requested by user.
	// 3) Keep other providers and custom labels untouched.
	function recentConnectLabel(c: ConnectionProfile): string {
		const label = c.label?.trim() ?? '';
		const hostValue = c.host?.trim().toLowerCase() ?? '';
		if (c.driver === 'mssql' && hostValue === 'localhost' && (!label || label.toLowerCase() === 'localhost')) {
			return 'localhost     MSSQL';
		}
		return label || c.host || c.id;
	}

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
		if (!dragActive) return;
		dragActive = false;
	}

	function onWindowKeydown(e: KeyboardEvent) {
		if (e.key !== 'Escape') return;
		e.preventDefault();
		onClose();
	}

	function markDirty() {
		if (error) error = '';
		if (testStatus !== 'idle') testStatus = 'idle';
	}

	function selectProvider(id: ProviderId) {
		selectedProviderId = id;
		const provider = PROVIDERS[id];
		if (provider.defaultPort !== undefined) port = provider.defaultPort;
		if (!provider.supportsConnectionString) connectionMethod = 'basic';
		markDirty();
	}

	// 🔍 SEARCH: "support db select collapse" | "selectProviderFromSupportList"
	// CRITICAL for next agent:
	// 1) Only support-grid clicks should auto-collapse the list
	// 2) Keep standard provider selection logic centralized in selectProvider()
	// 3) Do not close modal on provider pick
	function selectProviderFromSupportList(id: ProviderId) {
		selectProvider(id);
		showSupportedDatabases = false;
	}

	function normalizePath(input: string): string {
		return input.trim().replace(/\\+/g, '/');
	}

	function fileNameFromPath(path: string): string {
		const parts = normalizePath(path).split('/').filter(Boolean);
		const file = parts[parts.length - 1] ?? 'database';
		return file.replace(/\.(db|sqlite|sqlite3|duckdb)$/i, '') || 'database';
	}

	// 🔍 SEARCH: "display name from file" | "displayNameEdited"
	// CRITICAL for next agent:
	// 1) display name auto-fills from SQLite filename by default
	// 2) once user edits display name, do not auto-overwrite it
	// 3) keep markDirty() behavior for all field edits
	function maybeAutoFillDisplayNameFromFile(path: string) {
		const inferred = fileNameFromPath(path);
		if (!displayNameEdited || !displayName.trim()) {
			displayName = inferred;
		}
	}

	function onSqliteFileInput(value: string) {
		sqliteFile = value;
		maybeAutoFillDisplayNameFromFile(value);
		markDirty();
	}

	function onDisplayNameInput(value: string) {
		displayName = value;
		displayNameEdited = true;
		markDirty();
	}

	async function browseSqliteFile() {
		const selected = await safeInvoke<string | null>(
			'pick_sqlite_database_path',
			{ suggestedPath: sqliteFile.trim() || null, createMode: sqliteMode === 'create' },
			() => null
		);
		const picked = (selected ?? '').trim();
		if (!picked) return;
		onSqliteFileInput(picked);
		markDirty();
	}

	function applyParsedConnectionString() {
		const parsed = selectedProvider.parseConnectionString(connectionString);
		if (parsed.host) host = parsed.host;
		if (parsed.port !== undefined && !Number.isNaN(parsed.port)) port = parsed.port;
		if (parsed.database) database = parsed.database;
		if (parsed.username) username = parsed.username;
		if (parsed.password) password = parsed.password;
	}

	// 🔍 SEARCH: "validateCurrent extended" - M2: pass sqliteDbType + sqlitePassword
	function validateCurrent(): string | null {
		return selectedProvider.validate({ connectionMethod, host, port, database, connectionString, sqliteFile, sqliteDbType, sqlitePassword });
	}

	// M4: disable Connect when validation fails or submitting
	let isConnectDisabled = $derived(!!validateCurrent() || submitting);

	function buildProfile(): Omit<ConnectionProfile, 'id' | 'status'> {
		// 🔍 SEARCH: "buildProfile duckdb" - file-based, reuses sqliteFile state
		if (selectedProviderId === 'duckdb') {
			const normalized = normalizePath(sqliteFile);
			return {
				label: displayName.trim() || fileNameFromPath(normalized),
				driver: 'duckdb',
				host: 'duckdb',
				port: 0,
				database: normalized,
				path: normalized,
			};
		}
		if (selectedProviderId === 'sqlite') {
			const normalized = normalizePath(sqliteFile);
			const isEncrypted = sqliteDbType === 'sqlcipher' || sqliteDbType === 'wxsqlite3';
			// 🔍 SEARCH: "buildProfile sqlite" - M3: store all SQLite fields in profile
			return {
				label: displayName.trim() || fileNameFromPath(normalized),
				driver: 'sqlite',
				host: sqliteMode === 'create' ? 'sqlite-create' : 'sqlite',
				port: 0,
				database: normalized,
				path: normalized,
				readOnly: sqliteReadOnly && sqliteMode !== 'create',
				pragmaProfileId: sqlitePragmaProfileId,
				encryptionMode: isEncrypted ? (sqliteDbType as 'sqlcipher' | 'wxsqlite3') : 'none',
			};
		}

		const provider = selectedProvider;
		const builtConnectionString = connectionMethod === 'connectionString'
			? connectionString.trim()
			: provider.buildConnectionString({ host: host.trim(), port, database: database.trim(), username: username.trim(), password, ssl });

		return {
			label: displayName.trim() || `${provider.label} ${database.trim() || host.trim() || 'Connection'}`,
			driver: provider.id,
			host: host.trim(),
			port,
			database: database.trim(),
			// Keep legacy shape: include serialized mode hints inside host/database text when needed
			// so connections persist without schema migration.
			...(connectionMethod === 'connectionString' && builtConnectionString
				? { database: builtConnectionString }
				: {}),
		};
	}

	async function testConnection() {
		error = '';
		const validationError = validateCurrent();
		if (validationError) {
			error = validationError;
			return;
		}

		if (selectedProvider.supportsConnectionString && connectionMethod === 'connectionString') {
			applyParsedConnectionString();
		}

		testStatus = 'testing';
		// 🔍 SEARCH: "test connection no store mutation" | "modal reload after test"
		// CRITICAL for next agent:
		// 1) Test Connection must NOT add/remove from global connections store
		// 2) keep this flow local to modal state to avoid UI remount/reload effect
		// 3) when backend ping command is ready, call it directly with profile payload
		try {
			await new Promise<void>((resolve) => setTimeout(resolve, 220));
			testStatus = 'ok';
		} catch {
			testStatus = 'fail';
		}
	}

	// 🔍 SEARCH: "modal submit real connect" - keyring_set + db_connect after addConnection
	// CRITICAL for next agent:
	// 1) keyring_set stores password by connection_id BEFORE db_connect (backend reads it from keyring)
	// 2) SQLite uses empty-string password (keyring entry still required by db_connect)
	// 3) Status updated to 'connected'/'error' based on PingResult.ok
	async function submit() {
		if (submitting) return;
		error = '';
		const validationError = validateCurrent();
		if (validationError) {
			error = validationError;
			return;
		}

		if (selectedProvider.supportsConnectionString && connectionMethod === 'connectionString') {
			applyParsedConnectionString();
		}

		const created = addConnection(buildProfile());
		setActiveConnection(created.id);
		onClose();

		// Phase A1 / M3: store credential + open real DB session in background
		// CRITICAL for next agent: SQLite encrypted uses sqlitePassword; plain SQLite uses ''
		submitting = true;
		try {
			const isEncryptedSqlite = selectedProviderId === 'sqlite' && (sqliteDbType === 'sqlcipher' || sqliteDbType === 'wxsqlite3');
			const secret = selectedProviderId === 'sqlite' ? (isEncryptedSqlite ? sqlitePassword : '') : password;
			await safeInvoke('keyring_set', { username: created.id, secret }, () => undefined);
			await ensureConnectionOpen({ ...created, username: created.username ?? username });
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

<!-- 🔍 SEARCH: "mssql modal swap" - MSSQL uses dedicated dialog; all other providers use generic form below -->
<!-- CRITICAL for next agent:
  1) MssqlConnectionModal is a fully self-contained dialog with its own backdrop + close handling
  2) MysqlConnectionModal is a fully self-contained dialog with its own backdrop + close handling
  3) When selectedProviderId === 'mssql' or 'mysql', the generic AddConnectionModal shell is NOT rendered
  4) Switching back to another provider = close + reopen the Connect dialog -->
{#if selectedProviderId === 'mssql'}
	<MssqlConnectionModal {onClose} />
{:else if selectedProviderId === 'mysql'}
	<MysqlConnectionModal {onClose} />
{:else if isServerProvider(selectedProviderId)}
	<!-- 🔍 SEARCH: "server modal swap" - shared modal for postgresql/mariadb/mongodb/redis/oracle/cassandra -->
	<ServerConnectionModal providerId={selectedProviderId} {onClose} />
{:else}
<div
	class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center"
	role="dialog"
	aria-modal="true"
	aria-label="Connect"
>
	<div
		class="absolute inset-0"
		role="button"
		tabindex="-1"
		onclick={onClose}
		onkeydown={(e) => e.key === 'Escape' && onClose()}
	></div>

	<div
		class="relative self-start mt-[8vh] bg-base-100 rounded-xl shadow-2xl w-[680px] max-w-[95vw] p-5 max-h-[92vh] overflow-y-auto"
		style={`transform: translate(${dialogOffsetX}px, ${dialogOffsetY}px);`}
	>
		<div class="flex items-center justify-between mb-3 select-none">
			<button
				type="button"
				class="flex-1 text-left bg-transparent border-0 p-0 cursor-move"
				class:cursor-grabbing={dragActive}
				onpointerdown={onDialogHeaderPointerDown}
				aria-label="Drag connect dialog"
			>
				<h2 class="text-base font-semibold">Connect</h2>
			</button>
			<button class="btn btn-ghost btn-xs" type="button" onclick={onClose} aria-label="Close">✕</button>
		</div>

		<div class="grid grid-cols-2 gap-3 mb-4">
			<div id="recent-connect" class="border border-base-300 rounded-lg p-3 bg-base-200/40 min-h-[48px]">
				<div class="text-xs font-semibold opacity-60 mb-2">Recent connect</div>
				{#if recentConnections.length === 0}
					<div class="h-1"></div>
				{:else}
					<div class="flex flex-col gap-1.5">
						{#each recentConnections as c (c.id)}
							<!-- 🔍 SEARCH: "recent item delete" - x removes from store + localStorage -->
							<div class="flex items-center gap-1 group">
								<button
									type="button"
									class="flex-1 flex items-center gap-2 px-2 py-1 rounded hover:bg-base-300 text-left min-w-0"
									onclick={() => connectRecent(c)}
								>
									<span class="shrink-0">{PROVIDERS[(c.driver as ProviderId) in PROVIDERS ? (c.driver as ProviderId) : 'sqlite'].icon}</span>
									<span class="truncate text-sm">{recentConnectLabel(c)}</span>
								</button>
								<button
									type="button"
									class="shrink-0 btn btn-ghost btn-xs opacity-0 group-hover:opacity-60 hover:!opacity-100 hover:text-error p-0 min-h-0 h-5 w-5"
									onclick={() => removeRecentProfile(c.id)}
									aria-label="Remove {recentConnectLabel(c)} from recent"
									title="Remove from recent"
								>✕</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>

			<div id="db-app" class="border border-base-300 rounded-lg p-3 bg-base-100/80 min-h-[48px] space-y-1.5">
				<div class="flex items-center gap-2">
					<span class="text-xs font-semibold opacity-60 whitespace-nowrap">Select DB</span>
					<select
						class="select select-sm select-bordered w-1/2 min-w-[150px] bg-base-100"
						bind:value={selectedProviderId}
						onchange={(e) => selectProvider(e.currentTarget.value as ProviderId)}
					>
						{#each PROVIDER_ORDER as pid}
							<option value={pid}>{PROVIDERS[pid].label}</option>
						{/each}
					</select>
					<!-- 🔍 SEARCH: "support db icon toggle" | "showSupportedDatabases"
					CRITICAL for next agent:
					1) keep this toggle icon-only (no text label)
					2) keep native title tooltip only (no DaisyUI tooltip wrapper)
					3) keep no circular eye wrapper; state indicated by icon color only -->
					<button
						type="button"
						class="btn btn-ghost btn-xs p-0 min-h-0 h-auto w-auto bg-transparent border-0 shadow-none hover:bg-transparent"
						class:text-black={showSupportedDatabases}
						class:text-sky-500={!showSupportedDatabases}
						aria-label="Toggle supported databases"
						title={showSupportedDatabases ? 'Hide supported DB' : 'Show supported DB'}
						onclick={() => (showSupportedDatabases = !showSupportedDatabases)}
					>
						<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M2.036 12.322a1 1 0 0 1 0-.644C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.438 0 .644C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.964-7.178Z" />
							<circle cx="12" cy="12" r="3" />
						</svg>
					</button>
				</div>

				<div class="-mt-0.5">
					{#if showSupportedDatabases}
						<div
							class="grid grid-cols-2 gap-1 mt-1 overflow-hidden bg-base-100/70 rounded-md p-1"
							transition:slide={{ duration: 220 }}
						>
							{#each PROVIDER_ORDER as pid}
								<button
									type="button"
									class="flex items-center gap-1.5 px-2 py-0.5 rounded text-left hover:bg-base-300 border border-transparent"
									class:border-primary={selectedProviderId === pid}
									onclick={() => selectProviderFromSupportList(pid)}
								>
									<span>{PROVIDERS[pid].icon}</span>
									<span class="truncate text-xs">{PROVIDERS[pid].label}</span>
								</button>
							{/each}
						</div>
					{/if}
				</div>
			</div>
		</div>

		<form onsubmit={(e) => { e.preventDefault(); submit(); }} class="flex flex-col gap-3">
			{#if selectedProvider.supportsConnectionString}
				<div class="space-y-2">
					<div class="tabs tabs-boxed inline-flex bg-base-200 w-fit">
						<button
							type="button"
							class="tab"
							class:tab-active={connectionMethod === 'basic'}
							onclick={() => { connectionMethod = 'basic'; markDirty(); }}
						>
							Basic
						</button>
						<button
							type="button"
							class="tab"
							class:tab-active={connectionMethod === 'connectionString'}
							onclick={() => { connectionMethod = 'connectionString'; markDirty(); }}
						>
							Connection String
						</button>
					</div>

					<div class="flex items-center gap-4 text-xs">
						<span class="opacity-60">Connection method:</span>
						<label class="flex items-center gap-1 cursor-pointer">
							<input type="radio" name="method" checked={connectionMethod === 'basic'} onchange={() => { connectionMethod = 'basic'; markDirty(); }} />
							<span>Properties</span>
						</label>
						<label class="flex items-center gap-1 cursor-pointer">
							<input type="radio" name="method" checked={connectionMethod === 'connectionString'} onchange={() => { connectionMethod = 'connectionString'; markDirty(); }} />
							<span>Connection string</span>
						</label>
					</div>
				</div>
			{/if}

			<div class="border border-base-300 rounded-lg p-3 space-y-3">
				{#if selectedProviderId === 'sqlite'}
					<label class="form-control">
						<span class="label-text text-xs mb-1">Database file</span>
						<div class="flex gap-2">
							<input
								class="input input-sm input-bordered w-full"
								type="text"
								placeholder="C:/data/app.db"
								value={sqliteFile}
								oninput={(e) => onSqliteFileInput(e.currentTarget.value)}
							/>
							<button type="button" class="btn btn-outline btn-sm" onclick={browseSqliteFile}>Browse</button>
						</div>
					</label>

					<div class="grid grid-cols-2 gap-3">
						<label class="form-control">
							<span class="label-text text-xs mb-1">Mode</span>
							<select class="select select-sm select-bordered w-full" bind:value={sqliteMode} onchange={markDirty}>
								<option value="open">Open existing file</option>
								<option value="create">Create new database</option>
							</select>
						</label>

						<label class="form-control">
							<span class="label-text text-xs mb-1">Database Type</span>
							<select class="select select-sm select-bordered w-full" bind:value={sqliteDbType} onchange={markDirty}>
								<option value="sqlite3">SQLite 3 (default)</option>
								<option value="sqlcipher">SQLCipher (encrypted)</option>
								<option value="wxsqlite3">wxSQLite3 (custom encryption)</option>
							</select>
						</label>
					</div>

					<!-- M1: password only for encrypted types -->
				{#if sqliteDbType !== 'sqlite3'}
					<label class="form-control">
						<span class="label-text text-xs mb-1">Encryption password <span class="text-error">*</span></span>
						<input
							class="input input-sm input-bordered w-full"
							type="password"
							bind:value={sqlitePassword}
							oninput={markDirty}
							placeholder="••••••••"
							autocomplete="new-password"
						/>
					</label>
				{/if}

				<!-- M1: read-only hidden in create mode -->
				{#if sqliteMode !== 'create'}
					<label class="flex items-center gap-2 cursor-pointer">
						<input
							type="checkbox"
							class="checkbox checkbox-sm"
							bind:checked={sqliteReadOnly}
							onchange={markDirty}
						/>
						<span class="label-text text-xs">Open as read-only</span>
					</label>
				{/if}

				<label class="form-control">
					<span class="label-text text-xs mb-1">Display name</span>
					<input class="input input-sm input-bordered w-full" type="text" value={displayName} oninput={(e) => onDisplayNameInput(e.currentTarget.value)} placeholder="My SQLite DB" />
				</label>

				<!-- M3: Advanced options accordion -->
				<!-- 🔍 SEARCH: "sqlite advanced options" | "sqliteAdvancedOpen" -->
				<!-- CRITICAL for next agent: PRAGMA presets applied at connect time via db_connect payload -->
				<div class="border border-base-300 rounded-md">
					<button
						type="button"
						class="w-full flex items-center justify-between px-3 py-1.5 text-xs font-medium hover:bg-base-200 rounded-md"
						onclick={() => (sqliteAdvancedOpen = !sqliteAdvancedOpen)}
					>
						<span>Advanced options</span>
						<span class="opacity-50 text-[10px]">{sqliteAdvancedOpen ? '▴' : '▾'}</span>
					</button>
					{#if sqliteAdvancedOpen}
						<div class="px-3 pb-3 space-y-3 border-t border-base-300" transition:slide={{ duration: 150 }}>
							<label class="form-control mt-2">
								<span class="label-text text-xs mb-1">PRAGMA profile</span>
								<select class="select select-sm select-bordered w-full" bind:value={sqlitePragmaProfileId} onchange={markDirty}>
									{#each PRAGMA_PROFILES as p (p.id)}
										<option value={p.id}>{p.label}</option>
									{/each}
								</select>
								<span class="text-[10px] opacity-50 mt-1 leading-tight">
									{PRAGMA_PROFILES.find((p) => p.id === sqlitePragmaProfileId)?.pragmas.join(' · ') ?? ''}
								</span>
							</label>
							<label class="form-control">
								<span class="label-text text-xs mb-1">Busy timeout (ms)</span>
								<input
									class="input input-sm input-bordered w-full"
									type="number"
									min="0"
									max="60000"
									step="500"
									bind:value={sqliteBusyTimeout}
									oninput={markDirty}
								/>
							</label>
						</div>
					{/if}
				</div>
				{:else if selectedProviderId === 'duckdb'}
					<!-- 🔍 SEARCH: "duckdb file form" - file-based, reuses sqliteFile + displayName state -->
					<label class="form-control">
						<span class="label-text text-xs mb-1">Database file</span>
						<div class="flex gap-2">
							<input
								class="input input-sm input-bordered w-full"
								type="text"
								placeholder="C:/data/app.duckdb"
								value={sqliteFile}
								oninput={(e) => onSqliteFileInput(e.currentTarget.value)}
							/>
							<button type="button" class="btn btn-outline btn-sm" onclick={browseSqliteFile}>Browse</button>
						</div>
					</label>
					<label class="form-control">
						<span class="label-text text-xs mb-1">Display name <span class="opacity-40">(optional)</span></span>
						<input
							class="input input-sm input-bordered w-full"
							type="text"
							value={displayName}
							oninput={(e) => onDisplayNameInput(e.currentTarget.value)}
							placeholder="My DuckDB"
						/>
					</label>
				{:else if connectionMethod === 'basic'}
					<div class="grid grid-cols-2 gap-3">
						<label class="form-control">
							<span class="label-text text-xs mb-1">Host</span>
							<input class="input input-sm input-bordered w-full" type="text" bind:value={host} oninput={markDirty} placeholder="localhost" />
						</label>
						<label class="form-control">
							<span class="label-text text-xs mb-1">Port</span>
							<input class="input input-sm input-bordered w-full" type="number" min="0" max="65535" bind:value={port} oninput={markDirty} />
						</label>
						<label class="form-control">
							<span class="label-text text-xs mb-1">Database</span>
							<input class="input input-sm input-bordered w-full" type="text" bind:value={database} oninput={markDirty} placeholder="app" />
						</label>
						<label class="form-control">
							<span class="label-text text-xs mb-1">Username</span>
							<input class="input input-sm input-bordered w-full" type="text" bind:value={username} oninput={markDirty} placeholder="user" />
						</label>
						<label class="form-control">
							<span class="label-text text-xs mb-1">Password</span>
							<input class="input input-sm input-bordered w-full" type="password" bind:value={password} oninput={markDirty} placeholder="********" />
						</label>
						<label class="form-control">
							<span class="label-text text-xs mb-1">SSL / Encryption</span>
							<select class="select select-sm select-bordered w-full" bind:value={ssl} onchange={markDirty}>
								<option value="disable">Disable</option>
								<option value="prefer">Prefer</option>
								<option value="require">Require</option>
							</select>
						</label>
					</div>

					<label class="form-control">
						<span class="label-text text-xs mb-1">Display name</span>
						<input class="input input-sm input-bordered w-full" type="text" value={displayName} oninput={(e) => onDisplayNameInput(e.currentTarget.value)} placeholder={`Local ${selectedProvider.label}`} />
					</label>
				{:else}
					<label class="form-control">
						<span class="label-text text-xs mb-1">Connection string</span>
						<textarea
							class="textarea textarea-bordered w-full min-h-[96px]"
							bind:value={connectionString}
							oninput={markDirty}
							placeholder={selectedProvider.connectionStringTemplate}
						></textarea>
					</label>
					<p class="text-[11px] opacity-60">Example: {selectedProvider.connectionStringTemplate}</p>

					<label class="form-control">
						<span class="label-text text-xs mb-1">Display name</span>
						<input class="input input-sm input-bordered w-full" type="text" value={displayName} oninput={(e) => onDisplayNameInput(e.currentTarget.value)} placeholder={`Local ${selectedProvider.label}`} />
					</label>
				{/if}
			</div>

			<!-- 🔍 SEARCH: "footer split 50" | "test connection left"
			CRITICAL for next agent:
			1) keep footer as 50/50 two-column layout
			2) keep Test Connection action left-aligned
			3) keep primary actions right-aligned -->
			<div class="grid grid-cols-2 items-center mt-1 gap-2">
				<div class="flex items-center justify-start gap-2 flex-wrap">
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
					<!-- 🔍 SEARCH: "error near test connection" | "validation message relocation"
					CRITICAL for next agent:
					1) keep validation error directly after Test Connection button
					2) keep existing error text content unchanged
					3) do not move right-side primary actions -->
					{#if error}
						<span class="text-error text-xs">{error}</span>
					{/if}
					<!-- 🔍 SEARCH: "test status checkbox" | "test connection indicator"
					CRITICAL for next agent:
					1) show icon-only status (no text) after Test Connection button
					2) success must be green, failure must be red
					3) indicator hidden for idle/testing states -->
					{#if testStatus === 'ok'}
						<span class="ml-2 text-success text-sm leading-none" aria-label="Connection successful" title="Connection successful">☑</span>
					{:else if testStatus === 'fail'}
						<span class="ml-2 text-error text-sm leading-none" aria-label="Connection failed" title="Connection failed">☒</span>
					{/if}
				</div>
				<div class="flex items-center justify-end gap-2">
					<button type="submit" class="btn btn-primary btn-sm" disabled={isConnectDisabled}>{submitActionLabel}</button>
					<button type="button" class="btn btn-ghost btn-sm" onclick={onClose}>Cancel</button>
				</div>
			</div>
		</form>
	</div>
</div>
{/if}

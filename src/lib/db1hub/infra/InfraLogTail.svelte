<!--
FILE: src/lib/db1hub/infra/InfraLogTail.svelte
PURPOSE: P3 live log tail for infra-monitor pack.
         Streams mock log entries every ~1.5s. Level + host filter. Auto-scroll toggle. Pause/Resume.
-->
<script lang="ts">
	import { onMount } from 'svelte';

	// 🔍 SEARCH: InfraLogTail live log stream state
	type LogLevel = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG';

	interface LogEntry {
		id: number;
		ts: string;
		level: LogLevel;
		host: string;
		msg: string;
	}

	const HOSTS  = ['db-primary', 'db-replica-1', 'db-replica-2', 'pgbouncer'];
	const MSGS: Record<LogLevel, string[]> = {
		ERROR: [
			'connection refused to 192.168.1.10:5432',
			'FATAL: role "app" does not exist',
			'unexpected EOF on client connection',
			'out of shared memory',
		],
		WARN: [
			'slow query detected (3421ms): SELECT * FROM logs',
			'checkpoint request scheduled',
			'replication slot lag exceeds 1GB',
			'autovacuum: table public.events needs vacuum',
		],
		INFO: [
			'connection received: host=10.0.0.5 port=49382',
			'checkpoint starting: immediate',
			'checkpoint complete: wrote 128 buffers',
			'database system is ready to accept connections',
		],
		DEBUG: [
			'pgss_store: kind=SELECT query="SELECT id FROM users"',
			'lock acquired on relation 16394',
			'cache hit ratio: 99.2%',
			'transaction started: xid=123456',
		],
	};

	const LEVEL_WEIGHTS: { level: LogLevel; w: number }[] = [
		{ level: 'ERROR', w: 5 },
		{ level: 'WARN',  w: 15 },
		{ level: 'INFO',  w: 55 },
		{ level: 'DEBUG', w: 25 },
	];

	function pickLevel(): LogLevel {
		const r = Math.random() * 100;
		let acc = 0;
		for (const { level, w } of LEVEL_WEIGHTS) {
			acc += w;
			if (r < acc) return level;
		}
		return 'INFO';
	}

	function makeEntry(id: number): LogEntry {
		const level = pickLevel();
		const msgs  = MSGS[level];
		return {
			id,
			ts:    new Date().toISOString().replace('T', ' ').slice(0, 23),
			level,
			host:  HOSTS[Math.floor(Math.random() * HOSTS.length)],
			msg:   msgs[Math.floor(Math.random() * msgs.length)],
		};
	}

	// 🔍 SEARCH: log filter state + auto-scroll
	let levelFilter: LogLevel | 'ALL' = $state('ALL');
	let hostFilter: string = $state('ALL');
	let autoScroll: boolean = $state(true);
	let paused: boolean = $state(false);
	let logEndEl: HTMLDivElement | undefined = $state();

	const MAX_ENTRIES = 500;
	let counter = 0;

	// Seed initial entries inside a function to avoid Svelte5 $state_referenced_locally warning
	function seedEntries(): LogEntry[] {
		const init: LogEntry[] = [];
		for (let i = 0; i < 30; i++) init.push(makeEntry(counter++));
		return init;
	}

	let entries: LogEntry[] = $state(seedEntries());

	$effect(() => {
		if (autoScroll && logEndEl) {
			logEndEl.scrollIntoView({ behavior: 'smooth' });
		}
	});

	// CRITICAL for next agent: replace mock tick with safeInvoke('db1_infra_logs_stream', { limit: 20 }) poll
	let timer: ReturnType<typeof setInterval> | null = null;

	onMount(() => {
		timer = setInterval(() => {
			if (paused) return;
			const batch = Array.from({ length: Math.ceil(Math.random() * 3) }, () => makeEntry(counter++));
			entries = [...entries.slice(-MAX_ENTRIES + batch.length), ...batch];
		}, 1500);
		return () => { if (timer) clearInterval(timer); };
	});

	let visible = $derived(
		entries.filter((e) =>
			(levelFilter === 'ALL' || e.level === levelFilter) &&
			(hostFilter === 'ALL' || e.host === hostFilter)
		)
	);

	const LEVEL_CLS: Record<LogLevel, string> = {
		ERROR: 'text-error font-semibold',
		WARN:  'text-warning',
		INFO:  'text-success',
		DEBUG: 'text-base-content/40',
	};

	let errorCount = $derived(entries.filter((e) => e.level === 'ERROR').length);
	let warnCount  = $derived(entries.filter((e) => e.level === 'WARN').length);
</script>

<div class="infra-log-tail flex flex-col h-full overflow-hidden bg-base-100 text-xs font-mono">
	<!-- Header / controls -->
	<div class="flex items-center gap-2 px-3 py-1.5 border-b border-base-300 bg-base-200 flex-shrink-0 flex-wrap">
		<span class="font-semibold text-base-content/80 mr-1">Live Logs</span>

		<!-- Level filter -->
		<select
			class="select select-xs select-bordered"
			bind:value={levelFilter}
			aria-label="Filter by level"
		>
			<option value="ALL">ALL</option>
			<option value="ERROR">ERROR</option>
			<option value="WARN">WARN</option>
			<option value="INFO">INFO</option>
			<option value="DEBUG">DEBUG</option>
		</select>

		<!-- Host filter -->
		<select
			class="select select-xs select-bordered"
			bind:value={hostFilter}
			aria-label="Filter by host"
		>
			<option value="ALL">All hosts</option>
			{#each HOSTS as h (h)}
				<option value={h}>{h}</option>
			{/each}
		</select>

		<div class="flex-1"></div>

		<!-- Error / Warn badges -->
		{#if errorCount > 0}
			<span class="badge badge-error badge-xs">{errorCount} ERR</span>
		{/if}
		{#if warnCount > 0}
			<span class="badge badge-warning badge-xs">{warnCount} WARN</span>
		{/if}

		<!-- Auto-scroll toggle -->
		<label class="flex items-center gap-1 cursor-pointer select-none opacity-60 hover:opacity-100">
			<input type="checkbox" class="checkbox checkbox-xs" bind:checked={autoScroll} />
			<span>Scroll</span>
		</label>

		<!-- Pause / Resume -->
		<button
			class="btn btn-ghost btn-xs"
			onclick={() => (paused = !paused)}
			title={paused ? 'Resume stream' : 'Pause stream'}
		>
			{paused ? '▶ Resume' : '⏸ Pause'}
		</button>

		<span class="opacity-30">{visible.length} lines</span>
	</div>

	<!-- Log output -->
	<div class="flex-1 overflow-y-auto px-2 py-1">
		{#each visible as entry (entry.id)}
			<div class="flex gap-2 leading-5 hover:bg-base-200/50 px-1 rounded">
				<span class="opacity-40 flex-shrink-0 w-[154px]">{entry.ts}</span>
				<span class="flex-shrink-0 w-[84px] {LEVEL_CLS[entry.level]}">{entry.level}</span>
				<span class="flex-shrink-0 w-[108px] opacity-60 truncate">{entry.host}</span>
				<span class="opacity-80 truncate">{entry.msg}</span>
			</div>
		{/each}
		<div bind:this={logEndEl}></div>
	</div>
</div>

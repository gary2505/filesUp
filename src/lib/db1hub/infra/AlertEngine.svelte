<!--
FILE: src/lib/db1hub/infra/AlertEngine.svelte
PURPOSE: Phase 5 — Alert rule management. Create/edit/delete alert rules with threshold,
         severity, channel config. Shows fired-alert history and silencing controls.
-->
<script lang="ts">
	import { createDebugLogger } from '../system/logger';

	// 🔍 SEARCH: AlertEngine rule types
	const log = createDebugLogger('AlertEngine');

	type Severity = 'critical' | 'warning' | 'info';
	type Metric   = 'cpu_pct' | 'mem_pct' | 'disk_pct' | 'repl_lag_bytes' | 'slow_query_ms' | 'conn_count';
	type Channel  = 'in-app' | 'email' | 'slack' | 'pagerduty';
	type Operator = '>' | '>=' | '<' | '<=' | '==';

	interface AlertRule {
		id: string;
		name: string;
		metric: Metric;
		operator: Operator;
		threshold: number;
		severity: Severity;
		channels: Channel[];
		enabled: boolean;
		silencedUntil: number | null;   // unix ms
		lastFired: number | null;        // unix ms
	}

	interface FiredAlert {
		id: string;
		ruleId: string;
		ruleName: string;
		severity: Severity;
		value: number;
		threshold: number;
		metric: Metric;
		firedAt: number;   // unix ms
		acked: boolean;
	}

	// 🔍 SEARCH: AlertEngine mock rules + fired history
	let rules = $state<AlertRule[]>([
		{
			id: 'r-1', name: 'High CPU', metric: 'cpu_pct', operator: '>', threshold: 80,
			severity: 'critical', channels: ['in-app', 'email'], enabled: true,
			silencedUntil: null, lastFired: Date.now() - 3_600_000,
		},
		{
			id: 'r-2', name: 'Memory Warning', metric: 'mem_pct', operator: '>', threshold: 70,
			severity: 'warning', channels: ['in-app'], enabled: true,
			silencedUntil: null, lastFired: null,
		},
		{
			id: 'r-3', name: 'Replication Lag', metric: 'repl_lag_bytes', operator: '>', threshold: 104857600,
			severity: 'critical', channels: ['in-app', 'pagerduty'], enabled: true,
			silencedUntil: Date.now() + 1_800_000, lastFired: Date.now() - 7_200_000,
		},
		{
			id: 'r-4', name: 'Slow Query Detect', metric: 'slow_query_ms', operator: '>', threshold: 5000,
			severity: 'warning', channels: ['in-app', 'slack'], enabled: false,
			silencedUntil: null, lastFired: null,
		},
	]);

	let firedHistory = $state<FiredAlert[]>([
		{ id: 'f-1', ruleId: 'r-1', ruleName: 'High CPU', severity: 'critical', value: 91.2, threshold: 80, metric: 'cpu_pct',        firedAt: Date.now() - 3_600_000, acked: true  },
		{ id: 'f-2', ruleId: 'r-3', ruleName: 'Replication Lag', severity: 'critical', value: 134217728, threshold: 104857600, metric: 'repl_lag_bytes', firedAt: Date.now() - 7_200_000, acked: false },
		{ id: 'f-3', ruleId: 'r-1', ruleName: 'High CPU', severity: 'critical', value: 88.5, threshold: 80, metric: 'cpu_pct',        firedAt: Date.now() - 86_400_000, acked: true },
	]);

	// 🔍 SEARCH: AlertEngine tab + new rule form state
	type Tab = 'rules' | 'history';
	let activeTab = $state<Tab>('rules');

	let showNewForm = $state(false);
	let editingId   = $state<string | null>(null);

	// New/edit form state
	let formName      = $state('');
	let formMetric    = $state<Metric>('cpu_pct');
	let formOperator  = $state<Operator>('>');
	let formThreshold = $state(80);
	let formSeverity  = $state<Severity>('warning');
	let formChannels  = $state<Set<Channel>>(new Set(['in-app']));

	const METRIC_LABELS: Record<Metric, string> = {
		cpu_pct:         'CPU %',
		mem_pct:         'Memory %',
		disk_pct:        'Disk %',
		repl_lag_bytes:  'Replication Lag (bytes)',
		slow_query_ms:   'Slow Query (ms)',
		conn_count:      'Connection Count',
	};

	const SEV_CLS: Record<Severity, string> = {
		critical: 'badge-error',
		warning:  'badge-warning',
		info:     'badge-info',
	};

	function openNew() {
		editingId = null;
		formName = ''; formMetric = 'cpu_pct'; formOperator = '>'; formThreshold = 80;
		formSeverity = 'warning'; formChannels = new Set(['in-app']);
		showNewForm = true;
	}

	function openEdit(rule: AlertRule) {
		editingId = rule.id;
		formName = rule.name; formMetric = rule.metric; formOperator = rule.operator;
		formThreshold = rule.threshold; formSeverity = rule.severity;
		formChannels = new Set(rule.channels);
		showNewForm = true;
	}

	function cancelForm() { showNewForm = false; editingId = null; }

	function saveForm() {
		if (!formName.trim()) return;
		const channels = [...formChannels] as Channel[];
		if (editingId) {
			rules = rules.map((r) =>
				r.id === editingId
					? { ...r, name: formName, metric: formMetric, operator: formOperator, threshold: formThreshold, severity: formSeverity, channels }
					: r
			);
			log.info('ops', 'updated', `id=${editingId}`);
		} else {
			const newRule: AlertRule = {
				id: crypto.randomUUID().slice(0, 8),
				name: formName, metric: formMetric, operator: formOperator,
				threshold: formThreshold, severity: formSeverity, channels,
				enabled: true, silencedUntil: null, lastFired: null,
			};
			rules = [...rules, newRule];
			log.info('ops', 'created', `name=${formName}`);
		}
		cancelForm();
	}

	function toggleRule(id: string) {
		rules = rules.map((r) => r.id === id ? { ...r, enabled: !r.enabled } : r);
	}

	function deleteRule(id: string) {
		rules = rules.filter((r) => r.id !== id);
		log.info('ops', 'deleted', `id=${id}`);
	}

	function silenceRule(id: string, minutes: number) {
		rules = rules.map((r) => r.id === id ? { ...r, silencedUntil: Date.now() + minutes * 60_000 } : r);
		log.info('ops', 'silenced', `id=${id} minutes=${minutes}`);
	}

	function unsilenceRule(id: string) {
		rules = rules.map((r) => r.id === id ? { ...r, silencedUntil: null } : r);
	}

	function ackAlert(id: string) {
		firedHistory = firedHistory.map((f) => f.id === id ? { ...f, acked: true } : f);
	}

	function ackAll() {
		firedHistory = firedHistory.map((f) => ({ ...f, acked: true }));
	}

	function toggleChannel(ch: Channel) {
		const next = new Set(formChannels);
		if (next.has(ch)) next.delete(ch);
		else next.add(ch);
		formChannels = next;
	}

	function isSilenced(rule: AlertRule): boolean {
		return rule.silencedUntil !== null && rule.silencedUntil > Date.now();
	}

	function fmtTime(ms: number): string {
		const d = new Date(ms);
		return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' ' +
		       d.toLocaleDateString([], { month: 'short', day: 'numeric' });
	}

	function fmtValue(metric: Metric, value: number): string {
		if (metric === 'repl_lag_bytes') return `${(value / 1_048_576).toFixed(1)} MB`;
		if (metric === 'slow_query_ms') return `${value} ms`;
		if (metric === 'conn_count')    return `${value}`;
		return `${value.toFixed(1)}%`;
	}

	let unackedCount = $derived(firedHistory.filter((f) => !f.acked).length);
</script>

<div class="alert-engine flex flex-col h-full bg-base-100 overflow-hidden">
	<!-- Header -->
	<div class="flex items-center gap-3 px-4 py-2.5 border-b border-base-300 bg-base-200 flex-shrink-0">
		<span class="font-semibold text-sm">Alert Engine</span>
		{#if unackedCount > 0}
			<span class="badge badge-error badge-sm animate-pulse">{unackedCount} unacked</span>
		{/if}
		<div class="flex-1"></div>
		<!-- Tabs -->
		<div class="tabs tabs-boxed tabs-xs">
			<button class="tab {activeTab === 'rules' ? 'tab-active' : ''}" onclick={() => (activeTab = 'rules')}>Rules</button>
			<button class="tab {activeTab === 'history' ? 'tab-active' : ''}" onclick={() => (activeTab = 'history')}>
				History {unackedCount > 0 ? `(${unackedCount})` : ''}
			</button>
		</div>
		{#if activeTab === 'rules'}
			<button class="btn btn-primary btn-xs" onclick={openNew}>+ Rule</button>
		{/if}
		{#if activeTab === 'history' && unackedCount > 0}
			<button class="btn btn-ghost btn-xs opacity-60 hover:opacity-100" onclick={ackAll}>Ack All</button>
		{/if}
	</div>

	<!-- New/Edit Rule Form -->
	{#if showNewForm}
		<div class="flex-shrink-0 border-b border-base-300 bg-base-200/60 px-4 py-3">
			<p class="text-xs font-semibold uppercase opacity-50 mb-2">{editingId ? 'Edit Rule' : 'New Rule'}</p>
			<div class="grid grid-cols-2 gap-2 text-xs mb-2">
				<label class="flex flex-col gap-0.5">
					<span class="opacity-60">Name</span>
					<input type="text" class="input input-xs w-full" bind:value={formName} placeholder="e.g. High CPU" />
				</label>
				<label class="flex flex-col gap-0.5">
					<span class="opacity-60">Metric</span>
					<select class="select select-xs w-full" bind:value={formMetric}>
						{#each Object.entries(METRIC_LABELS) as [k, v]}
							<option value={k}>{v}</option>
						{/each}
					</select>
				</label>
				<label class="flex flex-col gap-0.5">
					<span class="opacity-60">Operator</span>
					<select class="select select-xs w-full" bind:value={formOperator}>
						{#each (['>', '>=', '<', '<=', '=='] as Operator[]) as op}
							<option value={op}>{op}</option>
						{/each}
					</select>
				</label>
				<label class="flex flex-col gap-0.5">
					<span class="opacity-60">Threshold</span>
					<input type="number" class="input input-xs w-full" bind:value={formThreshold} />
				</label>
				<label class="flex flex-col gap-0.5">
					<span class="opacity-60">Severity</span>
					<select class="select select-xs w-full" bind:value={formSeverity}>
						<option value="critical">Critical</option>
						<option value="warning">Warning</option>
						<option value="info">Info</option>
					</select>
				</label>
				<div class="flex flex-col gap-0.5">
					<span class="opacity-60">Channels</span>
					<div class="flex gap-2 flex-wrap mt-0.5">
						{#each (['in-app', 'email', 'slack', 'pagerduty'] as Channel[]) as ch}
							<label class="flex items-center gap-1 cursor-pointer">
								<input type="checkbox" class="checkbox checkbox-xs" checked={formChannels.has(ch)} onchange={() => toggleChannel(ch)} />
								<span>{ch}</span>
							</label>
						{/each}
					</div>
				</div>
			</div>
			<div class="flex gap-2">
				<button class="btn btn-primary btn-xs" onclick={saveForm} disabled={!formName.trim()}>
					{editingId ? 'Update' : 'Create'}
				</button>
				<button class="btn btn-ghost btn-xs" onclick={cancelForm}>Cancel</button>
			</div>
		</div>
	{/if}

	<!-- Body -->
	<div class="flex-1 overflow-y-auto">
		{#if activeTab === 'rules'}
			{#if rules.length === 0}
				<p class="text-xs opacity-40 italic p-4">No alert rules — click + Rule to add one.</p>
			{:else}
				<table class="w-full text-xs">
					<thead class="sticky top-0 bg-base-200 border-b border-base-300">
						<tr>
							<th class="text-left py-1.5 px-3 font-semibold opacity-60">Name</th>
							<th class="text-left py-1.5 px-2 font-semibold opacity-60">Condition</th>
							<th class="text-left py-1.5 px-2 font-semibold opacity-60">Severity</th>
							<th class="text-left py-1.5 px-2 font-semibold opacity-60">Channels</th>
							<th class="text-left py-1.5 px-2 font-semibold opacity-60">Last Fired</th>
							<th class="py-1.5 px-2 w-24"></th>
						</tr>
					</thead>
					<tbody>
						{#each rules as rule (rule.id)}
							<tr class="border-b border-base-200 hover:bg-base-200/40 {!rule.enabled ? 'opacity-40' : ''}">
								<td class="py-1.5 px-3">
									<div class="flex items-center gap-1.5">
										<input type="checkbox" class="toggle toggle-xs" checked={rule.enabled} onchange={() => toggleRule(rule.id)} aria-label="Enable rule" />
										<span class="font-medium">{rule.name}</span>
										{#if isSilenced(rule)}
											<span class="badge badge-neutral badge-xs">silenced</span>
										{/if}
									</div>
								</td>
								<td class="py-1.5 px-2 font-mono opacity-70">
									{METRIC_LABELS[rule.metric]} {rule.operator} {rule.threshold}
								</td>
								<td class="py-1.5 px-2">
									<span class="badge badge-xs {SEV_CLS[rule.severity]}">{rule.severity}</span>
								</td>
								<td class="py-1.5 px-2 opacity-60">{rule.channels.join(', ')}</td>
								<td class="py-1.5 px-2 opacity-50">
									{rule.lastFired ? fmtTime(rule.lastFired) : '—'}
								</td>
								<td class="py-1.5 px-2">
									<div class="flex gap-1 justify-end">
										<button class="btn btn-ghost btn-xs px-1" onclick={() => openEdit(rule)} title="Edit">✎</button>
										{#if isSilenced(rule)}
											<button class="btn btn-ghost btn-xs px-1" onclick={() => unsilenceRule(rule.id)} title="Unsilence">🔔</button>
										{:else}
											<button class="btn btn-ghost btn-xs px-1 opacity-60" onclick={() => silenceRule(rule.id, 60)} title="Silence 1h">🔕</button>
										{/if}
										<button class="btn btn-ghost btn-xs px-1 text-error opacity-50 hover:opacity-100" onclick={() => deleteRule(rule.id)} title="Delete">×</button>
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		{:else}
			<!-- Alert history -->
			{#if firedHistory.length === 0}
				<p class="text-xs opacity-40 italic p-4">No alerts have fired.</p>
			{:else}
				<table class="w-full text-xs">
					<thead class="sticky top-0 bg-base-200 border-b border-base-300">
						<tr>
							<th class="text-left py-1.5 px-3 font-semibold opacity-60">Rule</th>
							<th class="text-left py-1.5 px-2 font-semibold opacity-60">Value</th>
							<th class="text-left py-1.5 px-2 font-semibold opacity-60">Severity</th>
							<th class="text-left py-1.5 px-2 font-semibold opacity-60">Fired At</th>
							<th class="py-1.5 px-2 w-16"></th>
						</tr>
					</thead>
					<tbody>
						{#each firedHistory as alert (alert.id)}
							<tr class="border-b border-base-200 hover:bg-base-200/40 {alert.acked ? 'opacity-40' : ''}">
								<td class="py-1.5 px-3 font-medium">
									{alert.ruleName}
									{#if !alert.acked}<span class="badge badge-error badge-xs ml-1">new</span>{/if}
								</td>
								<td class="py-1.5 px-2 font-mono">
									{fmtValue(alert.metric, alert.value)} {alert.metric.includes('pct') ? '(>{alert.threshold}%)' : ''}
								</td>
								<td class="py-1.5 px-2">
									<span class="badge badge-xs {SEV_CLS[alert.severity]}">{alert.severity}</span>
								</td>
								<td class="py-1.5 px-2 opacity-60">{fmtTime(alert.firedAt)}</td>
								<td class="py-1.5 px-2">
									{#if !alert.acked}
										<button class="btn btn-ghost btn-xs" onclick={() => ackAlert(alert.id)}>Ack</button>
									{:else}
										<span class="opacity-30 text-[10px]">acked</span>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		{/if}
	</div>
</div>

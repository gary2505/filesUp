<!--
FILE: src/lib/db1hub/dashboard/RoleDashboard.svelte
PURPOSE: Role-adaptive home screen. Each role sees their own widget layout.
         Entry point when DB Hub tab is opened.
-->
<script lang="ts">
	import type { Role } from '../types/db1hub.types';

	interface Props {
		role?: Role;
	}

	let { role = 'developer' }: Props = $props();
</script>

<div class="dbhub-dashboard flex-1 overflow-y-auto p-4 bg-base-100">
	{#if role === 'developer'}
		<!-- 🔍 SEARCH: "developer dashboard" — query/schema/DDL focused -->
		<h2 class="text-sm font-semibold mb-3 opacity-60 uppercase tracking-widest">Developer</h2>
		<div class="grid grid-cols-2 gap-3">
			<div class="dbhub-widget bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">Recent Queries</p>
				<p class="text-xs opacity-30 italic">No recent queries</p>
			</div>
			<div class="dbhub-widget bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">Favorite Connections</p>
				<p class="text-xs opacity-30 italic">No connections yet</p>
			</div>
			<div class="dbhub-widget bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">Active Tabs / Snippets</p>
				<p class="text-xs opacity-30 italic">—</p>
			</div>
			<div class="dbhub-widget bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">AI Suggestions</p>
				<p class="text-xs opacity-30 italic">✦ Connect to a database first</p>
			</div>
		</div>
		<!-- Developer scope: Tables · Views · Procedures · Functions · Columns · Keys · Indexes · Foreign Keys · Constraints · Triggers · DDL -->
		<!-- Hidden by default: sys · INFORMATION_SCHEMA · Security · Permissions · Storage · System Objects · Service Broker · Replication -->

	{:else if role === 'admin'}
		<!-- 🔍 SEARCH: "admin dashboard" — DBA-style: schema + security + performance -->
		<h2 class="text-sm font-semibold mb-3 opacity-60 uppercase tracking-widest">Admin</h2>
		<div class="grid grid-cols-2 gap-3">
			<div class="dbhub-widget bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">Slow Queries (24h)</p>
				<p class="text-xs opacity-30 italic">No data</p>
			</div>
			<div class="dbhub-widget bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">Active Connections</p>
				<p class="text-xs opacity-30 italic">— / —</p>
			</div>
			<div class="dbhub-widget bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">Index / Statistics</p>
				<p class="text-xs opacity-30 italic">—</p>
			</div>
			<div class="dbhub-widget bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">Users &amp; Permissions</p>
				<p class="text-xs opacity-30 italic">—</p>
			</div>
			<div class="dbhub-widget col-span-2 bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">Storage Summary</p>
				<p class="text-xs opacity-30 italic">Connect to a database to view storage</p>
			</div>
		</div>
		<!-- Admin scope: everything Developer sees + Security · Users · Roles · Permissions · Schemas · Sequences · Types · Statistics · Dependencies · Database Triggers · Storage summary -->

	{:else if role === 'expert'}
		<!-- 🔍 SEARCH: "expert dashboard" — show everything, advanced internals -->
		<h2 class="text-sm font-semibold mb-3 opacity-60 uppercase tracking-widest">Expert</h2>
		<div class="grid grid-cols-2 gap-3">
			<div class="dbhub-widget bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">Recent Queries</p>
				<p class="text-xs opacity-30 italic">No recent queries</p>
			</div>
			<div class="dbhub-widget bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">Active Connections</p>
				<p class="text-xs opacity-30 italic">— / —</p>
			</div>
			<div class="dbhub-widget bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">System Objects</p>
				<p class="text-xs opacity-30 italic">—</p>
			</div>
			<div class="dbhub-widget bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">Replication / Service Broker</p>
				<p class="text-xs opacity-30 italic">—</p>
			</div>
			<div class="dbhub-widget col-span-2 bg-base-200 rounded-lg p-3">
				<p class="text-xs font-semibold opacity-50 mb-2">Advanced Internals</p>
				<p class="text-xs opacity-30 italic">All objects visible — sys · INFORMATION_SCHEMA · advanced internals</p>
			</div>
		</div>
		<!-- Expert scope: everything — no filtering of any schema group -->
	{/if}
</div>

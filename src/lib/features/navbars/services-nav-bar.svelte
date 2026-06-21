<!--
====================================================================
FILE: src/lib/features/navbars/services-nav-bar.svelte
LINES: 50
USED BY: src/lib/layout/tabs/ServicesTabLayout.svelte
PURPOSE: Navigation bar for the services tab providing service management controls, search functionality, and view options
TRIGGER: Imported by ServicesTabLayout, mounted when services tab is active in AppLayout
EVENT FLOW: UI → service control handlers → local state updates (currently no dispatch - placeholder buttons)
FUNCTIONS: None (currently placeholder buttons without handlers)
CRITICAL:
- Contains placeholder buttons without implemented functionality
- Part of services management interface that appears to be planned but not yet developed
- Does not extend BaseNavBar like other specialized navbars - uses standalone navbar structure
====================================================================
-->
<script lang="ts">
	console.log('[ServicesNavBar] Services NavBar loading...');
</script>

<nav class="services-navbar bg-base-100 border-b border-base-content/10 px-4 py-2">
	<div class="flex items-center justify-between">
		<!-- Left: Service controls -->
		<div class="service-controls flex items-center gap-2">
			<button class="btn btn-sm btn-ghost" title="Refresh Services" aria-label="Refresh Services">
				<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
					<path
						d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"
					/>
				</svg>
			</button>
			<button class="btn btn-sm btn-ghost">Start Service</button>
			<button class="btn btn-sm btn-ghost">Stop Service</button>
		</div>

		<!-- Center: Search -->
		<div class="service-search flex-1 mx-4">
			<input
				type="text"
				class="input input-sm w-full"
				placeholder="Search services..."
				aria-label="Search services"
			/>
		</div>

		<!-- Right: View options -->
		<div class="view-options flex items-center gap-2">
			<button class="btn btn-sm btn-ghost">Details</button>
			<button class="btn btn-sm btn-ghost">Status</button>
			<button class="btn btn-sm btn-ghost">Logs</button>
		</div>
	</div>
</nav>

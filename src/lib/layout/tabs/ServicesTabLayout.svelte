<script lang="ts">
	import ServicesNavBar from '$lib/features/navbars/services-nav-bar.svelte';
	import ServiceListPanel from '$lib/features/panels/ServiceListPanel.svelte';
	import Resizer from '$lib/features/resizer/resizer.svelte';

	console.log('[ServicesTabLayout] Services tab layout loading...');

	let showDemo = false;
</script>

<div class="services-tab-layout h-full flex flex-col">
	<!-- NavBar for this tab -->
	<div class="navbar-container">
		<ServicesNavBar />
	</div>

	<!-- Main content with resizable panels -->
	<div class="main-container flex-1 flex overflow-hidden">
		<!-- Services List Panel -->
		<div class="services-list-container flex-1">
			<ServiceListPanel />
		</div>

		<Resizer direction="vertical" />

		<!-- Service Details Panel -->
		<div class="service-details-container flex-1">
			<div class="h-full p-4 bg-base-100 flex flex-col">
				<div class="flex items-center gap-4 mb-4">
					<h3 class="text-lg font-semibold">Service Details</h3>
				</div>

				<div class="bg-base-200 rounded p-4 h-full">
					<p class="text-base-content/70">Select a service to view details...</p>
					<p class="text-base-content/50 mt-2">Service management interface</p>
				</div>
			</div>
		</div>
	</div>
</div>

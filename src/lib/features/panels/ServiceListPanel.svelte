<script lang="ts">
	console.log('[ServiceListPanel] Service list panel loading...');

	// Mock service data
	const services = [
		{
			name: 'Windows Update',
			status: 'Running',
			description: 'Enables detection, download, and installation of updates'
		},
		{
			name: 'Windows Defender',
			status: 'Running',
			description: 'Helps protect your computer against malware'
		},
		{
			name: 'Print Spooler',
			status: 'Stopped',
			description: 'Manages all print jobs sent to the computer'
		},
		{
			name: 'Windows Search',
			status: 'Running',
			description: 'Provides content indexing and search capabilities'
		},
		{
			name: 'Task Scheduler',
			status: 'Running',
			description: 'Enables a user to automatically perform routine tasks'
		}
	];
</script>

<div class="servicelist-panel h-full bg-base-100">
	<div class="panel-header p-2 border-b border-base-content/10">
		<h3 class="text-sm font-semibold">System Services</h3>
	</div>

	<div class="panel-content overflow-auto">
		<div class="service-table">
			<!-- Table header -->
			<div class="table-header bg-base-200 p-2 border-b border-base-content/10">
				<div class="grid grid-cols-4 gap-4 text-xs font-semibold">
					<span>Service Name</span>
					<span>Status</span>
					<span>Description</span>
					<span>Actions</span>
				</div>
			</div>

			<!-- Service rows -->
			<div class="service-rows">
				{#each services as service}
					<div class="service-row p-2 border-b border-base-content/5 hover:bg-base-200">
						<div class="grid grid-cols-4 gap-4 items-center text-sm">
							<span class="font-medium">{service.name}</span>
							<span
								class="badge {service.status === 'Running'
									? 'badge-success'
									: 'badge-error'} badge-sm"
							>
								{service.status}
							</span>
							<span class="text-xs text-base-content/70 truncate">{service.description}</span>
							<div class="flex gap-1">
								<button class="btn btn-xs btn-ghost">Start</button>
								<button class="btn btn-xs btn-ghost">Stop</button>
								<button class="btn btn-xs btn-ghost">Restart</button>
							</div>
						</div>
					</div>
				{/each}
			</div>
		</div>
	</div>
</div>

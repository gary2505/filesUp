<script lang="ts">
	import type { NodeStatus } from './compare-types';

	let { status = 'same' as NodeStatus, dense = true }: { status?: NodeStatus; dense?: boolean } = $props();

	const labelByStatus: Record<NodeStatus, string> = {
		'same': 'Same',
		'diff': 'Different',
		'left-only': 'Only in left',
		'right-only': 'Only in right',
		'conflict': 'Conflict',
		'type-mismatch': 'Type mismatch',
		'error': 'Error'
	};

	const glyphByStatus: Record<NodeStatus, string> = {
		'same': '=',
		'diff': '≠',
		'left-only': 'L+',
		'right-only': 'R+',
		'conflict': '⚔',
		'type-mismatch': 'T!',
		'error': '⚠'
	};

	function cls(s: NodeStatus): string {
		switch (s) {
			case 'same':
				return 'badge badge-success';
			case 'diff':
				return 'badge badge-warning';
			case 'left-only':
				return 'badge badge-info';
			case 'right-only':
				return 'badge badge-success';
			case 'conflict':
				return 'badge badge-error';
			case 'type-mismatch':
				return 'badge badge-neutral';
			case 'error':
				return 'badge badge-error';
		}
	}
</script>

<div class="tooltip tooltip-right" data-tip={labelByStatus[status]}>
	<span class={`${cls(status)} ${dense ? 'badge-xs' : 'badge-sm'} font-mono`} aria-label={labelByStatus[status]}>
		{glyphByStatus[status]}
	</span>
</div>

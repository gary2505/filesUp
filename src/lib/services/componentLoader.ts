/*
====================================================================
FILE: src/lib/services/componentLoader.ts
LINES: ≤80
USED BY: src/lib/features/panels/TreeNodeViewWithMDI.svelte (via docs), other panels use loadComponents lazily | NOT USED (none)
PURPOSE: Utility that lazily imports TreeNodeView and ViewHost simultaneously while respecting cancellation.
TRIGGER: Called when a panel needs to dynamically load view components instead of bundling them upfront.
EVENT FLOW: UI (panel load) → loadComponents(signal) → request.run → Promise.all(imports) → abort check → return components
FUNCTIONS: loadComponents
CRITICAL:
- Aborts promptly by throwing CanceledError if the signal was triggered; callers must pass the correct AbortSignal.
- Loads both components in parallel to minimize latency while ensuring both succeed before rendering.
====================================================================
*/

import { request } from '$lib/system/async/request';
import { CanceledError } from '$lib/system/async/errors';

export async function loadComponents(
	signal?: AbortSignal
): Promise<{ TreeNodeView: any; ViewHost: any }> {
	return request.run({ opName: 'components.import', signal }, async (s) => {
		const [{ default: TreeNodeView }, { default: ViewHost }] = await Promise.all([
			import('../folderTree/parts/tree-node-view.svelte'),
			import('../folderViews/ViewHost.svelte')
		]);

		if (s.aborted) throw new CanceledError();
		return { TreeNodeView, ViewHost };
	});
}

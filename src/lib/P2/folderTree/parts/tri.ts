// Svelte action for tri-state checkboxes
export function tri(node: HTMLInputElement, indeterminate: boolean) {
	function update(isIndeterminate: boolean) {
		node.indeterminate = isIndeterminate;
	}

	update(indeterminate);

	return {
		update
	};
}

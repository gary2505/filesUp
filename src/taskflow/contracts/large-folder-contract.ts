// src/taskflow/contracts/large-folder-contract.ts
// 🔍 SEARCH: "p2-pagination-state" - contract asserting first IPC chunk size <= 256
//
// CRITICAL for next agent:
//   firstChunkSize must be <= 256 (list_dir_paginated take=FIRST_PAGE_SIZE=256).
//   virtualRowsRendered must be <= MAX_DOM_ROWS=120 (VirtualListHost hard cap).
//   FRONTEND_PAGE_CACHE_MAX=2048 — JS-side flat array cap per folder.
//   If firstChunkSize > 256 the old list_dir path has been re-introduced — reject it.

export type LargeFolderInput = {
	folderPath: string;
	totalItems: number; // total items in the directory (from backend 'total' field)
};

export type LargeFolderOutput = {
	firstChunkSize: number; // number of items received in the first IPC response
	virtualRowsRendered: number; // DOM rows rendered on first paint
	hasMore: boolean; // backend returned hasMore=true
};

export function checkLargeFolderContract(input: LargeFolderInput, output: LargeFolderOutput) {
	const MAX_FIRST_CHUNK = 256;
	const MAX_DOM_ROWS = 120; // 🔍 SEARCH: "vlh-dom-rows-cap" - must match VirtualListHost MAX_RENDERED_DOM_ROWS
	const chunkOk = output.firstChunkSize <= MAX_FIRST_CHUNK;
	const rowsOk = output.virtualRowsRendered <= MAX_DOM_ROWS;
	const domRowsOk = output.virtualRowsRendered <= MAX_DOM_ROWS;
	const hasMissedPagination = input.totalItems > MAX_FIRST_CHUNK && !output.hasMore && output.firstChunkSize === input.totalItems;
	const ok = chunkOk && rowsOk && domRowsOk && !hasMissedPagination;

	return {
		name: 'large-folder-contract',
		input,
		expected: {
			firstChunkSize: `<= ${MAX_FIRST_CHUNK}`,
			virtualRowsRendered: `<= ${MAX_DOM_ROWS}`,
			paginationActive: input.totalItems > MAX_FIRST_CHUNK ? 'hasMore=true' : 'n/a'
		},
		got: {
			firstChunkSize: output.firstChunkSize,
			virtualRowsRendered: output.virtualRowsRendered,
			hasMore: output.hasMore
		},
		violations: [
			!chunkOk ? `firstChunkSize=${output.firstChunkSize} exceeds max=${MAX_FIRST_CHUNK} — list_dir_paginated not used` : null,
			!domRowsOk ? `virtualRowsRendered=${output.virtualRowsRendered} exceeds MAX_DOM_ROWS=${MAX_DOM_ROWS}` : null,
			hasMissedPagination ? `All ${input.totalItems} items returned in one shot — pagination bypassed` : null
		].filter(Boolean),
		ok
	};
}

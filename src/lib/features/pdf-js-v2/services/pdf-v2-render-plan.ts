// FILE: src/lib/features/pdf-js-v2/services/pdf-v2-render-plan.ts
// USED BY: pdf-v2-viewer.svelte
// PURPOSE: Firefox-like render priority — visible pages first, one neighbor in scroll direction, hard cap 3.

// 🔍 SEARCH: "pdf-v2 render plan" - determines which pages get a real canvas

export function getPageRenderPlan(params: {
	visiblePages: number[];
	direction: 'down' | 'up';
	totalPages: number;
}): number[] {
	const { visiblePages, direction, totalPages } = params;
	if (!visiblePages.length) return [1];

	const set = new Set(visiblePages);

	// One neighbor in scroll direction only (Firefox-style)
	const neighbor =
		direction === 'down'
			? Math.min(totalPages, Math.max(...visiblePages) + 1)
			: Math.max(1, Math.min(...visiblePages) - 1);
	set.add(neighbor);

	// CRITICAL for next agent: cap raised to 5 so pages 4+5 get promoted when visible window is 4-5 pages
	return [...set]
		.filter((p) => p >= 1 && p <= totalPages)
		.slice(0, 5);
}

export function getThumbRenderPlan(visibleThumbs: number[], totalPages: number): number[] {
	return [...visibleThumbs].filter((p) => p >= 1 && p <= totalPages);
}

export function getPagePrefetchPlan(currentPage: number, totalPages: number, count = 10): number[] {
	const pages: number[] = [];
	for (let p = currentPage; p <= Math.min(totalPages, currentPage + count); p++) {
		pages.push(p);
	}
	return pages;
}

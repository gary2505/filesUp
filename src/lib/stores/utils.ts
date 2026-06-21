// src/lib/stores/utils.ts
export function setIfChanged<T>(store: { set: (v: T) => void; update?: any }, prev: T, next: T) {
	if (Object.is(prev, next)) return;
	// shallow compare for objects
	if (typeof prev === 'object' && prev && typeof next === 'object' && next) {
		const a = JSON.stringify(prev);
		const b = JSON.stringify(next);
		if (a === b) return;
	}
	store.set(next);
}

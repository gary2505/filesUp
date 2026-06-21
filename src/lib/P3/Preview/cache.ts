// src/lib/P3/cache.ts
export class LRU<K, V> {
	private max: number;
	private map = new Map<K, V>();

	constructor(max = 32) {
		this.max = max;
	}

	get(k: K): V | undefined {
		const v = this.map.get(k);
		if (v !== undefined) {
			this.map.delete(k);
			this.map.set(k, v);
		}
		return v;
	}

	set(k: K, v: V): void {
		if (this.map.has(k)) this.map.delete(k);
		this.map.set(k, v);
		if (this.map.size > this.max) {
			const firstKey = this.map.keys().next().value;
			if (firstKey !== undefined) {
				this.map.delete(firstKey);
			}
		}
	}

	clear(): void {
		this.map.clear();
	}

	size(): number {
		return this.map.size;
	}
}

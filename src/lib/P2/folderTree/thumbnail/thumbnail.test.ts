import { describe, expect, it } from 'vitest';
import { getCacheStats, revokeAllThumbnails } from './thumbnail.service';

describe('P2 folderTree thumbnail service', () => {
	it('returns cache stats shape', () => {
		const stats = getCacheStats() as Record<string, unknown>;
		expect(stats).toBeTruthy();
		expect(typeof stats).toBe('object');
	});

	it('revokeAllThumbnails is safe to call', () => {
		expect(() => revokeAllThumbnails()).not.toThrow();
	});
});

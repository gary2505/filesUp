import { describe, expect, it } from 'vitest';
import { kindOf } from './filetypes';

describe('preview filetypes', () => {
	it('classifies filesup projects as a first-class preview kind', () => {
		expect(kindOf('C:\\work\\demo.flsup')).toBe('flsup');
		expect(kindOf('C:\\work\\demo.png')).toBe('image');
	});
});
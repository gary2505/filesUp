import { describe, expect, it } from 'vitest';
import { shouldCloseUnderCursorMenu } from './under-cursor-menu-utils';

describe('under cursor menu close guard', () => {
	it('keeps the menu open for pointer events originating inside the menu', () => {
		const menuEl = document.createElement('div');
		const buttonEl = document.createElement('button');
		menuEl.appendChild(buttonEl);

		expect(shouldCloseUnderCursorMenu(buttonEl, menuEl)).toBe(false);
		expect(shouldCloseUnderCursorMenu(menuEl, menuEl)).toBe(false);
	});

	it('closes the menu for pointer events outside the menu or when no menu exists', () => {
		const menuEl = document.createElement('div');
		const outsideEl = document.createElement('div');

		expect(shouldCloseUnderCursorMenu(outsideEl, menuEl)).toBe(true);
		expect(shouldCloseUnderCursorMenu(null, menuEl)).toBe(true);
		expect(shouldCloseUnderCursorMenu(outsideEl, null)).toBe(true);
	});
});

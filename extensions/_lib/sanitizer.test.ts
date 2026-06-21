import { describe, it, expect } from 'vitest';
import { redactString, redactAttrs } from './sanitizer';

describe('sanitizer', () => {
	it('redacts paths and emails in strings', () => {
		const s = 'C:\\Users\\alice\\Pictures\\img.jpg and alice@example.com';
		const r = redactString(s);
		expect(r).not.toContain('C:\\Users\\alice');
		expect(r).not.toContain('alice@example.com');
		expect(r).toContain('<REDACTED_PATH>');
		expect(r).toContain('<REDACTED_EMAIL>');
	});

	it('redacts nested attrs', () => {
		const attrs = { file: 'C:\\tmp\\secret.txt', nested: { email: 'bob@mail.com' } };
		const out = redactAttrs(attrs);
		expect(out.file).toContain('<REDACTED_PATH>');
		expect(out.nested.email).toContain('<REDACTED_EMAIL>');
	});
});

// Simple sanitizer for log attributes
// Provides functions to redact sensitive fields before logging/sending to Host

// Simple patterns for common path-like strings, emails and credit-card like numbers
const PATH_RE = /([A-Za-z]:\\[^\s]+)|(\/[^\s]+(\/[^\s]+)*)/g;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const CC_RE = /\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g;

export function redactString(s: string): string {
	if (!s) return s;
	let out = s.replace(PATH_RE, '<REDACTED_PATH>');
	out = out.replace(EMAIL_RE, '<REDACTED_EMAIL>');
	out = out.replace(CC_RE, '<REDACTED_CC>');
	return out;
}

export function redactAttrs(attrs: Record<string, any>): Record<string, any> {
	if (!attrs) return attrs;
	const out: Record<string, any> = {};
	for (const k of Object.keys(attrs)) {
		const v = attrs[k];
		if (typeof v === 'string') {
			out[k] = redactString(v);
		} else if (Array.isArray(v)) {
			out[k] = v.map((i) => (typeof i === 'string' ? redactString(i) : i));
		} else if (typeof v === 'object' && v !== null) {
			out[k] = redactAttrs(v as Record<string, any>);
		} else {
			out[k] = v;
		}
	}
	return out;
}

export default { redactString, redactAttrs };

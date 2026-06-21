#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const IGNORE = ['node_modules', '.git', 'dist', 'build'];

const PATH_RE = /([A-Za-z]:\\\\[^\s'"]+)|(\/[^\s'"\n]+(\/[^\s'"\n]+)*)/g;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

function walk(dir) {
	const res = [];
	for (const f of fs.readdirSync(dir)) {
		if (IGNORE.includes(f)) continue;
		const full = path.join(dir, f);
		const st = fs.statSync(full);
		if (st.isDirectory()) res.push(...walk(full));
		else if (st.isFile()) res.push(full);
	}
	return res;
}

function checkFile(file) {
	const ext = path.extname(file).toLowerCase();
	if (!['.ts', '.js', '.json', '.md'].includes(ext)) return [];
	const text = fs.readFileSync(file, 'utf8');
	const issues = [];
	let m;
	while ((m = PATH_RE.exec(text)) !== null) {
		const match = m[0];
		if (match.length > 10 && !match.includes('node_modules')) issues.push({ type: 'path', match });
	}
	while ((m = EMAIL_RE.exec(text)) !== null) {
		issues.push({ type: 'email', match: m[0] });
	}
	return issues;
}

const files = walk(ROOT);
let total = 0;
for (const f of files) {
	const issues = checkFile(f);
	if (issues.length) {
		console.warn('Potential sensitive data in', f);
		for (const it of issues) console.warn(' ', it.type, it.match);
		total += issues.length;
	}
}

if (total > 0) {
	console.error(`Static-check found ${total} potential issues.`);
	process.exit(2);
} else {
	console.log('Static-check OK');
}

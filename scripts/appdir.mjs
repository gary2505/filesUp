// scripts/appdir.mjs
//Snapshot from repo root: filesUp !!!
//pnpm treeshot
//Snapshot from a specific path (relative to repo root):
//
//pnpm treeshot src
//pnpm trtreeshotee src/taskflow
//You can also pass an absolute path:
//pnpm treeshot C:/some/path
//
//Results
//The pnpm treeshot command generated:
//
//latest.tree.txt — latest text tree snapshot
//latest.tree.svg — latest SVG visualization
//tree.2026-01-04T18-24-31-745Z.txt — timestamped text snapshot
//tree.2026-01-04T18-24-31-745Z.svg — timestamped SVG snapshot

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

/**
 * @param {string} p
 */
function ensureDir(p) {
	fs.mkdirSync(p, { recursive: true });
}

function nowIso() {
	return new Date().toISOString();
}

/**
 * @param {string} s
 * @returns {string}
 */
function escapeXml(s) {
	return String(s)
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&apos;');
}

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
	const out = {
		root: process.cwd(),
		depth: 6,
		includeFiles: true,
		maxEntries: 8000,
		ignore: new Set([
			'.git',
			'node_modules',
			'target',
			'dist',
			'build',
			'.svelte-kit',
			'.turbo',
			'.ai' // don’t recurse into generated artifacts
		])
	};

	for (const a of argv.slice(2)) {
		if (!a) continue;
		if (a.startsWith('--depth=')) out.depth = Number(a.split('=')[1] ?? out.depth);
		else if (a === '--dirs-only') out.includeFiles = false;
		else if (a.startsWith('--maxEntries='))
			out.maxEntries = Number(a.split('=')[1] ?? out.maxEntries);
		else if (a.startsWith('--ignore=')) {
			// comma-separated names
			const list = (a.split('=')[1] ?? '')
				.split(',')
				.map((x) => x.trim())
				.filter(Boolean);
			for (const n of list) out.ignore.add(n);
		} else if (!a.startsWith('--')) {
			out.root = path.resolve(a);
		}
	}

	if (!Number.isFinite(out.depth) || out.depth < 0) out.depth = 6;
	if (!Number.isFinite(out.maxEntries) || out.maxEntries < 100) out.maxEntries = 8000;
	return out;
}

/**
 * @param {string} p
 */
function readDirSafe(p) {
	try {
		return fs.readdirSync(p, { withFileTypes: true });
	} catch {
		return null;
	}
}

/**
 * @param {import('fs').Dirent[]} entries
 */
function sortEntries(entries) {
	// dirs first, then files; stable alphabetical (case-insensitive)
	return entries.sort((a, b) => {
		const ad = a.isDirectory() ? 0 : 1;
		const bd = b.isDirectory() ? 0 : 1;
		if (ad !== bd) return ad - bd;
		return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
	});
}

/**
 * @param {{ root: string; depth: number; includeFiles: boolean; maxEntries: number; ignore: Set<string> }} opts
 */
function buildTreeLines({ root, depth, includeFiles, maxEntries, ignore }) {
	const rootName = path.basename(root) || root;
	const lines = [`${rootName}/`];

	let emitted = 1;
	let truncated = false;

	/**
	 * @param {string} dirPath
	 * @param {string} prefix
	 * @param {number} level
	 */
	function walk(dirPath, prefix, level) {
		if (truncated) return;
		if (level >= depth) return;

		const entries0 = readDirSafe(dirPath);
		if (!entries0) {
			lines.push(`${prefix}└─ ⚠ (unreadable)`);
			emitted++;
			if (emitted >= maxEntries) truncated = true;
			return;
		}

		let entries = entries0.filter((e) => !ignore.has(e.name));
		if (!includeFiles) entries = entries.filter((e) => e.isDirectory());
		entries = sortEntries(entries);

		for (let i = 0; i < entries.length; i++) {
			if (truncated) return;

			const e = entries[i];
			const last = i === entries.length - 1;
			const branch = last ? '└─ ' : '├─ ';
			const nextPrefix = prefix + (last ? '   ' : '│  ');

			const isDir = e.isDirectory();
			const label = isDir ? `${e.name}/` : e.name;

			lines.push(prefix + branch + label);
			emitted++;
			if (emitted >= maxEntries) {
				truncated = true;
				lines.push(prefix + (last ? '   ' : '│  ') + '└─ … (truncated)');
				return;
			}

			if (isDir) {
				walk(path.join(dirPath, e.name), nextPrefix, level + 1);
			}
		}
	}

	walk(root, '', 0);

	return { lines, truncated, emitted };
}

/**
 * @param {{ title: string; generated: string; lines: string[] }} opts
 */
function renderSvgFromLines({ title, generated, lines }) {
	const fontSize = 12;
	const lineHeight = 16;
	const padX = 16;
	const padY = 20;

	const maxLen = Math.max(10, ...lines.map((l) => l.length));
	// rough monospace width estimation
	const width = Math.min(2400, Math.max(600, Math.floor(padX * 2 + maxLen * (fontSize * 0.62))));
	const height = Math.min(4000, Math.max(200, padY * 2 + (lines.length + 2) * lineHeight));

	const header1 = `${title}`;
	const header2 = `Generated: ${generated}`;

	const tspans = [];
	let y = padY + lineHeight;

	tspans.push(`<tspan x="${padX}" y="${y}">${escapeXml(header1)}</tspan>`);
	y += lineHeight;
	tspans.push(`<tspan x="${padX}" y="${y}">${escapeXml(header2)}</tspan>`);
	y += lineHeight;

	for (const line of lines) {
		y += lineHeight;
		if (y > height - padY) break;
		tspans.push(`<tspan x="${padX}" y="${y}">${escapeXml(line)}</tspan>`);
	}

	return [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`,
		`<rect x="0" y="0" width="${width}" height="${height}" fill="white"/>`,
		`<style>`,
		`  text { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: ${fontSize}px; fill: #111; }`,
		`</style>`,
		`<text xml:space="preserve">`,
		tspans.join(''),
		`</text>`,
		`</svg>`,
		``
	].join('\n');
}

/**
 * MAIN
 */
const opts = parseArgs(process.argv);
const generated = nowIso();

const { lines, truncated, emitted } = buildTreeLines(opts);

const title = `Folder tree: ${opts.root}`;
const txt = [
	`${title}`,
	`Generated: ${generated}`,
	`Depth: ${opts.depth} | Files: ${opts.includeFiles ? 'yes' : 'no'} | Entries: ${emitted}${truncated ? ' (truncated)' : ''}`,
	``,
	...lines,
	``
].join('\n');

const svg = renderSvgFromLines({
	title,
	generated,
	lines: [
		`Depth: ${opts.depth} | Files: ${opts.includeFiles ? 'yes' : 'no'} | Entries: ${emitted}${truncated ? ' (truncated)' : ''}`,
		'',
		...lines
	]
});

const ROOT = process.cwd();
const outDir = path.join(ROOT, '.ai', 'tree');
ensureDir(outDir);

const stamp = generated.replace(/[:.]/g, '-');
const txtLatest = path.join(outDir, 'latest.tree.txt');
const svgLatest = path.join(outDir, 'latest.tree.svg');
const txtStamped = path.join(outDir, `tree.${stamp}.txt`);
const svgStamped = path.join(outDir, `tree.${stamp}.svg`);

fs.writeFileSync(txtLatest, txt, 'utf8');
fs.writeFileSync(svgLatest, svg, 'utf8');
fs.writeFileSync(txtStamped, txt, 'utf8');
fs.writeFileSync(svgStamped, svg, 'utf8');

console.log(`Wrote ${path.relative(ROOT, txtLatest)}`);
console.log(`Wrote ${path.relative(ROOT, svgLatest)}`);
console.log(`Wrote ${path.relative(ROOT, txtStamped)}`);
console.log(`Wrote ${path.relative(ROOT, svgStamped)}`);

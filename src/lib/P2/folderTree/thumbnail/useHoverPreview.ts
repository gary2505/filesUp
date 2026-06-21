// src/lib/folderTree/thumbnail/useHoverPreview.ts
import type { GridSize } from '$lib/folderTree/thumbnail/thumbnail.types';
import {
	GRID_SIZE_CONFIG,
	THUMBNAIL_DEFAULTS,
	DEBUG_THUMBS
} from '$lib/folderTree/thumbnail/thumbnail.types';
import { thumbnails } from '$lib/stores/thumbnails.store';
import { ThumbnailError } from '$lib/folderTree/thumbnail/thumbnail.types';

// --- Local, cheap log gates (no-ops when DEBUG_THUMBS is false) ---
const hlog = (...args: any[]) => {
	if (DEBUG_THUMBS) console.log(...args);
};

export type Placement = 'cursor' | 'side';

export interface HoverPreviewOptions {
	path: string;
	size?: GridSize;
	sidePx?: number;
	scaleForDPR?: boolean;
	delayShowMs?: number;
	delayHideMs?: number;
	timeoutMs?: number;
	ttlMs?: number;
	offset?: number;
	placement?: Placement;
	className?: string;
	producer?: (path: string, maxSide: number, signal: AbortSignal) => Promise<any>;
}

// Global state to limit concurrent previews for better performance
let activePreviewCount = 0;
const MAX_CONCURRENT_PREVIEWS = 3;

export function useHoverPreview(node: HTMLElement, options: HoverPreviewOptions) {
	let el: HTMLDivElement | null = null;
	let showing = false;
	let over = false;
	let showTimer: ReturnType<typeof setTimeout> | null = null;
	let hideTimer: ReturnType<typeof setTimeout> | null = null;
	let aborted = new AbortController();
	let isActivePreview = false;
	const normalizedOptions = normalize(options);

	const onEnter = (e: MouseEvent | FocusEvent) => {
		over = true;
		clearTimers();

		// Immediate abort if already processing
		if (showTimer) return;

		showTimer = setTimeout(() => {
			if (over) void ensureAndShow(e);
		}, normalizedOptions.delayShowMs);
	};

	const onLeave = () => {
		over = false;
		clearTimers();

		// Faster hide for better responsiveness
		hideTimer = setTimeout(hide, Math.min(normalizedOptions.delayHideMs, 80));
	};

	// Throttle mouse movement for performance
	let moveThrottled = false;
	const onMove = (e: MouseEvent) => {
		if (!showing || !el || moveThrottled) return;

		moveThrottled = true;
		requestAnimationFrame(() => {
			if (showing && el) position(el, e, normalizedOptions);
			moveThrottled = false;
		});
	};

	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			over = false;
			hide();
		}
	};

	node.addEventListener('mouseenter', onEnter);
	node.addEventListener('mouseleave', onLeave);
	node.addEventListener('focusin', onEnter);
	node.addEventListener('focusout', onLeave);
	node.addEventListener('mousemove', onMove);
	node.addEventListener('keydown', onKeyDown);

	window.addEventListener('scroll', onLeave, { passive: true });

	function clearTimers() {
		if (showTimer) {
			clearTimeout(showTimer);
			showTimer = null;
		}
		if (hideTimer) {
			clearTimeout(hideTimer);
			hideTimer = null;
		}
	}

	async function ensureAndShow(e: MouseEvent | FocusEvent) {
		if (!normalizedOptions.path) return;

		// Performance limit: don't show too many previews at once
		if (activePreviewCount >= MAX_CONCURRENT_PREVIEWS) return;

		// abort any in-flight
		aborted.abort();
		aborted = new AbortController();

		const startTime = performance.now();
		const maxSide = effectiveSide(normalizedOptions);

		hlog('🖼️ [HoverPreview] Starting hover preview generation:', {
			path: normalizedOptions.path,
			size: normalizedOptions.size,
			maxSide,
			activeCount: activePreviewCount,
			startTime: new Date().toISOString()
		});

		try {
			activePreviewCount++;
			isActivePreview = true;

			const entry = await thumbnails.ensure(
				normalizedOptions.path,
				normalizedOptions.size,
				maxSide,
				async (signal) => {
					const producer = normalizedOptions.producer ?? (await defaultProducer());
					return producer(normalizedOptions.path, maxSide, signal);
				},
				{
					ttlMs: normalizedOptions.ttlMs,
					timeoutMs: normalizedOptions.timeoutMs,
					signal: aborted.signal
				}
			);

			const endTime = performance.now();
			const duration = endTime - startTime;

			hlog('🖼️ [HoverPreview] ✅ Hover preview ready:', {
				path: normalizedOptions.path,
				duration: `${duration.toFixed(2)}ms`,
				activeCount: activePreviewCount,
				hasUrl: !!entry.url
			});

			show(entry.url, e);
		} catch (err) {
			const errorTime = performance.now();
			const errorDuration = errorTime - startTime;

			hlog('🖼️ [HoverPreview] ❌ Hover preview failed:', {
				path: normalizedOptions.path,
				duration: `${errorDuration.toFixed(2)}ms`,
				error: err?.constructor?.name || 'Unknown',
				isAborted: err instanceof ThumbnailError && err.code === 'ABORTED'
			});

			if (err instanceof ThumbnailError && err.code === 'ABORTED') return;
			// swallow other errors silently for hover preview
		} finally {
			if (isActivePreview) {
				activePreviewCount = Math.max(0, activePreviewCount - 1);
				isActivePreview = false;
			}
		}
	}

	function show(url: string, ev: MouseEvent | FocusEvent) {
		if (!el) {
			el = document.createElement('div');
			el.setAttribute('role', 'tooltip');
			el.className = `pointer-events-none fixed z-[62]
        ${normalizedOptions.className || defaultClassName}
      `.replace(/\s+/g, ' ');
			document.body.appendChild(el);
		}
		el.style.width = `${normalizedOptions.sidePx}px`;
		el.style.height = `${normalizedOptions.sidePx}px`;
		el.style.backgroundImage = `url("${url}")`;
		el.style.backgroundSize = 'cover';
		el.style.backgroundPosition = 'center';
		el.style.opacity = '0';
		el.style.transform = 'scale(0.98)';
		el.style.transition = 'opacity 80ms ease, transform 100ms ease';

		// First position, then fade in
		if (ev instanceof MouseEvent) position(el, ev, normalizedOptions);
		else positionToSideOf(node, el, normalizedOptions);

		requestAnimationFrame(() => {
			if (!el) return;
			el.style.opacity = '1';
			el.style.transform = 'scale(1)';
		});

		showing = true;
	}

	function hide() {
		aborted.abort();
		clearTimers();

		if (!el) return;

		const ref = el;
		el = null; // detach reference immediately
		showing = false;
		over = false; // ensure we reset the over state

		// Immediate cleanup for better performance
		ref.style.opacity = '0';
		ref.style.transform = 'scale(0.98)';

		// Quick removal to prevent DOM pollution
		setTimeout(() => {
			if (ref && ref.parentNode) {
				ref.parentNode.removeChild(ref);
			}
		}, 50); // Reduced from 90ms to 50ms
	}

	function update(next: HoverPreviewOptions) {
		Object.assign(normalizedOptions, normalize(next));
	}

	function destroy() {
		clearTimers();
		aborted.abort();

		// Clean up global counter
		if (isActivePreview) {
			activePreviewCount = Math.max(0, activePreviewCount - 1);
			isActivePreview = false;
		}

		node.removeEventListener('mouseenter', onEnter);
		node.removeEventListener('mouseleave', onLeave);
		node.removeEventListener('focusin', onEnter);
		node.removeEventListener('focusout', onLeave);
		node.removeEventListener('mousemove', onMove);
		node.removeEventListener('keydown', onKeyDown);
		window.removeEventListener('scroll', onLeave);
		hide();
	}

	return { update, destroy };
}

/* ---------- helpers ---------- */

const defaultClassName =
	'rounded-2xl shadow-xl border border-base-content/10 bg-base-200/95 backdrop-blur-sm';

function normalize(
	o: HoverPreviewOptions
): Required<Omit<HoverPreviewOptions, 'producer'>> & {
	producer?: HoverPreviewOptions['producer'];
} {
	const size = o.size ?? 'L';
	return {
		path: o.path,
		size,
		sidePx: o.sidePx ?? GRID_SIZE_CONFIG[size].thumbnailSize,
		scaleForDPR: o.scaleForDPR ?? true,
		delayShowMs: o.delayShowMs ?? 120,
		delayHideMs: o.delayHideMs ?? 120,
		timeoutMs: o.timeoutMs ?? THUMBNAIL_DEFAULTS.timeoutMs,
		ttlMs: o.ttlMs ?? 2 * 60_000,
		offset: o.offset ?? 14,
		placement: o.placement ?? 'cursor',
		className: o.className ?? '',
		producer: o.producer
	};
}

function effectiveSide(o: any) {
	const dpr =
		o.scaleForDPR && typeof window !== 'undefined'
			? Math.max(1, Math.round(window.devicePixelRatio || 1))
			: 1;
	return Math.max(1, Math.round(o.sidePx * dpr));
}

async function defaultProducer() {
	try {
		const { invoke } = await import('$lib/tauri/ipc');
		return (path: string, maxSide: number, _signal: AbortSignal) =>
			invoke('fs_get_thumbnail', { path, maxSide });
	} catch {
		const { invoke } = await import('@tauri-apps/api/core');
		return (path: string, maxSide: number, _signal: AbortSignal) =>
			invoke('fs_get_thumbnail', { path, maxSide });
	}
}

function position(el: HTMLDivElement, e: MouseEvent, o: any) {
	const pad = o.offset;
	const side = o.sidePx;
	let x = e.clientX + pad;
	let y = e.clientY + pad;

	const vw = document.documentElement.clientWidth;
	const vh = document.documentElement.clientHeight;

	if (x + side + 8 > vw) x = e.clientX - side - pad;
	if (y + side + 8 > vh) y = e.clientY - side - pad;
	if (x < 8) x = 8;
	if (y < 8) y = 8;

	el.style.left = `${x}px`;
	el.style.top = `${y}px`;
}

function positionToSideOf(anchor: HTMLElement, el: HTMLDivElement, o: any) {
	const rect = anchor.getBoundingClientRect();
	const pad = o.offset;
	const side = o.sidePx;

	let x = rect.right + pad;
	let y = rect.top;

	const vw = document.documentElement.clientWidth;
	const vh = document.documentElement.clientHeight;

	if (x + side + 8 > vw) x = rect.left - side - pad;
	if (y + side + 8 > vh) y = vh - side - 8;
	if (x < 8) x = 8;
	if (y < 8) y = 8;

	el.style.left = `${x}px`;
	el.style.top = `${y}px`;
}

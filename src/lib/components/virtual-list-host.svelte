<!-- VirtualListHost.svelte  — PRODUCTION BUILD -->
<script lang="ts">
	import { onMount, onDestroy, tick } from 'svelte';
	import { scrollActivity } from '$lib/shared/scrollActivity';
	import { llog } from '$lib/system/logging/llog';

	// 🔍 SEARCH: "vlh scroll debug" - throttled scroll-time llog for white-panel diagnosis
	let _lastScrollLog = 0;

	type Align = 'start' | 'center' | 'end' | 'nearest';
	type RangeChangeDetail = { firstIndex: number; lastIndex: number; topPad: number; cols: number };
	type MetricsDetail = {
		velocity: number;
		overscanRows: number;
		rowsPerScreen: number;
		domWindow: number;
	};

	// NOTE FOR AI AGENTS / FUTURE MAINTAINERS:
	// This component implements a fixed-row-height virtualized list / grid that
	// only renders a small window of `items` at any given time. The parent is
	// expected to render rows via the default slot using the `visible` slice
	// and the `firstIndex` offset:
	//
	//   <VirtualListHost {items} rowHeight={32} let:visible let:firstIndex>
	//     {#each visible as item, i (item.id)}
	//       <Row {item} index={firstIndex + i} />
	//     {/each}
	//   </VirtualListHost>
	//
	// Core invariants that other parts of the code rely on
	// - `firstIndex` / `lastIndex` always define an end-exclusive slice
	//   `[firstIndex, lastIndex)` into `items`.
	// - `topPad` is the pixel height of an empty spacer before the window so that
	//   the scrollbar position matches the virtual list height.
	// - `total = items.length` and `totalHeight = totalRows * rowHeight`.
	// - The DOM only contains rows for indices in `[firstIndex, lastIndex)`,
	//   so any code that wants an item outside this range must NOT assume it
	//   has a live DOM node.

	/* ---------- Props ---------- */
	let {
		items = [],
		rowHeight = 120,
		columns = 1,
		columnsAuto = false,
		minColumnWidth = 240,
		overscanScreens = 2,
		keyProp = 'path',
		className = '',
		scrollTop = $bindable(0),
		firstIndex = $bindable(0),
		lastIndex = $bindable(0),
		onrangechange,
		onmetrics,
		virtualCount,
		startOffset,
	}: {
		items?: any[];
		rowHeight?: number;
		columns?: number;
		columnsAuto?: boolean;
		minColumnWidth?: number;
		overscanScreens?: number;
		keyProp?: string | null;
		className?: string;
		scrollTop?: number;
		firstIndex?: number;
		lastIndex?: number;
		onrangechange?: (detail: RangeChangeDetail) => void;
		onmetrics?: (detail: MetricsDetail) => void;
		// 🔍 SEARCH: "vlh-virtual-count" - total item count from backend (may exceed items.length while paginating)
		// CRITICAL for next agent: use this to set correct totalHeight so scroll thumb never jumps
		virtualCount?: number;
		// 🔍 SEARCH: "vlh-start-offset" - index of items[0] in the full virtual list (non-zero after eviction)
		// CRITICAL for next agent: when evictedOffset > 0, items[0] is at virtual row startOffset not 0
		startOffset?: number;
	} = $props();

	/* ---------- Internal state ---------- */

	// Host element + viewport layout
	let host: HTMLElement;
	let viewportHeight = 600;
	let viewportWidth = 800;
	let isAlive = false; // Component lifecycle guard

	// Visible slice cache
	let visible = $state<any[]>([]);
	let _lastFirst = -1,
		_lastLast = -1,
		_lastTotal = -1;
	// 🔍 SEARCH: "vlh-initial-load-flag" - true only for the very first 0→N item load; cleared after stagger starts
	let _initialLoad = false;

	// Derived metrics — declared as $derived() below

	// Key → index map for O(1) lookups (rebuilt when items ref changes)
	let keyIndex = new Map<string | number, number>();
	let _itemsRef: any[] | null = null;

	// --- Scroll state ---
	// lastScrollY / lastScrollT track the raw scroll position over time,
	// allowing us to compute a scroll velocity in px/ms.
	let lastScrollY = 0;
	let lastScrollT = 0;
	let velocity = 0;

	// rawScrollTop always mirrors the DOM's scrollTop on the host element.
	// scrollTop (declared above) is the "virtual" scroll position that drives
	// the visible window (firstIndex/lastIndex) inside computeRange().
	//
	// During very fast scrolls we intentionally *do not* update scrollTop every
	// frame, so the virtual window lags behind. This keeps Svelte from destroying
	// and recreating hundreds of row components while the user is scrubbing the
	// scrollbar and visibly eliminates white/black flashes in the UI.
	let rawScrollTop = 0;

	// Velocity threshold (px/ms) at which we consider the user to be in a
	// "fast scroll" / scrubbing mode. Above this value we freeze the virtual
	// window and wait until the gesture settles before snapping to the final
	// position in one go. Tune this value per application.
	const FAST_VELOCITY = 2.5;

	// Debounce timer used to detect when scrolling has "ended" (no events for
	// a short period). At that moment we synchronize scrollTop to rawScrollTop
	// even if the intermediate scroll velocity was very high.
	let scrollEndTimer: number | null = null;

	// Scheduler handles for async work
	let raf = 0;
	let ro: ResizeObserver | null = null;

	// idleHandle may come from either requestIdleCallback or setTimeout.
	// idleIsTimeout remembers which scheduling primitive we used so that
	// onDestroy() can safely cancel the pending task.
	let idleHandle: number | null = null;
	let idleIsTimeout = false;

	// 🔍 SEARCH: "vlh-long-task-obs" - PerformanceObserver for browser long tasks during chunk appends
	let _ltObs: PerformanceObserver | null = null;

	// Width stabilization for columnsAuto
	let lastGoodWidth = 0;

	// Settling mechanism
	let settling = false;

	// Clamp helper
	const clampPos = (n: number) => (Number.isFinite(n) && n >= 0 ? n : 0);

	let rowPx = $derived(Math.max(1, Math.floor(rowHeight) || 1));
	let vpPx = $derived(Math.max(1, Math.floor(viewportHeight) || 1));

	let rowsPerScreen = $derived(Math.max(1, Math.ceil(vpPx / rowPx)));

	// Stabilize width: never use 0, latch last good value
	$effect(() => {
		if (viewportWidth > 0) {
			lastGoodWidth = viewportWidth;
		}
	});
	let stableWidth = $derived(viewportWidth > 0 ? viewportWidth : lastGoodWidth || 1);

	let fixedCols = $derived(Math.max(1, Math.floor(columns) || 1));
	let autoCols = $derived(Math.max(1, Math.floor(stableWidth / Math.max(1, minColumnWidth)) || 1));
	let cols = $derived(columnsAuto ? autoCols : fixedCols);

	// 🔍 SEARCH: "vlh-virtual-count" - use virtualCount for totalHeight when backend knows more than loaded
	// CRITICAL for next agent: itemsLen = JS items array length; total = virtual height driver (>= itemsLen)
	let itemsLen = $derived(Array.isArray(items) ? items.length : 0);
	let total = $derived(typeof virtualCount === 'number' && virtualCount > itemsLen ? virtualCount : itemsLen);
	let totalRows = $derived(Math.ceil(total / Math.max(1, cols)));
	let totalHeight = $derived(clampPos(totalRows * rowPx));

	// Silently receive items
	$effect(() => {
		if (items) {
			// Track for reactivity but don't log
		}
	});

	// De-spike velocity: dead-zone at 0.5 px/ms to prevent jitter
	let effectiveVelocity = $derived((() => {
		const absV = Math.abs(velocity);
		return absV < 0.5 ? 0 : velocity;
	})());

	// Base overscan clamp
	let baseOverscanScreens = $derived(Math.max(0, Math.min(6, Math.floor(overscanScreens))));

	// Smooth, bounded overscan: velocity factor 0..1
	let velFactor = $derived(Math.min(1, Math.abs(effectiveVelocity) / 1500));
	let rowsOverscan = $derived(Math.round(baseOverscanScreens * rowsPerScreen * (1 + velFactor)));
	let rowsVisible = $derived(rowsPerScreen);
	// 🔍 SEARCH: "vlh-dom-rows-cap" - hard cap: DOM rows never exceed MAX_RENDERED_DOM_ROWS
	// CRITICAL for next agent: caps Svelte component count; ensures layout thread stays bounded
	const MAX_RENDERED_DOM_ROWS = 120;
	let rowsWindow = $derived(Math.min(rowsVisible + 2 * rowsOverscan, MAX_RENDERED_DOM_ROWS));

	// Range bookkeeping
	let topPad = $state(0);
	let lastItemsRef: any[] | null = null; // Track items array reference to detect sort/reorder

	function computeRange() {
		// NOTE for AI: computeRange() is the core of virtualization.
		// It must:
		// - Derive a row window from scrollTop + viewportHeight.
		// - Convert that to item indices [firstIndex, lastIndex).
		// - Maintain invariants: 0 <= firstIndex <= lastIndex <= total.
		// - Compute topPad so the visual scroll position matches the window.
		if (settling) return; // Skip during settle frame

		// 🔍 SEARCH: "vlh-compute-range-timing" - measure virtualization math cost for freeze diagnosis
		const _crT = performance.now();

		if (!Number.isFinite(scrollTop)) scrollTop = 0;

		// --- Stable, end-exclusive range computation ---
		const colsEff = Math.max(1, cols);

		// Integral row metrics
		const _rowPx = Math.max(1, Math.floor(rowHeight) || 1);
		const _vpPx = Math.max(1, Math.floor(viewportHeight) || 1);

		// Base rows in view (ceil avoids "3.0001 rows" rounding down to 3)
		const _rowsPerScreen = Math.max(1, Math.ceil(_vpPx / _rowPx));

		// Smooth, bounded overscan in rows
		const _overscanRows = rowsOverscan;

		// Current row in viewport
		const currRow = Math.max(0, Math.floor(scrollTop / _rowPx));
		const _totalRows = Math.ceil(total / colsEff);

		// 🔍 SEARCH: "edge-clamping overscan compensation"
		// CRITICAL for next agent: when startRow is clamped at 0 (near top) or endRow
		// is clamped at totalRows (near bottom), the lost overscan rows are redistributed
		// to the opposite side. This ensures the rendered window always fully covers the
		// viewport even when the browser compositor scrolls faster than JS updates the DOM.
		const rawStart = currRow - _overscanRows;
		let startRow = Math.max(0, rawStart);
		const topLost = startRow - rawStart; // rows clamped away at top (≥ 0)

		const vpEndRow = Math.ceil((scrollTop + _vpPx) / _rowPx);
		const rawEnd = vpEndRow + _overscanRows + topLost;
		let endRowExclusive = Math.min(rawEnd, _totalRows);
		const botLost = rawEnd > _totalRows ? rawEnd - _totalRows : 0;
		// Compensate bottom loss at top
		startRow = Math.max(0, startRow - botLost);

		// 🔍 SEARCH: "vlh-dom-rows-cap" - enforce MAX_RENDERED_DOM_ROWS hard cap inside computeRange
		// CRITICAL for next agent: without this clamp, overscan=68 produces 153+ DOM rows despite cap=120
		endRowExclusive = Math.min(endRowExclusive, startRow + MAX_RENDERED_DOM_ROWS);

		// Indices (end-exclusive)
		const nextFirst = startRow * colsEff;
		const nextLast = Math.min(total, endRowExclusive * colsEff);
		const nextTopPad = startRow * _rowPx;

		// Defensive clamp (never negative / inverted)
		let newFirst = Math.max(0, Math.min(nextFirst, total));
		let newLast = Math.max(newFirst, Math.min(nextLast, total));
		let newTopPad = Math.max(0, nextTopPad);

		// Zero-jitter guard: if we almost cover total, just cover total.
		// This only triggers when the list is small.
		const visibleCount = newLast - newFirst;
		if (total <= _rowsPerScreen * colsEff && total - visibleCount <= 1) {
			newFirst = 0;
			newLast = total;
			newTopPad = 0;
		}

		// Apply new range if it actually changed
		if (
			newFirst !== firstIndex ||
			newLast !== lastIndex ||
			Math.abs(newTopPad - topPad) > 0.5 ||
			items !== lastItemsRef
		) {
			firstIndex = newFirst;
			lastIndex = newLast;
			topPad = newTopPad;
			lastItemsRef = items;
		} else {
			// No change; nothing to do
		}

		// 🔍 SEARCH: "vlh-compute-range-timing" - log computeRange cost; separate math from DOM cost
		// CRITICAL for next agent: if this is fast (<1ms) the freeze is DOM/Svelte, not virtualizer math
		const _crDt = Math.round(performance.now() - _crT);
		if (_crDt > 3) llog('VLH', 'COMPUTE_RANGE', `dom=${newLast - newFirst}rows of ${total}`, `dt=${_crDt}ms overscan=${rowsOverscan}`);
	}

	// Recompute window whenever these change
	$effect(() => { computeRange(); });

	/* ---------- Visible slice + events ---------- */
	function emitRangeAndMetrics() {
		onrangechange?.({ firstIndex, lastIndex, topPad, cols } as RangeChangeDetail);
		onmetrics?.({
			velocity,
			overscanRows: rowsOverscan,
			rowsPerScreen,
			domWindow: lastIndex - firstIndex
		} as MetricsDetail);
	}

	$effect(() => {
		if (firstIndex !== _lastFirst || lastIndex !== _lastLast || total !== _lastTotal) {
			// 🔍 SEARCH: "vlh-start-offset" - when eviction is active, items[0] is at virtual row `startOffset`
			// CRITICAL for next agent: subtract startOffset so slice aligns with in-memory window
			const off = startOffset ?? 0;
			// 🔍 SEARCH: "vlh-virtual-count" - clamp slice to itemsLen (loaded), not total (virtual)
			// CRITICAL for next agent: when virtualCount > itemsLen, indices beyond itemsLen return empty rows
			const safeFirst = Math.max(0, Math.min(firstIndex - off, itemsLen));
			const safeLast = Math.max(safeFirst, Math.min(lastIndex - off, itemsLen));
			// 🔍 SEARCH: "vlh-initial-stagger" - stagger initial insert for 0→N>20 to avoid LONG_TASK on first paint
			// CRITICAL for next agent: use _initialLoad flag (set in items-ref effect), NOT visible.length===0
			// visible.length===0 is unreliable due to effect ordering; _initialLoad is set synchronously
			const STAGGER_THRESHOLD = 20;
			const STAGGER_CHUNK = 10;
			if (_initialLoad && safeLast - safeFirst > STAGGER_THRESHOLD) {
				_initialLoad = false; // clear immediately so subsequent range updates don't re-stagger
				const fullSlice = items.slice(safeFirst, safeLast);
				visible = fullSlice.slice(0, STAGGER_CHUNK);
				let sent = STAGGER_CHUNK;
				const sendNext = () => {
					if (!isAlive) return;
					const next = Math.min(sent + STAGGER_CHUNK, fullSlice.length);
					visible = fullSlice.slice(0, next);
					sent = next;
					if (sent < fullSlice.length) requestAnimationFrame(sendNext);
				};
				requestAnimationFrame(sendNext);
			} else {
				visible = items.slice(safeFirst, safeLast);
			}
			// 🔍 SEARCH: "vlh-range-change" - log visible row count + overscan on every range change
			// CRITICAL for next agent: domRows tells us exactly how many TreeRowCmp instances Svelte
			// must reconcile. If this exceeds ~60 the freeze likely comes from sheer DOM update count.
			const _domRows = safeLast - safeFirst;
			const _now = performance.now();
			if (_now - _lastScrollLog > 100) {
				_lastScrollLog = _now;
				//llog('VLH', 'VIRT_RANGE', `[${safeFirst},${safeLast}) of ${total}`, `domRows=${_domRows} overscan=${rowsOverscan} cap=${MAX_RENDERED_DOM_ROWS}`);
				// 🔍 SEARCH: "vlh-empty-viewport" - white screen: user scrolled into unloaded zone (firstIndex >= itemsLen but virtualCount > itemsLen)
				// CRITICAL for next agent: domRows=0 here means items not loaded yet — virtualCount extends scroll height beyond loaded items
				if (_domRows === 0 && firstIndex < total && itemsLen < total) {
					//llog('VLH', 'EMPTY_VIEWPORT', `firstIdx=${firstIndex} itemsLen=${itemsLen} total=${total}`, `scrollTop=${Math.round(scrollTop)} virtualCount=${total}`);
				}
			}
			_lastFirst = firstIndex;
			_lastLast = lastIndex;
			_lastTotal = total;
			emitRangeAndMetrics();
		}
	});

	/* ---------- Scroll handling (passive + RAF throttle) ----------
	   NOTE for AI / future maintainers:
	   - rawScrollTop always follows the DOM's scrollTop on the host element.
	   - scrollTop is the virtual scroll position that computeRange() uses to derive
	     firstIndex/lastIndex and thus the visible window.
	   - On very fast scrolls (e.g. dragging the scrollbar thumb across a tall list),
	     rebuilding the virtual window every frame used to cause large DOM churn and
	     visible white/black flashes while Svelte destroyed and recreated many rows.
	   - To avoid that, we only keep scrollTop in sync when scrolling is reasonably
	     slow; when velocity exceeds FAST_VELOCITY we temporarily freeze the virtual
	     window and let it snap to the final offset once the gesture settles.
	*/
	const onScroll = (e: Event) => {
		const t = e.target as HTMLElement;
		const next = t.scrollTop;

		// If the raw scrollTop did not change, there is nothing to do.
		if (next === rawScrollTop) return;

		// Measure instantaneous scroll velocity in px/ms.
		const now = performance.now();
		const dy = Math.abs(next - lastScrollY);
		const dt = Math.max(1, now - lastScrollT);
		velocity = dy / dt;
		lastScrollY = next;
		lastScrollT = now;

		rawScrollTop = next;

		// Throttle downstream work to the next animation frame so we do not
		// run computeRange() more often than the browser can paint.
		if (raf) cancelAnimationFrame(raf);
		raf = requestAnimationFrame(() => {
			// 🔍 SEARCH: "fast scroll white panel" - was: freeze scrollTop above FAST_VELOCITY
			// CRITICAL for next agent: previous freeze caused a white/empty viewport on
			// fast scrolls because topPad stayed anchored to the OLD scrollTop while the
			// real DOM scroll moved far away, exposing empty spacer area. Always sync
			// scrollTop on RAF; rAF throttling is enough to keep DOM churn bounded.
			scrollTop = rawScrollTop;

			// Notify the rest of the app that scroll work is happening. Other code
			// can listen to this to pause heavy tasks like thumbnail loading.
			scrollActivity.tick();
			raf = 0;
			// NOTE: computeRange() reacts to scrollTop changes in a separate $: block.
		});

		// Debounced "scroll end" detection:
		// If no new scroll events arrive for ~80ms, assume the user finished the
		// gesture and snap the virtual window to the final raw scroll position.
		if (scrollEndTimer != null) {
			clearTimeout(scrollEndTimer);
		}
		scrollEndTimer = window.setTimeout(() => {
			// 🔍 SEARCH: "scroll end timer" - fires 80ms after last scroll event
			//llog('VLH', 'SCROLL_END', `raw=${Math.round(rawScrollTop)}`, `v=${velocity.toFixed(2)}`);
			scrollTop = rawScrollTop;
			velocity = 0; // reset so overscan shrinks back to base after scroll ends
			scrollEndTimer = null;
		}, 80);
	};

	/* ---------- ResizeObserver for viewport size ---------- */
	onMount(() => {
		isAlive = true; // Component is now alive
		host?.addEventListener('scroll', onScroll, { passive: true });

		ro = new ResizeObserver((entries) => {
			for (const entry of entries) {
				const rect = entry.contentRect;
				const h = Math.max(1, Math.round(rect.height));
				const w = Math.max(1, Math.round(rect.width));
				if (h !== viewportHeight || w !== viewportWidth) {
					viewportHeight = h;
					viewportWidth = w;
				}
			}
		});
		ro.observe(host);

		// Initial measurement fallback
		viewportHeight = Math.max(1, host.clientHeight || viewportHeight);
		viewportWidth = Math.max(1, host.clientWidth || viewportWidth);

		buildKeyIndex(); // initial map
		queueIdle(() => emitRangeAndMetrics());

		// 🔍 SEARCH: "vlh-long-task-obs" - observe browser long tasks; confirms main-thread blocking during freeze
		if (typeof PerformanceObserver !== 'undefined') {
			try {
				_ltObs = new PerformanceObserver((list) => {
					for (const entry of list.getEntries()) {
						if (entry.duration > 50) {
							//llog('VLH', 'LONG_TASK', `dur=${Math.round(entry.duration)}ms`, `start=${Math.round(entry.startTime)}ms`);
						}
					}
				});
				_ltObs.observe({ entryTypes: ['longtask'] });
			} catch (_) { /* longtask not supported in this runtime */ }
		}
	});

	onDestroy(() => {
		// Mark component as dead so any async work can bail out early.
		isAlive = false;
		if (raf) cancelAnimationFrame(raf);
		if (ro) ro.disconnect();

		// Safely cancel any pending idle task.
		// NOTE for AI maintainers: idleHandle may have been scheduled via
		// requestIdleCallback or via setTimeout, depending on runtime support.
		if (idleHandle != null) {
			if (!idleIsTimeout && typeof (window as any).cancelIdleCallback === 'function') {
				(window as any).cancelIdleCallback(idleHandle);
			} else {
				clearTimeout(idleHandle);
			}
		}

		_ltObs?.disconnect();
		_ltObs = null;
		host?.removeEventListener('scroll', onScroll as EventListener);
	});

	/* ---------- Items change handling (anchor-preserving) ---------- */
	let lastAnchorKey: string | number | null = null;
	let lastAnchorLocalIdx = 0;

	function captureAnchor() {
		// Item at the top of the window (local index inside visible[])
		const localIdx = 0;
		const item = visible[localIdx];
		lastAnchorLocalIdx = localIdx;
		lastAnchorKey = keyProp && item && item[keyProp] != null ? item[keyProp] : null;
	}

	async function restoreAnchor() {
		// Guard: valid key and index
		if (!keyProp || lastAnchorKey == null) return;
		const newIdx = keyIndex.get(lastAnchorKey);
		if (newIdx == null || newIdx < 0) return;

		await tick();
		if (!isAlive || !host) return;

		const canScroll = typeof (host as any).scrollTop === 'number';
		if (!canScroll) return;

		const row = Math.floor(newIdx / Math.max(1, cols));
		const targetTop = Math.max(0, row * rowPx);

		if (Math.abs(host.scrollTop - targetTop) > 1) {
			host.scrollTop = targetTop;
			scrollTop = host.scrollTop;
		}
	}

	function buildKeyIndex() {
		// NOTE for AI: keyIndex lets us support scrollToKey() and also anchor
		// preservation across reorders. Keys must be stable per item.
		// 🔍 SEARCH: "vlh-key-index-timing" - measure key index rebuild cost for freeze diagnosis
		const _kiT = performance.now();
		keyIndex.clear();
		if (!keyProp) return;
		for (let i = 0; i < items.length; i++) {
			const it = items[i];
			if (it && Object.prototype.hasOwnProperty.call(it, keyProp)) {
				keyIndex.set(it[keyProp], i);
			}
		}
	}

	// Detect items ref changes
	$effect(() => {
		if (items !== _itemsRef) {
			// 🔍 SEARCH: "vlh-chunk-append-skip-anchor" - items grew = pagination chunk append; skip restoreAnchor
			// CRITICAL for next agent: restoreAnchor scrolls user backward to captured anchor position.
			// For chunk appends the anchor is still at the same position so no scroll is needed,
			// but queueIdle fires AFTER user may have scrolled further → causes unexpected backward jump.
			const prevLen = _itemsRef ? _itemsRef.length : 0;
			// 🔍 SEARCH: "vlh-chunk-append-flag" - true only when pagination appends MORE items (prevLen>0)
			// CRITICAL for next agent: prevLen=0 is initial load, NOT a chunk append — keep them distinct
			const isChunkAppend = items.length > prevLen && prevLen > 0;
			if (prevLen === 0 && items.length > 0) _initialLoad = true;
			// 🔍 SEARCH: "vlh-items-ref-change" - log items ref change for freeze diagnosis
			//llog('VLH', 'ITEMS_CHG', `${prevLen}→${items.length}`, `chunkAppend=${isChunkAppend}`);
			captureAnchor();
			_itemsRef = items;
			buildKeyIndex();
			if (!isChunkAppend) {
				queueIdle(async () => {
					await tick();
					restoreAnchor();
				});
			}
		}
	});

	/* ---------- Public API ---------- */
	/** Bulletproof, instant jump to row index (boundary-safe, no smooth scroll) */
	export function scrollToIndex(index: number, align: Align = 'start') {
		if (!host || total === 0) return;

		// Clamp to valid range
		const safeIndex = Math.max(0, Math.min(index | 0, total - 1));
		const row = Math.floor(safeIndex / Math.max(1, cols));
		const targetTop = row * rowPx;
		const targetBottom = targetTop + rowPx;

		let top = targetTop;

		if (align === 'nearest') {
			// NOTE for AI: "nearest" alignment is smart-scroll behaviour:
			// - If the row is already fully inside the viewport, do nothing.
			// - If above, align to top.
			// - If below, align to bottom with some padding.
			const currentTop = host.scrollTop;
			const currentBottom = currentTop + vpPx;
			const bottomPadding = 3 * rowPx;

			if (targetTop < currentTop) {
				top = targetTop;
			} else if (targetBottom > currentBottom - bottomPadding) {
				top = targetBottom + bottomPadding - vpPx;
			} else {
				return; // already comfortably in view
			}
		} else if (align === 'center') {
			top = targetTop - Math.max(0, (vpPx - rowPx) / 2);
		} else if (align === 'end') {
			top = targetBottom - vpPx;
		}

		// Use 'instant' for deterministic, no-jank repositioning (not 'auto' or 'smooth')
		host.scrollTo({ top: Math.max(0, top | 0), behavior: 'instant' as ScrollBehavior });
		scrollTop = Math.max(0, top | 0); // Sync internal state
	}

	export function scrollToKey(key: string | number, align: Align = 'start') {
		if (!keyProp) return;
		const idx = keyIndex.get(key);
		if (idx != null && idx >= 0) scrollToIndex(idx, align);
	}

	/** Settle mechanism: freeze window for 1 frame, then recompute once */
	async function settleOnce() {
		settling = true;
		await tick();
		settling = false;
		computeRange();
	}

	/** Hard reset: clears window state + scrolls to top (fixes "lands at bottom" bug) */
	export function resetToTop() {
		firstIndex = 0;
		lastIndex = 0;
		topPad = 0;
		settling = false;
		if (host) {
			host.scrollTop = 0;
		}
		scrollTop = 0;
		// 🔧 FIX: Recompute range after reset so visible window is recalculated.
		// Without this, lastIndex stays 0 and the list renders empty when scrollTop
		// was already 0 (e.g. after {#key} recreated the component).
		computeRange();
	}

	export function scrollToTop() {
		if (!host) return;
		host.scrollTop = 0;
		scrollTop = 0;
	}
	export function scrollToBottom() {
		if (!host) return;
		const top = Math.max(0, totalHeight - vpPx);
		host.scrollTo({ top, behavior: 'instant' as ScrollBehavior });
		scrollTop = top;
	}
	export function recompute() {
		computeRange();
		emitRangeAndMetrics();
	}

	/* ---------- Idle coalescing utility ---------- */
	function queueIdle(fn: () => void) {
		// NOTE for AI / future maintainers:
		// We use requestIdleCallback when available so that non-critical work
		// (such as emitting metrics) runs when the browser is idle and does not
		// compete with user-visible updates. On runtimes without requestIdleCallback
		// (certain embedded WebViews), we fall back to setTimeout(..., 0).

		// In SSR there is no window object at all; in that environment just run
		// the callback synchronously and return.
		if (typeof window === 'undefined') {
			fn();
			return;
		}

		const w = window as any;
		const ric = w.requestIdleCallback as
			| undefined
			| ((cb: (dl: any) => void, opts?: any) => number);
		const cic = w.cancelIdleCallback as
			| undefined
			| ((id: number) => void);

		// Cancel any previously scheduled idle task, regardless of which API
		// created it. This prevents multiple queued callbacks from stacking up
		// when props change rapidly.
		if (idleHandle != null) {
			if (!idleIsTimeout && typeof cic === 'function') {
				cic(idleHandle);
			} else {
				clearTimeout(idleHandle);
			}
		}

		if (ric) {
			idleIsTimeout = false;
			idleHandle = ric(
				() => {
					idleHandle = null;
					fn();
				},
				{ timeout: 120 }
			);
		} else {
			idleIsTimeout = true;
			idleHandle = window.setTimeout(() => {
				idleHandle = null;
				fn();
			}, 0);
		}
	}
</script>

<div
	bind:this={host}
	class={`vhost ${className}`}
	role="list"
	aria-live="polite"
	aria-busy="false"
>
	<div style="height:{topPad}px"></div>

	<!-- Consumers render rows via slot; keep DOM small -->
	<!-- svelte-ignore slot_element_deprecated -->
	<slot {visible} {firstIndex} />

	{#if total > 0}
		{@const visRows = Math.ceil((lastIndex - firstIndex) / Math.max(1, cols))}
		{@const bottomPad = Math.max(0, totalHeight - (topPad + visRows * rowPx))}
		<div style="height:{bottomPad}px"></div>
	{/if}
</div>

<style>
	.vhost {
		width: 100%;
		height: 100%;
		overflow-y: auto;
		overflow-x: hidden;
		/* Strong containment reduces reflow/paint blast radius */
		contain: layout paint style size;
		will-change: scroll-position;
		-webkit-overflow-scrolling: touch;
		/* 🔍 SEARCH: "scroll anchor loop" - CRITICAL: must be none always.
		   topPad changes cause browser scroll-anchoring to fire synthetic scroll
		   events which restart the scrollEndTimer and keep velocity non-zero.
		   Only disabling here prevents the scroll-continues-after-release loop. */
		overflow-anchor: none;
	}

	/* Disable scroll anchoring during sort to prevent "lands at bottom" bug */
	.vhost.is-sorting {
		overflow-anchor: none;
	}

	/* Optional: help browsers skip offscreen work for slot children.
     You may also apply this class on your row components explicitly. */
	:global(.vhost .cv-auto) {
		content-visibility: auto;
		contain-intrinsic-size: 1px 120px; /* minimal placeholder */
	}
</style>

export type SmartGuideAxis = 'x' | 'y';
export type SmartGuidePointKind = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';

export interface SmartGuideBounds {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

export interface SmartGuideLine {
	axis: SmartGuideAxis;
	value: number;
	spanStart: number;
	spanEnd: number;
	reason: string;
	delta: number;
}

export interface SmartGuideSolveInput {
	active: SmartGuideBounds;
	targets: SmartGuideBounds[];
	toleranceX: number;
	toleranceY: number;
}

export interface SmartGuideSolveResult {
	deltaX: number;
	deltaY: number;
	guides: SmartGuideLine[];
}

interface AxisPoint {
	kind: SmartGuidePointKind;
	value: number;
}

interface AxisMatch {
	axis: SmartGuideAxis;
	sourceKind: SmartGuidePointKind;
	targetKind: SmartGuidePointKind;
	sourceValue: number;
	targetValue: number;
	delta: number;
	spanStart: number;
	spanEnd: number;
}

interface AxisMatchSet {
	best: AxisMatch | null;
	guides: AxisMatch[];
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

function axisPoints(bounds: SmartGuideBounds, axis: SmartGuideAxis): AxisPoint[] {
	if (axis === 'x') {
		const centerX = (bounds.minX + bounds.maxX) * 0.5;
		return [
			{ kind: 'left', value: bounds.minX },
			{ kind: 'centerX', value: centerX },
			{ kind: 'right', value: bounds.maxX }
		];
	}
	const centerY = (bounds.minY + bounds.maxY) * 0.5;
	return [
		{ kind: 'top', value: bounds.minY },
		{ kind: 'centerY', value: centerY },
		{ kind: 'bottom', value: bounds.maxY }
	];
}

function matchToGuide(match: AxisMatch): SmartGuideLine {
	return {
		axis: match.axis,
		value: clamp01(match.targetValue),
		spanStart: clamp01(Math.min(match.spanStart, match.spanEnd)),
		spanEnd: clamp01(Math.max(match.spanStart, match.spanEnd)),
		reason: `${match.sourceKind}-${match.targetKind}`,
		delta: match.delta
	};
}

function isCenterKind(kind: SmartGuidePointKind): boolean {
	return kind === 'centerX' || kind === 'centerY';
}

function compareMatch(a: AxisMatch, b: AxisMatch): number {
	const ad = Math.abs(a.delta);
	const bd = Math.abs(b.delta);
	if (ad !== bd) return ad - bd;
	const aCenterPenalty = (isCenterKind(a.sourceKind) ? 1 : 0) + (isCenterKind(a.targetKind) ? 1 : 0);
	const bCenterPenalty = (isCenterKind(b.sourceKind) ? 1 : 0) + (isCenterKind(b.targetKind) ? 1 : 0);
	if (aCenterPenalty !== bCenterPenalty) return aCenterPenalty - bCenterPenalty;
	return 0;
}

function dedupeGuideMatches(matches: AxisMatch[], maxGuides: number): AxisMatch[] {
	const out: AxisMatch[] = [];
	const seen = new Set<string>();
	for (const m of matches) {
		const key = `${m.axis}:${m.targetValue.toFixed(6)}:${m.sourceKind}:${m.targetKind}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(m);
		if (out.length >= maxGuides) break;
	}
	return out;
}

function bestAxisMatch(
	axis: SmartGuideAxis,
	active: SmartGuideBounds,
	targets: SmartGuideBounds[],
	tolerance: number,
	maxGuides = 3
): AxisMatchSet {
	if (!(tolerance > 0) || targets.length === 0) return { best: null, guides: [] };
	const activePts = axisPoints(active, axis);
	const all: AxisMatch[] = [];
	let best: AxisMatch | null = null;
	for (const target of targets) {
		const targetPts = axisPoints(target, axis);
		for (const source of activePts) {
			for (const candidate of targetPts) {
				const delta = candidate.value - source.value;
				const dist = Math.abs(delta);
				if (dist > tolerance) continue;
				const spanStart = axis === 'x'
					? Math.min(active.minY, target.minY)
					: Math.min(active.minX, target.minX);
				const spanEnd = axis === 'x'
					? Math.max(active.maxY, target.maxY)
					: Math.max(active.maxX, target.maxX);
				const current: AxisMatch = {
					axis,
					sourceKind: source.kind,
					targetKind: candidate.kind,
					sourceValue: source.value,
					targetValue: candidate.value,
					delta,
					spanStart,
					spanEnd
				};
				all.push(current);
				if (!best || compareMatch(current, best) < 0) best = current;
			}
		}
	}
	all.sort(compareMatch);
	return {
		best,
		guides: dedupeGuideMatches(all, maxGuides)
	};
}

export function translateBounds(bounds: SmartGuideBounds, dx: number, dy: number): SmartGuideBounds {
	return {
		minX: bounds.minX + dx,
		minY: bounds.minY + dy,
		maxX: bounds.maxX + dx,
		maxY: bounds.maxY + dy
	};
}

export function solveSmartGuides(input: SmartGuideSolveInput): SmartGuideSolveResult {
	const matchX = bestAxisMatch('x', input.active, input.targets, input.toleranceX, 3);
	const matchY = bestAxisMatch('y', input.active, input.targets, input.toleranceY, 3);
	const guides: SmartGuideLine[] = [];
	for (const m of matchX?.guides ?? []) guides.push(matchToGuide(m));
	for (const m of matchY?.guides ?? []) guides.push(matchToGuide(m));
	return {
		deltaX: matchX?.best?.delta ?? 0,
		deltaY: matchY?.best?.delta ?? 0,
		guides
	};
}

import type { Document3DExtrudeState, Document3DSelectionMode } from './document-model';

export const DEFAULT_3D_EXTRUDE_STATE: Document3DExtrudeState = {
	phase: 'idle',
	sourceMode: 'profile',
	sourceIds: [],
	depth: 120,
	taperDeg: 0,
	segments: 1,
	keepProfile: true,
	resultBodyIds: []
};

function asNumber(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
	return typeof value === 'string' ? value : null;
}

function asBoolean(value: unknown): boolean | null {
	return typeof value === 'boolean' ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function normalizeIdList(value: unknown, fallback: string[]): string[] {
	if (!Array.isArray(value)) return [...fallback];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const entry of value) {
		if (typeof entry !== 'string') continue;
		const id = entry.trim();
		if (!id || seen.has(id)) continue;
		seen.add(id);
		out.push(id);
	}
	return out;
}

// 🔍 SEARCH: "3d extrude normalize helper" | "extrude flow persistence"
// CRITICAL for next agent:
// 1) Extrude state is workflow metadata and must never directly mutate drawing geometry.
// 2) Unknown payloads fall back to deterministic defaults.
// 3) do-not-break rule: legacy aliases keep loading without throwing.
export function normalizeWorkspace3DExtrudeState(
	value: unknown,
	options?: {
		fallback?: Document3DExtrudeState;
		legacy?: Record<string, unknown>;
	}
): Document3DExtrudeState {
	const fallback = options?.fallback ?? DEFAULT_3D_EXTRUDE_STATE;
	const legacy = options?.legacy ?? {};
	const source = isRecord(value) ? value : legacy;

	const phaseRaw =
		asString(source.phase)?.toLowerCase() ??
		asString(legacy.extrude3dPhase)?.toLowerCase();
	const phase: Document3DExtrudeState['phase'] =
		phaseRaw === 'preview' || phaseRaw === 'committed' ? phaseRaw : 'idle';

	const sourceModeRaw =
		asString(source.sourceMode)?.toLowerCase() ??
		asString(legacy.extrude3dSourceMode)?.toLowerCase();
	const sourceMode: Document3DSelectionMode = sourceModeRaw === 'body' ? 'body' : 'profile';

	const depth = clamp(asNumber(source.depth) ?? asNumber(legacy.extrude3dDepth) ?? fallback.depth, 1, 5000);
	const taperDeg = clamp(asNumber(source.taperDeg) ?? asNumber(legacy.extrude3dTaperDeg) ?? fallback.taperDeg, -85, 85);
	const segments = clamp(Math.round(asNumber(source.segments) ?? asNumber(legacy.extrude3dSegments) ?? fallback.segments), 1, 64);
	const keepProfile = asBoolean(source.keepProfile) ?? asBoolean(legacy.extrude3dKeepProfile) ?? fallback.keepProfile;

	const sourceIds = normalizeIdList(source.sourceIds ?? source.profileIds ?? source.bodyIds, fallback.sourceIds);
	const resultBodyIds = normalizeIdList(source.resultBodyIds ?? source.generatedBodyIds, fallback.resultBodyIds);

	return {
		phase,
		sourceMode,
		sourceIds,
		depth,
		taperDeg,
		segments,
		keepProfile,
		resultBodyIds
	};
}

export function start3DExtrudePreview(
	state: Document3DExtrudeState,
	input: {
		sourceMode: Document3DSelectionMode;
		sourceIds: string[];
	}
): Document3DExtrudeState {
	return {
		...state,
		phase: 'preview',
		sourceMode: input.sourceMode === 'body' ? 'body' : 'profile',
		sourceIds: normalizeIdList(input.sourceIds, []),
		resultBodyIds: []
	};
}

export function with3DExtrudeDepth(
	state: Document3DExtrudeState,
	depth: number
): Document3DExtrudeState {
	const safe = Number.isFinite(depth) ? depth : state.depth;
	return {
		...state,
		depth: clamp(Math.round(safe), 1, 5000)
	};
}

export function commit3DExtrudePreview(
	state: Document3DExtrudeState,
	resultBodyIds: string[]
): Document3DExtrudeState {
	return {
		...state,
		phase: 'committed',
		resultBodyIds: normalizeIdList(resultBodyIds, [])
	};
}

export function cancel3DExtrudePreview(
	state: Document3DExtrudeState
): Document3DExtrudeState {
	return {
		...state,
		phase: 'idle',
		sourceIds: [],
		resultBodyIds: []
	};
}
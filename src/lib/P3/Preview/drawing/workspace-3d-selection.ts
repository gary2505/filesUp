import type { Document3DSelectionMode, Document3DSelectionState } from './document-model';

export const DEFAULT_3D_SELECTION_STATE: Document3DSelectionState = {
	mode: 'profile',
	profileIds: [],
	bodyIds: []
};

function asString(value: unknown): string | null {
	return typeof value === 'string' ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

function normalizeIdList(value: unknown, fallback: string[]): string[] {
	if (!Array.isArray(value)) return [...fallback];
	const seen = new Set<string>();
	const out: string[] = [];
	for (const entry of value) {
		if (typeof entry !== 'string') continue;
		const id = entry.trim();
		if (!id || seen.has(id)) continue;
		seen.add(id);
		out.push(id);
	}
	return out;
}

// 🔍 SEARCH: "3d selection normalize helper" | "profile body mode persistence"
// CRITICAL for next agent:
// 1) Selection state is metadata-only and must not mutate geometry.
// 2) Unknown payloads fallback to deterministic defaults.
// 3) do-not-break rule: legacy flat aliases keep loading safely.
export function normalizeWorkspace3DSelectionState(
	value: unknown,
	options?: {
		fallback?: Document3DSelectionState;
		legacy?: Record<string, unknown>;
	}
): Document3DSelectionState {
	const fallback = options?.fallback ?? DEFAULT_3D_SELECTION_STATE;
	const legacy = options?.legacy ?? {};
	const source = isRecord(value) ? value : legacy;

	const modeRaw =
		asString(source.mode)?.toLowerCase() ??
		asString(legacy.selection3dMode)?.toLowerCase() ??
		asString(legacy.selectionMode3d)?.toLowerCase();
	const mode: Document3DSelectionMode = modeRaw === 'body' ? 'body' : 'profile';

	const profileIds = normalizeIdList(
		source.profileIds ?? source.selectedProfileIds ?? legacy.selectedProfileIds,
		fallback.profileIds
	);
	const bodyIds = normalizeIdList(
		source.bodyIds ?? source.selectedBodyIds ?? legacy.selectedBodyIds,
		fallback.bodyIds
	);

	return {
		mode,
		profileIds,
		bodyIds
	};
}

export function with3DSelectionMode(
	state: Document3DSelectionState,
	mode: Document3DSelectionMode
): Document3DSelectionState {
	return {
		...state,
		mode: mode === 'body' ? 'body' : 'profile'
	};
}

export function with3DProfileSelection(
	state: Document3DSelectionState,
	profileIds: string[]
): Document3DSelectionState {
	return {
		...state,
		profileIds: normalizeIdList(profileIds, [])
	};
}

export function with3DBodySelection(
	state: Document3DSelectionState,
	bodyIds: string[]
): Document3DSelectionState {
	return {
		...state,
		bodyIds: normalizeIdList(bodyIds, [])
	};
}

export function clear3DSelectionState(
	state: Document3DSelectionState
): Document3DSelectionState {
	return {
		...state,
		profileIds: [],
		bodyIds: []
	};
}
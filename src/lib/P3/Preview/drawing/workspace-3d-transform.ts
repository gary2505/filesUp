import type { Document3DBodyTransformState } from './document-model';

export const DEFAULT_3D_BODY_TRANSFORM: Document3DBodyTransformState = {
	tx: 0,
	ty: 0,
	tz: 0,
	rxDeg: 0,
	ryDeg: 0,
	rzDeg: 0
};

function asNumber(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function normalizeBodyTransform(value: unknown): Document3DBodyTransformState {
	if (!isRecord(value)) return { ...DEFAULT_3D_BODY_TRANSFORM };
	return {
		tx: clamp(asNumber(value.tx) ?? 0, -10000, 10000),
		ty: clamp(asNumber(value.ty) ?? 0, -10000, 10000),
		tz: clamp(asNumber(value.tz) ?? 0, -10000, 10000),
		rxDeg: clamp(asNumber(value.rxDeg) ?? 0, -3600, 3600),
		ryDeg: clamp(asNumber(value.ryDeg) ?? 0, -3600, 3600),
		rzDeg: clamp(asNumber(value.rzDeg) ?? 0, -3600, 3600)
	};
}

// 🔍 SEARCH: "3d body transforms normalize" | "gizmo transform persistence"
// CRITICAL for next agent:
// 1) Transform map is metadata-only and must not alter 2D item geometry directly.
// 2) Invalid entries are dropped; valid entries are normalized.
// 3) do-not-break rule: empty/invalid payload returns an empty map.
export function normalizeWorkspace3DBodyTransforms(
	value: unknown
): Record<string, Document3DBodyTransformState> {
	if (!isRecord(value)) return {};
	const out: Record<string, Document3DBodyTransformState> = {};
	for (const [key, entry] of Object.entries(value)) {
		const id = key.trim();
		if (!id) continue;
		out[id] = normalizeBodyTransform(entry);
	}
	return out;
}

export function translate3DBodiesBy(
	transforms: Record<string, Document3DBodyTransformState>,
	bodyIds: string[],
	delta: { x?: number; y?: number; z?: number }
): Record<string, Document3DBodyTransformState> {
	if (!bodyIds.length) return transforms;
	const dx = Number.isFinite(delta.x) ? delta.x! : 0;
	const dy = Number.isFinite(delta.y) ? delta.y! : 0;
	const dz = Number.isFinite(delta.z) ? delta.z! : 0;
	if (dx === 0 && dy === 0 && dz === 0) return transforms;

	const next = { ...transforms };
	for (const bodyId of bodyIds) {
		const prev = transforms[bodyId] ?? DEFAULT_3D_BODY_TRANSFORM;
		next[bodyId] = {
			...prev,
			tx: clamp(prev.tx + dx, -10000, 10000),
			ty: clamp(prev.ty + dy, -10000, 10000),
			tz: clamp(prev.tz + dz, -10000, 10000)
		};
	}
	return next;
}

export function rotate3DBodiesBy(
	transforms: Record<string, Document3DBodyTransformState>,
	bodyIds: string[],
	deltaDeg: { x?: number; y?: number; z?: number }
): Record<string, Document3DBodyTransformState> {
	if (!bodyIds.length) return transforms;
	const drx = Number.isFinite(deltaDeg.x) ? deltaDeg.x! : 0;
	const dry = Number.isFinite(deltaDeg.y) ? deltaDeg.y! : 0;
	const drz = Number.isFinite(deltaDeg.z) ? deltaDeg.z! : 0;
	if (drx === 0 && dry === 0 && drz === 0) return transforms;

	const next = { ...transforms };
	for (const bodyId of bodyIds) {
		const prev = transforms[bodyId] ?? DEFAULT_3D_BODY_TRANSFORM;
		next[bodyId] = {
			...prev,
			rxDeg: clamp(prev.rxDeg + drx, -3600, 3600),
			ryDeg: clamp(prev.ryDeg + dry, -3600, 3600),
			rzDeg: clamp(prev.rzDeg + drz, -3600, 3600)
		};
	}
	return next;
}

export function reset3DBodyTransforms(
	transforms: Record<string, Document3DBodyTransformState>,
	bodyIds: string[]
): Record<string, Document3DBodyTransformState> {
	if (!bodyIds.length) return transforms;
	const next = { ...transforms };
	for (const bodyId of bodyIds) {
		next[bodyId] = { ...DEFAULT_3D_BODY_TRANSFORM };
	}
	return next;
}
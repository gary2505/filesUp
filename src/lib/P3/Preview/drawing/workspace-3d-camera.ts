import type { Document3DCameraPreset, Document3DCameraState } from './document-model';
import type { PointN } from './drawing-model';

export const DEFAULT_3D_CAMERA_STATE: Document3DCameraState = {
	projection: 'perspective',
	preset: 'iso',
	orbitYawDeg: 32,
	orbitPitchDeg: 28,
	zoom: 1,
	panX: 0,
	panY: 0
};

function asNumber(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
	return typeof value === 'string' ? value : null;
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

// 🔍 SEARCH: "3d camera normalize helper" | "camera state fallback"
// CRITICAL for next agent:
// 1) This helper must normalize malformed payloads to stable defaults.
// 2) Legacy flat fields are accepted via optional `legacy` payload.
// 3) do-not-break rule: this is view/navigation metadata only.
export function normalizeWorkspaceCamera3DState(
	value: unknown,
	options?: {
		fallback?: Document3DCameraState;
		legacy?: Record<string, unknown>;
	}
): Document3DCameraState {
	const fallback = options?.fallback ?? DEFAULT_3D_CAMERA_STATE;
	const legacy = options?.legacy ?? {};
	const source = value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: legacy;

	const projectionRaw = asString(source.projection)?.toLowerCase();
	const projection = projectionRaw === 'isometric' ? 'isometric' : 'perspective';

	const presetRaw = asString(source.preset)?.toLowerCase();
	const preset: Document3DCameraPreset =
		presetRaw === 'top' ||
		presetRaw === 'front' ||
		presetRaw === 'right' ||
		presetRaw === 'left' ||
		presetRaw === 'back' ||
		presetRaw === 'bottom' ||
		presetRaw === 'iso'
			? presetRaw
			: fallback.preset;

	const orbitYawDeg = asNumber(source.orbitYawDeg) ?? asNumber(legacy.camera3dYawDeg) ?? fallback.orbitYawDeg;
	const orbitPitchDeg = clamp(
		asNumber(source.orbitPitchDeg) ?? asNumber(legacy.camera3dPitchDeg) ?? fallback.orbitPitchDeg,
		-85,
		85
	);
	const zoom = clamp(asNumber(source.zoom) ?? asNumber(legacy.camera3dZoom) ?? fallback.zoom, 0.2, 6);
	const panX = clamp(asNumber(source.panX) ?? asNumber(legacy.camera3dPanX) ?? fallback.panX, -4000, 4000);
	const panY = clamp(asNumber(source.panY) ?? asNumber(legacy.camera3dPanY) ?? fallback.panY, -4000, 4000);

	return {
		projection,
		preset,
		orbitYawDeg,
		orbitPitchDeg,
		zoom,
		panX,
		panY
	};
}

export function with3DCameraProjection(
	camera: Document3DCameraState,
	projection: Document3DCameraState['projection']
): Document3DCameraState {
	return {
		...camera,
		projection: projection === 'isometric' ? 'isometric' : 'perspective'
	};
}

export function with3DCameraPreset(
	camera: Document3DCameraState,
	preset: Document3DCameraPreset
): Document3DCameraState {
	// 🔍 SEARCH: "3d camera preset angles" | "front center layout"
	// CRITICAL for next agent:
	// 1) Keep opposite pairs aligned: front/back, left/right, top/bottom.
	// 2) Top/bottom use near-orthographic pitch caps (±85) to avoid singular flips.
	// 3) do-not-break rule: preset apply changes orientation only; pan/zoom are preserved.
	if (preset === 'top') return { ...camera, preset: 'top', orbitYawDeg: 0, orbitPitchDeg: 85 };
	if (preset === 'bottom') return { ...camera, preset: 'bottom', orbitYawDeg: 0, orbitPitchDeg: -85 };
	if (preset === 'front') return { ...camera, preset: 'front', orbitYawDeg: 0, orbitPitchDeg: 0 };
	if (preset === 'back') return { ...camera, preset: 'back', orbitYawDeg: 180, orbitPitchDeg: 0 };
	if (preset === 'right') return { ...camera, preset: 'right', orbitYawDeg: 90, orbitPitchDeg: 0 };
	if (preset === 'left') return { ...camera, preset: 'left', orbitYawDeg: -90, orbitPitchDeg: 0 };
	return { ...camera, preset: 'iso', orbitYawDeg: 32, orbitPitchDeg: 28 };
}

export function orbit3DCameraBy(
	camera: Document3DCameraState,
	deltaYawDeg: number,
	deltaPitchDeg: number
): Document3DCameraState {
	const nextYaw = camera.orbitYawDeg + (Number.isFinite(deltaYawDeg) ? deltaYawDeg : 0);
	const nextPitch = clamp(camera.orbitPitchDeg + (Number.isFinite(deltaPitchDeg) ? deltaPitchDeg : 0), -85, 85);
	return {
		...camera,
		orbitYawDeg: nextYaw,
		orbitPitchDeg: nextPitch,
		preset: 'iso'
	};
}

export function pan3DCameraBy(
	camera: Document3DCameraState,
	deltaX: number,
	deltaY: number
): Document3DCameraState {
	return {
		...camera,
		panX: clamp(camera.panX + (Number.isFinite(deltaX) ? deltaX : 0), -4000, 4000),
		panY: clamp(camera.panY + (Number.isFinite(deltaY) ? deltaY : 0), -4000, 4000)
	};
}

export function zoom3DCameraBy(
	camera: Document3DCameraState,
	deltaScale: number
): Document3DCameraState {
	const factor = 1 + (Number.isFinite(deltaScale) ? deltaScale : 0);
	const target = camera.zoom * Math.max(0.1, factor);
	return {
		...camera,
		zoom: clamp(target, 0.2, 6)
	};
}

export function focus3DCameraAt(
	camera: Document3DCameraState,
	point: PointN,
	displayW: number,
	displayH: number
): Document3DCameraState {
	const safeW = displayW > 0 ? displayW : 1200;
	const safeH = displayH > 0 ? displayH : 800;
	const px = (0.5 - Math.max(0, Math.min(1, point.x))) * safeW;
	const py = (0.5 - Math.max(0, Math.min(1, point.y))) * safeH;
	return {
		...camera,
		panX: px,
		panY: py
	};
}

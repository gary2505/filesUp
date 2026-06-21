import { colorDistance, hexToRgb } from './drawing-model';
import type { ItemBounds } from './drawing-selection';

export interface SmartFillCandidate {
	id: string;
	color: string;
	bounds: ItemBounds;
}

export interface SmartFillRequest {
	hitItemId: string;
	hitColor: string;
	tolerance: number;
	strength: number;
	feather: number;
	preserveEdges: boolean;
	allowDiagonalNeighbors: boolean;
	candidates: SmartFillCandidate[];
}

export interface SmartFillBackend {
	preview(req: SmartFillRequest): string[];
}

function clamp01(v: number): number {
	return Math.max(0, Math.min(1, v));
}

function expanded(bounds: ItemBounds, amount: number): ItemBounds {
	return {
		minX: bounds.minX - amount,
		minY: bounds.minY - amount,
		maxX: bounds.maxX + amount,
		maxY: bounds.maxY + amount
	};
}

function overlaps(a: ItemBounds, b: ItemBounds): boolean {
	return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

function centerDistance(a: ItemBounds, b: ItemBounds): number {
	const ax = (a.minX + a.maxX) * 0.5;
	const ay = (a.minY + a.maxY) * 0.5;
	const bx = (b.minX + b.maxX) * 0.5;
	const by = (b.minY + b.maxY) * 0.5;
	return Math.hypot(ax - bx, ay - by);
}

class LocalSmartFillBackend implements SmartFillBackend {
	preview(req: SmartFillRequest): string[] {
		const hit = req.candidates.find((c) => c.id === req.hitItemId);
		if (!hit) return [];

		const strength = clamp01(req.strength);
		const feather = clamp01(req.feather);
		const effectiveTolerance = Math.max(4, req.tolerance + Math.round(strength * 48));
		const searchBounds = expanded(hit.bounds, 0.004 + feather * 0.06);
		const hitRgb = hexToRgb(req.hitColor);
		const colorScale = Math.max(1, effectiveTolerance * (req.preserveEdges ? 1.15 : 1.35));

		type Scored = { id: string; score: number };
		const scored: Scored[] = [];

		for (const c of req.candidates) {
			const dist = colorDistance(hitRgb, hexToRgb(c.color));
			const colorScore = clamp01(1 - dist / colorScale);
			if (c.id !== hit.id && colorScore <= 0) continue;

			const overlapScore = overlaps(searchBounds, c.bounds) ? 1 : 0;
			const proximityScore = clamp01(1 - centerDistance(hit.bounds, c.bounds) / (0.15 + feather * 0.25));
			const spatialScore = Math.max(overlapScore, proximityScore);
			const combined = (colorScore * 0.78) + (spatialScore * 0.22 * (0.5 + strength * 0.5));

			if (c.id === hit.id || combined >= 0.46) {
				if (!req.allowDiagonalNeighbors && c.id !== hit.id) {
					const axisLinked =
						(c.bounds.minX <= searchBounds.maxX && c.bounds.maxX >= searchBounds.minX) ||
						(c.bounds.minY <= searchBounds.maxY && c.bounds.maxY >= searchBounds.minY);
					if (!axisLinked) continue;
				}
				scored.push({ id: c.id, score: combined });
			}
		}

		scored.sort((a, b) => b.score - a.score);
		return scored.map((s) => s.id);
	}
}

export const LOCAL_SMART_FILL_BACKEND: SmartFillBackend = new LocalSmartFillBackend();

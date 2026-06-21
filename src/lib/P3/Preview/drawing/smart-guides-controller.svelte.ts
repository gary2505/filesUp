import { solveSmartGuides, type SmartGuideBounds, type SmartGuideLine } from './smart-guides-math';

export interface SmartGuidesApplyResult {
	dx: number;
	dy: number;
	guides: SmartGuideLine[];
}

const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

export class SmartGuidesController {
	enabled = $state(true);
	snapEnabled = $state(true);
	tolerancePx = $state(6);
	activeGuides = $state<SmartGuideLine[]>([]);
	previewPx = $state(20);

	clear(): void {
		this.activeGuides = [];
	}

	setEnabled(next: boolean): void {
		this.enabled = !!next;
		if (!this.enabled) this.clear();
	}

	setSnapEnabled(next: boolean): void {
		this.snapEnabled = !!next;
	}

	setTolerancePx(next: number): void {
		const rounded = Math.round(Number.isFinite(next) ? next : 6);
		this.tolerancePx = Math.max(0, Math.min(99, rounded));
	}

	apply(active: SmartGuideBounds, targets: SmartGuideBounds[], imageNatW: number, imageNatH: number): SmartGuidesApplyResult {
		if (targets.length === 0 || imageNatW <= 0 || imageNatH <= 0) {
			this.clear();
			return { dx: 0, dy: 0, guides: [] };
		}
		if (!this.enabled && !this.snapEnabled) {
			this.clear();
			return { dx: 0, dy: 0, guides: [] };
		}

		const previewToleranceX = clamp(Math.max(this.previewPx, this.tolerancePx) / imageNatW, 0, 0.1);
		const previewToleranceY = clamp(Math.max(this.previewPx, this.tolerancePx) / imageNatH, 0, 0.1);
		const snapToleranceX = clamp(this.tolerancePx / imageNatW, 0, 0.1);
		const snapToleranceY = clamp(this.tolerancePx / imageNatH, 0, 0.1);
		const solved = solveSmartGuides({ active, targets, toleranceX: previewToleranceX, toleranceY: previewToleranceY });
		this.activeGuides = this.enabled ? solved.guides : [];

		if (!this.snapEnabled) return { dx: 0, dy: 0, guides: this.activeGuides };
		const dx = Math.abs(solved.deltaX) <= snapToleranceX ? solved.deltaX : 0;
		const dy = Math.abs(solved.deltaY) <= snapToleranceY ? solved.deltaY : 0;
		return { dx, dy, guides: this.activeGuides };
	}
}

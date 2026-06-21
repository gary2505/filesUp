import type { DrawingControllerDocumentSnapshot } from './document-serialize';

function snapshotSignature(snapshot: DrawingControllerDocumentSnapshot | null | undefined): string {
	return JSON.stringify(snapshot ?? null);
}

export function isDrawingSnapshotEqual(
	a: DrawingControllerDocumentSnapshot | null | undefined,
	b: DrawingControllerDocumentSnapshot | null | undefined
): boolean {
	return snapshotSignature(a) === snapshotSignature(b);
}

export function hasUnsavedDrawingProjectChanges(
	current: DrawingControllerDocumentSnapshot | null | undefined,
	saved: DrawingControllerDocumentSnapshot | null | undefined
): boolean {
	if (!current || !saved) return false;
	return !isDrawingSnapshotEqual(current, saved);
}

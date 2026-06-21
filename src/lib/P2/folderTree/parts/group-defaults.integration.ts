import type {
	Classified,
	GroupKey,
	IconSize,
	SortDir,
	SortKey,
	ViewMode
} from '$lib/shared/core-types';
import { GROUP_DEFAULTS } from '$lib/features/panels/group-defaults';

export type Setters = {
	setView: (m: ViewMode) => void;
	setIconSize?: (s: IconSize) => void;
	setSort: (k: SortKey, d: SortDir) => void;
	setGroupBy?: (g: GroupKey) => void;
};

export interface ApplyOptions {
	force?: boolean;
	userInteracted?: boolean;
}

export function applyGroupDefaultsForMeta(
	meta: Classified,
	setters: Setters,
	opts?: ApplyOptions
): boolean {
	const def = GROUP_DEFAULTS[meta.group];
	if (!def) return false;
	if (opts?.userInteracted && !opts?.force) return false;

	setters.setView(def.view);
	const sort = def.sort as { key: SortKey; dir: SortDir };
	setters.setSort(sort.key, sort.dir);
	if (def.iconSize && setters.setIconSize) setters.setIconSize(def.iconSize);
	if (def.group && setters.setGroupBy) setters.setGroupBy(def.group);
	return true;
}

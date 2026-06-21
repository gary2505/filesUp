<script lang="ts">
import { viewMode, iconSize } from '$lib/P2/store/view.store';
import {
buildViewClasses,
DEFAULT_DETAILS_COLUMNS,
type DetailsColumn
} from '$lib/shared/viewCss';
import type { FileEntry } from './view.fileEntry';

// Props
let {
entries = [],
detailsColumns = DEFAULT_DETAILS_COLUMNS,
toDetailsRow = (e: FileEntry) => ({
name: e.name,
type: e.ext ?? (e.kind === 'folder' ? 'Folder' : 'File'),
size: e.sizeBytes != null ? formatSize(e.sizeBytes) : '',
date: e.modifiedAt ? formatDate(e.modifiedAt) : ''
})
}: {
entries: FileEntry[];
detailsColumns: DetailsColumn[];
toDetailsRow: (e: FileEntry) => Record<string, string>;
} = $props();

// formatting helpers
function formatSize(bytes: number) {
const units = ['B', 'KB', 'MB', 'GB', 'TB'];
let v = bytes,
i = 0;
while (v >= 1024 && i < units.length - 1) {
v /= 1024;
i++;
}
return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}
function formatDate(d: Date | string) {
const dt = typeof d === 'string' ? new Date(d) : d;
return dt.toLocaleString();
}

// Derived classes from current mode+size
let cls = $derived(buildViewClasses($viewMode, $iconSize));

// Emit open event to parent
function open(entry: FileEntry) {
const ev = new CustomEvent('open', { detail: entry });
// forward to component consumer
dispatchEvent(ev);
}
</script>

<!-- GRID / LIST -->
{#if $viewMode === 'grid' || $viewMode === 'list'}
<div class={cls.container} role="list">
{#each entries as it (it.id)}
<button type="button" class={cls.item} title={it.name} onclick={() => open(it)}>
<!-- thumb / icon -->
{#if $viewMode === 'grid'}
{#if it.thumbUrl}
<img class={cls.thumb} src={it.thumbUrl} alt="" draggable="false" />
{:else}
<div class="{cls.thumb} grid place-items-center rounded-md bg-base-300/60">
<svg class="w-6 h-6 opacity-70" viewBox="0 0 24 24">
<path d="M6 2h9l5 5v15H6z" />
</svg>
</div>
{/if}
<div class={cls.label}>{it.name}</div>
{:else}
<!-- list -->
<div class={cls.row}>
<div class="shrink-0 grid place-items-center">
<svg class={cls.thumb} viewBox="0 0 24 24">
<path d="M6 2h9l5 5v15H6z" />
</svg>
</div>
<div class="min-w-0">
<div class={cls.label}>{it.name}</div>
{#if it.meta}
<div class="text-xs text-base-content/60 truncate">{it.meta}</div>
{/if}
</div>
<!-- right meta slot for parent (size/date/tags etc.) -->
<div class="justify-self-end text-sm text-base-content/70">
<!-- svelte-ignore slot_element_deprecated -->
<slot name="list-right" {it} />
</div>
</div>
{/if}
</button>
{/each}
</div>
{:else}
<!-- DETAILS -->
<div class="overflow-auto rounded-lg border border-base-300">
<div class={cls.container} role="table" aria-label="Details">
<!-- header -->
<div class="table-header-group bg-base-200/60 sticky top-0 z-10">
<div class="table-row">
{#each detailsColumns as col}
<div
class="table-cell px-3 py-2 text-xs font-semibold uppercase tracking-wide"
style={'width:' + (col.width ?? 'auto')}
class:text-right={col.align === 'right'}
class:text-center={col.align === 'center'}
>
{col.label}
</div>
{/each}
</div>
</div>

<!-- body -->
<div class="table-row-group">
{#each entries as it (it.id)}
{@const row = toDetailsRow(it)}
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
class={cls.item}
role="button"
tabindex="0"
onclick={() => open(it)}
onkeydown={(e) => e.key === 'Enter' && open(it)}
>
{#each detailsColumns as col}
<div
class="table-cell px-3 py-2"
class:text-right={col.align === 'right'}
class:text-center={col.align === 'center'}
>
{row[col.key] ?? ''}
</div>
{/each}
</div>
{/each}
</div>
</div>
</div>
{/if}
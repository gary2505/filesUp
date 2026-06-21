<!--
FILE: src/lib/db1hub/workspace/MssqlTypePicker.svelte
PURPOSE: Custom MSSQL type selector — two-tab dropdown: "Popular" and "All Types".
         Popular: user-managed list sorted by usage, with x-remove and "add new type" row.
         All Types: flat grouped list with checkboxes that toggle Popular membership.
USED BY: src/lib/db1hub/workspace/CreateTablePanel.svelte
TRIGGER: Rendered for each column row when driver === 'mssql'
FUNCTIONS: select(), togglePopular(), removeFromPopular()
CRITICAL:
  1) popularList stored in localStorage key mssql_popular_v2 (separate from usage counts)
  2) usageCounts stored in localStorage key mssql_type_usage_v1
  3) Popular sorted by usageCount desc; x button removes item from popular only
  4) All Types checkboxes: checked = in popular; row click = select type
  5) usageKey = TOKEN:size:scale — must include size so NVARCHAR(50) ≠ NVARCHAR(MAX)
-->
<script lang="ts">
  // 🔍 SEARCH: "mssql type picker" | "popular types tab" | "all types tab"
  // CRITICAL for next agent:
  // 1) popularList is user-managed (not auto-promoted); stored in localStorage mssql_popular_v2
  // 2) All Types display list is hardcoded with sized entries (NVARCHAR(50), DECIMAL(18,0) etc.)
  // 3) togglePopular(tok, sz, sc) syncs localStorage immediately
  // 4) select() increments usageCounts but does NOT auto-add to popular
  import { tick } from 'svelte';
  import { loadMssqlFavorites, saveMssqlFavorites } from '../services/mssql-favorites';
  import { db1hub } from '$lib/settings/registry';

  interface TypeEntry {
    sqlToken: string;
    size: string;
    scale: string;
  }

  interface Props {
    triggerId?: string;
    value: string;
    size: string;
    scale: string;
    onSelect: (entry: TypeEntry) => void;
    disabled?: boolean;
  }

  let { triggerId = undefined, value, size, scale, onSelect, disabled = false }: Props = $props();

  // 🔍 SEARCH: "popular list load/save" — mssql-favorites service; seed from JSON if empty
  function savePopular(list: TypeEntry[]) {
    saveMssqlFavorites(list.map(e => ({
      id: e.sqlToken.toLowerCase(),
      kind: (e.size === '' && e.scale === '') ? 'simple' : 'parametric',
      ...(e.size !== '' || e.scale !== '' ? { params: {
        ...(e.size !== '' ? { length: e.size.toUpperCase() === 'MAX' ? 'MAX' as const : Number(e.size) } : {}),
        ...(e.scale !== '' ? { scale: Number(e.scale) } : {})
      } } : {})
    })));
  }
  function saveCounts(c: Record<string, number>) {
    void db1hub.saveSettings({ mssqlTypeUsage: c });
  }

  let popularList  = $state<TypeEntry[]>([]);
  let usageCounts  = $state<Record<string, number>>({});

  // 🔍 SEARCH: "mssql type picker async hydrate" — load persisted data from mssql-favorites service
  void (async () => {
    try {
      const favs = await loadMssqlFavorites();
      popularList = favs.map(f => ({
        sqlToken: f.id.toUpperCase(),
        size: f.params?.length !== undefined ? String(f.params.length)
            : f.params?.precision !== undefined ? String(f.params.precision) : '',
        scale: f.params?.scale !== undefined ? String(f.params.scale) : ''
      }));
      const file = await db1hub.loadSettings();
      const savedCounts = (file.mssqlTypeUsage as Record<string, number>) ?? {};
      if (Object.keys(savedCounts).length > 0) usageCounts = savedCounts;
    } catch { /* keep defaults */ }
  })();

  function entryKey(tok: string, sz: string, sc: string) { return `${tok}:${sz}:${sc}`; }

  // 🔍 SEARCH: "popular sorted by usage" — sort descending by usageCount
  let sortedPopular = $derived(
    [...popularList].sort((a, b) =>
      (usageCounts[entryKey(b.sqlToken, b.size, b.scale)] ?? 0) -
      (usageCounts[entryKey(a.sqlToken, a.size, a.scale)] ?? 0)
    )
  );

  function isInPopular(tok: string, sz: string, sc: string): boolean {
    return popularList.some(e => e.sqlToken === tok && e.size === sz && e.scale === sc);
  }

  // 🔍 SEARCH: "toggle popular" — checkbox in All Types; adds or removes from popularList
  function togglePopular(tok: string, sz: string, sc: string) {
    let updated: TypeEntry[];
    if (isInPopular(tok, sz, sc)) {
      updated = popularList.filter(e => !(e.sqlToken === tok && e.size === sz && e.scale === sc));
    } else {
      updated = [...popularList, { sqlToken: tok, size: sz, scale: sc }];
    }
    popularList = updated;
    savePopular(updated);
  }

  // 🔍 SEARCH: "remove from popular" — x button in Popular tab
  function removeFromPopular(e: MouseEvent, tok: string, sz: string, sc: string) {
    e.stopPropagation();
    const updated = popularList.filter(p => !(p.sqlToken === tok && p.size === sz && p.scale === sc));
    popularList = updated;
    savePopular(updated);
  }

  // 🔍 SEARCH: "type select handler" — increments usage count, emits onSelect
  // CRITICAL for next agent: normalize 'max'/'Max' → 'MAX'; do NOT auto-add to popular here
  function select(tok: string, sz: string, sc: string) {
    const normSz = sz.trim().toUpperCase() === 'MAX' ? 'MAX' : sz.trim();
    const normSc = sc.trim();
    const key = entryKey(tok, normSz, normSc);
    const updated = { ...usageCounts, [key]: (usageCounts[key] ?? 0) + 1 };
    usageCounts = updated;
    saveCounts(updated);
    onSelect({ sqlToken: tok, size: normSz, scale: normSc });
    open = false;
  }

  function labelFor(tok: string, sz: string, sc: string): string {
    const t = tok.toLowerCase();
    if (!sz) return t;
    if (sc) return `${t}(${sz},${sc})`;
    return `${t}(${sz})`;
  }
  function isCurrent(tok: string, sz: string, sc: string): boolean {
    return tok === value && sz === size && sc === scale;
  }

  // 🔍 SEARCH: "closed picker selection" | "popular arrow cycle" - trigger-only key navigation when the dropdown is closed
  // CRITICAL for next agent:
  // 1) Closed-state letter keys prefer Popular items, then fall back to All Types if no popular match exists.
  // 2) Closed-state ArrowUp/ArrowDown cycle only through sortedPopular; they do not open the dropdown.
  // 3) Do-not-break rule: closed-state key navigation only runs when the trigger button itself has focus.
  function selectEntry(entry: TypeEntry): void {
    select(entry.sqlToken, entry.size, entry.scale);
  }

  function findPopularMatchByLetter(letter: string): TypeEntry | null {
    for (const entry of sortedPopular) {
      if (labelFor(entry.sqlToken, entry.size, entry.scale).startsWith(letter)) return entry;
    }
    return null;
  }

  function findAllTypesMatchByLetter(letter: string): TypeEntry | null {
    for (const entry of ALL_TYPES) {
      if (entry.label.startsWith(letter)) {
        return { sqlToken: entry.sqlToken, size: entry.size, scale: entry.scale };
      }
    }
    return null;
  }

  function moveClosedSelection(step: 1 | -1): boolean {
    if (sortedPopular.length === 0) return false;
    const currentIndex = sortedPopular.findIndex((entry) => isCurrent(entry.sqlToken, entry.size, entry.scale));
    const nextIndex = currentIndex >= 0
      ? (currentIndex + step + sortedPopular.length) % sortedPopular.length
      : (step > 0 ? 0 : sortedPopular.length - 1);
    selectEntry(sortedPopular[nextIndex]);
    return true;
  }

  function handleClosedTriggerKeydown(e: KeyboardEvent) {
    if (open || document.activeElement !== triggerEl) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const moved = moveClosedSelection(e.key === 'ArrowDown' ? 1 : -1);
      if (!moved) return;
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    if (e.key.length !== 1 || !/[a-z0-9]/i.test(e.key)) return;
    const letter = e.key.toLowerCase();
    const match = findPopularMatchByLetter(letter) ?? findAllTypesMatchByLetter(letter);
    if (!match) return;
    e.preventDefault();
    e.stopPropagation();
    selectEntry(match);
  }

  // 🔍 SEARCH: "all types display list" — hardcoded expanded list with sized entries for All Types tab
  // CRITICAL for next agent: entries with same sqlToken but different sizes are intentional
  //   (NVARCHAR(50) and NVARCHAR(MAX) are separate checkable items)
  const ALL_TYPES: { groupLabel: string; sqlToken: string; size: string; scale: string; label: string; description?: string }[] = [
    // Integer
    { groupLabel: 'Integer',        sqlToken: 'INT',             size: '',    scale: '', label: 'int',              description: '4-byte. IDENTITY.' },
    { groupLabel: 'Integer',        sqlToken: 'BIGINT',          size: '',    scale: '', label: 'bigint',           description: '8-byte. IDENTITY.' },
    { groupLabel: 'Integer',        sqlToken: 'SMALLINT',        size: '',    scale: '', label: 'smallint',         description: '2-byte.' },
    { groupLabel: 'Integer',        sqlToken: 'TINYINT',         size: '',    scale: '', label: 'tinyint',          description: '1-byte (0–255).' },
    { groupLabel: 'Integer',        sqlToken: 'BIT',             size: '',    scale: '', label: 'bit',              description: 'Boolean 0/1.' },
    // Decimal / Float
    { groupLabel: 'Decimal / Float', sqlToken: 'DECIMAL',        size: '18',  scale: '0', label: 'decimal(18,0)',  description: 'Exact fixed-point.' },
    { groupLabel: 'Decimal / Float', sqlToken: 'NUMERIC',        size: '18',  scale: '0', label: 'numeric(18,0)',  description: 'Alias for DECIMAL.' },
    { groupLabel: 'Decimal / Float', sqlToken: 'FLOAT',          size: '',    scale: '', label: 'float',           description: 'IEEE 754.' },
    { groupLabel: 'Decimal / Float', sqlToken: 'REAL',           size: '',    scale: '', label: 'real',            description: '4-byte float.' },
    { groupLabel: 'Decimal / Float', sqlToken: 'MONEY',          size: '',    scale: '', label: 'money',           description: 'Currency.' },
    // Text (Unicode)
    { groupLabel: 'Text (Unicode)',  sqlToken: 'NVARCHAR',       size: '50',  scale: '', label: 'nvarchar(50)',    description: 'Variable Unicode.' },
    { groupLabel: 'Text (Unicode)',  sqlToken: 'NVARCHAR',       size: 'MAX', scale: '', label: 'nvarchar(MAX)',   description: 'Large Unicode text.' },
    { groupLabel: 'Text (Unicode)',  sqlToken: 'NCHAR',          size: '10',  scale: '', label: 'nchar(10)',       description: 'Fixed Unicode.' },
    { groupLabel: 'Text (Unicode)',  sqlToken: 'NTEXT',          size: '',    scale: '', label: 'ntext',           description: 'Deprecated — use NVARCHAR(MAX).' },
    // Text (ANSI)
    { groupLabel: 'Text (ANSI)',     sqlToken: 'VARCHAR',        size: '50',  scale: '', label: 'varchar(50)',     description: 'Variable ANSI.' },
    { groupLabel: 'Text (ANSI)',     sqlToken: 'VARCHAR',        size: 'MAX', scale: '', label: 'varchar(MAX)',    description: 'Large ANSI text.' },
    { groupLabel: 'Text (ANSI)',     sqlToken: 'CHAR',           size: '10',  scale: '', label: 'char(10)',        description: 'Fixed ANSI.' },
    // Date / Time
    { groupLabel: 'Date / Time',     sqlToken: 'DATETIME2',      size: '7',   scale: '', label: 'datetime2(7)',   description: 'High-precision date+time.' },
    { groupLabel: 'Date / Time',     sqlToken: 'DATE',           size: '',    scale: '', label: 'date',            description: 'Date only.' },
    { groupLabel: 'Date / Time',     sqlToken: 'TIME',           size: '7',   scale: '', label: 'time(7)',         description: 'Time only.' },
    { groupLabel: 'Date / Time',     sqlToken: 'DATETIME',       size: '',    scale: '', label: 'datetime',        description: 'Legacy. Use DATETIME2.' },
    { groupLabel: 'Date / Time',     sqlToken: 'DATETIMEOFFSET', size: '7',   scale: '', label: 'datetimeoffset(7)', description: 'Timezone-aware.' },
    // Other
    { groupLabel: 'Other',           sqlToken: 'UNIQUEIDENTIFIER', size: '', scale: '', label: 'uniqueidentifier', description: 'GUID.' },
    { groupLabel: 'Other',           sqlToken: 'VARBINARY',      size: '50',  scale: '', label: 'varbinary(50)',  description: 'Variable binary.' },
    { groupLabel: 'Other',           sqlToken: 'VARBINARY',      size: 'MAX', scale: '', label: 'varbinary(MAX)', description: 'Large binary.' },
    { groupLabel: 'Other',           sqlToken: 'XML',            size: '',    scale: '', label: 'xml',             description: 'XML data.' },
    { groupLabel: 'Other',           sqlToken: 'VECTOR',         size: '3',   scale: '', label: 'vector(3)',       description: 'Vector (SQL Server 2025+).' },
  ];

  // Group ALL_TYPES preserving order
  const ALL_TYPES_GROUPED: { groupLabel: string; items: typeof ALL_TYPES }[] = [];
  for (const t of ALL_TYPES) {
    let grp = ALL_TYPES_GROUPED.find(g => g.groupLabel === t.groupLabel);
    if (!grp) { grp = { groupLabel: t.groupLabel, items: [] }; ALL_TYPES_GROUPED.push(grp); }
    grp.items.push(t);
  }

  // UI state
  let open = $state(false);
  let tab = $state<'popular' | 'all'>('popular');
  let triggerEl: HTMLButtonElement | undefined = $state();
  let dropdownEl: HTMLDivElement | undefined = $state();
  // 🔍 SEARCH: "type picker open focus" | "picker active element guard"
  // CRITICAL for next agent:
  // 1) While the dropdown is open, letter-jump must still work even if focus is on the trigger, panel, or a checkbox row.
  // 2) Focus the dropdown container after open so keyboard events stay inside this picker.
  // 3) Never hijack typing outside this picker; global key handling must ignore outside focus/targets.
  function nodeIsInsidePicker(node: Node | null): boolean {
    return !!node && (!!triggerEl?.contains(node) || !!dropdownEl?.contains(node));
  }

  // 🔍 SEARCH: "type picker letter nav" | "focus matching type option"
  // CRITICAL for next agent:
  // 1) Single-letter keys should move focus to the first visible type row whose label starts with that letter.
  // 2) If Popular has no match, fall back to All Types so keys like "i" still land on "int".
  // 3) Focus the row itself (not the checkbox) and scroll it into view so keyboard users see the active item.
  async function focusTypeOptionByLetter(letter: string): Promise<boolean> {
    const findMatch = (): HTMLElement | null => {
      const options = dropdownEl?.querySelectorAll<HTMLElement>('[data-type-option="1"]') ?? [];
      for (const option of options) {
        const label = option.dataset.typeLabel?.trim().toLowerCase() ?? '';
        if (label.startsWith(letter)) return option;
      }
      return null;
    };


    let match = findMatch();
    if (!match && tab === 'popular') {
      tab = 'all';
      await tick();
      match = findMatch();
    }
    if (!match) {
      return false;
    }
    match.focus();
    match.scrollIntoView({ block: 'nearest' });
    return true;
  }

  function handlePickerKeydown(e: KeyboardEvent) {
    if (!open) {
      handleClosedTriggerKeydown(e);
      return;
    }
    // 🔍 SEARCH: "ESC close picker"
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); open = false; triggerEl?.focus(); return; }
    // 🔍 SEARCH: "picker arrow nav" — ArrowUp/Down moves focus through visible [data-type-option] rows
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      const opts = Array.from(dropdownEl?.querySelectorAll<HTMLElement>('[data-type-option="1"]') ?? []);
      if (!opts.length) return;
      const idx = opts.indexOf(document.activeElement as HTMLElement);
      const next = e.key === 'ArrowDown'
        ? (idx < 0 ? 0 : Math.min(idx + 1, opts.length - 1))
        : (idx <= 0 ? 0 : idx - 1);
      opts[next].focus(); opts[next].scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length !== 1 || !/[a-z0-9]/i.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    void focusTypeOptionByLetter(e.key.toLowerCase());
  }

  $effect(() => {
    if (!open) return;
    void tick().then(() => {
      dropdownEl?.focus();
    });
  });

  $effect(() => {
    if (!open) return;
    function onWindowKeydown(e: KeyboardEvent) {
      const targetNode = e.target instanceof Node ? e.target : null;
      const activeNode = document.activeElement instanceof Node ? document.activeElement : null;
      if (!nodeIsInsidePicker(targetNode) && !nodeIsInsidePicker(activeNode)) {
        return;
      }
      handlePickerKeydown(e);
    }
    window.addEventListener('keydown', onWindowKeydown, true);
    return () => window.removeEventListener('keydown', onWindowKeydown, true);
  });

  // 🔍 SEARCH: "dropdown close outside" — mousedown on document closes if outside trigger+panel
  $effect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (!triggerEl?.contains(e.target as Node) && !dropdownEl?.contains(e.target as Node))
        open = false;
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  });
</script>

<!-- 🔍 SEARCH: "mssql picker trigger" -->
<div class="relative inline-block w-full">
  <button
    bind:this={triggerEl}
    id={triggerId}
    type="button"
    class="select select-xs select-ghost font-mono w-full text-left flex items-center justify-between {disabled ? 'opacity-50 cursor-not-allowed' : ''}"
    onclick={() => {
      if (disabled) return;
      open = !open;
      if (open) tab = 'popular';
    }}
    onkeydown={handlePickerKeydown}
    aria-haspopup="listbox"
    aria-expanded={open}
    {disabled}
  >
    <span class="truncate">{labelFor(value, size, scale)}</span>
  </button>

  {#if open}
    <div
      bind:this={dropdownEl}
      class="absolute left-0 top-full z-50 mt-0.5 bg-base-100 border border-base-300 rounded shadow-lg flex flex-col"
      style="min-width: 15rem; width: max-content;"
      role="listbox"
      tabindex="-1"
      onkeydown={handlePickerKeydown}
    >
      <!-- Tabs -->
      <div class="flex border-b border-base-300 shrink-0">
        <button type="button"
          class="flex-1 text-xs py-1 font-medium transition-colors {tab === 'popular' ? 'border-b-2 border-primary text-primary' : 'opacity-50 hover:opacity-80'}"
          onclick={() => (tab = 'popular')}>Popular</button>
        <button type="button"
          class="flex-1 text-xs py-1 font-medium transition-colors {tab === 'all' ? 'border-b-2 border-primary text-primary' : 'opacity-50 hover:opacity-80'}"
          onclick={() => (tab = 'all')}>All Types</button>
      </div>

      <div class="overflow-y-auto" style="max-height: 18rem;">

        {#if tab === 'popular'}
          <!-- 🔍 SEARCH: "popular tab rows" — sorted by usage; hover shows x remove button -->
          {#each sortedPopular as entry (entryKey(entry.sqlToken, entry.size, entry.scale))}
            {@const cur = isCurrent(entry.sqlToken, entry.size, entry.scale)}
            <div
              class="group flex items-center px-2 py-0.5 text-xs font-mono cursor-pointer hover:bg-primary/10 {cur ? 'bg-primary/20 font-semibold' : ''}"
              role="option"
              aria-selected={cur}
              data-type-option="1"
              data-type-label={labelFor(entry.sqlToken, entry.size, entry.scale)}
              onclick={() => select(entry.sqlToken, entry.size, entry.scale)}
              onkeydown={(e) => e.key === 'Enter' && select(entry.sqlToken, entry.size, entry.scale)}
              tabindex="0"
            >
              <span class="flex-1 truncate">{labelFor(entry.sqlToken, entry.size, entry.scale)}</span>
              <!-- x remove button — visible only on hover -->
              <button
                type="button"
                class="ml-2 opacity-0 group-hover:opacity-60 hover:!opacity-100 text-error leading-none px-0.5 shrink-0"
                onclick={(e) => removeFromPopular(e, entry.sqlToken, entry.size, entry.scale)}
                title="Remove from Popular"
                aria-label="Remove {labelFor(entry.sqlToken, entry.size, entry.scale)} from popular"
              >✕</button>
            </div>
          {/each}

          <!-- Add new type row -->
          <div
            class="flex items-center gap-1 px-2 py-1 text-xs opacity-50 hover:opacity-100 cursor-pointer hover:bg-base-200 border-t border-base-300 mt-0.5"
            role="button"
            tabindex="0"
            onclick={() => (tab = 'all')}
            onkeydown={(e) => e.key === 'Enter' && (tab = 'all')}
          >
            <span class="text-primary font-bold leading-none">+</span>
            <span>add new type</span>
          </div>

        {:else}
          <!-- 🔍 SEARCH: "all types tab grouped" — checkboxes toggle popular; row click selects -->
          <!-- CRITICAL for next agent: checkbox click must stopPropagation to prevent row select -->
          {#each ALL_TYPES_GROUPED as grp}
            <div class="px-2 pt-2 pb-0.5 text-xs opacity-40 font-semibold uppercase tracking-wide select-none">{grp.groupLabel}</div>
            {#each grp.items as t}
              {@const inPop = isInPopular(t.sqlToken, t.size, t.scale)}
              {@const cur = isCurrent(t.sqlToken, t.size, t.scale)}
              <div
                class="flex items-center gap-1.5 px-2 py-0.5 text-xs font-mono cursor-pointer hover:bg-primary/10 {cur ? 'bg-primary/20' : ''}"
                role="option"
                aria-selected={cur}
                data-type-option="1"
                data-type-label={t.label}
                onclick={() => select(t.sqlToken, t.size, t.scale)}
                onkeydown={(e) => e.key === 'Enter' && select(t.sqlToken, t.size, t.scale)}
                tabindex="0"
                title={t.description}
              >
                <!-- checkbox toggles popular membership without selecting the type -->
                <input
                  type="checkbox"
                  class="checkbox checkbox-xs shrink-0"
                  checked={inPop}
                  onclick={(e) => { e.stopPropagation(); togglePopular(t.sqlToken, t.size, t.scale); }}
                  aria-label="Add {t.label} to popular"
                />
                <span class="flex-1">{t.label}</span>
              </div>
            {/each}
          {/each}
        {/if}

      </div>
    </div>
  {/if}
</div>


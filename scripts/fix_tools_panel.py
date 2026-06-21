import re

f = r'V:/filesUp/src/lib/features/pdf-js-v2/components/pdf-v2-tools-panel.svelte'
content = open(f, encoding='utf-8').read()

lines = content.split('\n')
print(f'Total lines: {len(lines)}')

# Fix corrupted grip title
content = re.sub(
    r'title="Drag to move[^"]*"',
    'title="Drag to move \u00b7 Double-click to toggle horizontal/vertical"',
    content
)

# Fix corrupted grip icon
grip_icon = '\u283f'
content = re.sub(
    r'(<span class="text-xs opacity-50 hover:opacity-100 leading-none pointer-events-none">)[^<]*(</span>)',
    lambda m: m.group(1) + grip_icon + m.group(2),
    content
)

# Line-based replacement of 3-button block with single toggle
lines = content.split('\n')
start_idx = None
end_idx = None
for i, l in enumerate(lines):
    if 'separate undo redo favorite grid' in l and start_idx is None:
        start_idx = i
        print(f'Found start at line {i+1}: {l!r}')

if start_idx is not None:
    # Find end: 3rd </button> closing after start
    count = 0
    for i in range(start_idx, len(lines)):
        stripped = lines[i].strip()
        if stripped == '</button>':
            count += 1
            if count == 3:
                end_idx = i
                print(f'Found end at line {i+1}: {lines[i]!r}')
                break

if start_idx is not None and end_idx is not None:
    new_block = (
        '\t\t\t<!-- \U0001f50d SEARCH: "pdf history undo redo toggle" | "single undo redo icon" -->\n'
        '\t\t\t<!-- \U0001f550 CHANGED: 2026-06-11 \u2014 single toggle undo/redo; lighter ghost via DaisyUI -->\n'
        '\t\t\t<button\n'
        '\t\t\t\tclass="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0 opacity-50 hover:opacity-80 disabled:opacity-20 flex items-center justify-center"\n'
        "\t\t\t\tonclick={runUndoRedo}\n"
        "\t\t\t\tdisabled={!canUndoRedo()}\n"
        "\t\t\t\ttitle={historyAction() === 'undo' ? 'Undo (Ctrl+Z)' : 'Redo (Ctrl+Y)'}\n"
        "\t\t\t\taria-label={historyAction() === 'undo' ? 'Undo' : 'Redo'}\n"
        '\t\t\t>\n'
        "\t\t\t\t{#if historyAction() === 'undo'}\n"
        '\t\t\t\t\t<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">\n'
        '\t\t\t\t\t\t<path d="M9 14l-4-4 4-4"/><path d="M5 10h8a6 6 0 1 1 0 12h-1"/>\n'
        '\t\t\t\t\t</svg>\n'
        '\t\t\t\t{:else}\n'
        '\t\t\t\t\t<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">\n'
        '\t\t\t\t\t\t<path d="M15 14l4-4-4-4"/><path d="M19 10h-8a6 6 0 1 0 0 12h1"/>\n'
        '\t\t\t\t\t</svg>\n'
        '\t\t\t\t{/if}\n'
        '\t\t\t</button>'
    )
    new_lines = new_block.split('\n')
    lines[start_idx:end_idx+1] = new_lines
    content = '\n'.join(lines)
    print(f'Replaced {end_idx - start_idx + 1} lines with {len(new_lines)} lines')
else:
    print(f'ERROR: start_idx={start_idx}, end_idx={end_idx}')

open(f, 'w', encoding='utf-8', newline='').write(content)
print('Written OK')

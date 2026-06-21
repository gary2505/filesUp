# Z-Index Rules Summary

**Rule:** All z-indexes **< 100**. Organized by functional layer with reserved gaps.

---

## Z-Index Allocation Table

| Layer | Range | Components | Rule | Status |
|-------|-------|-----------|------|--------|
| **Base** | 0–1 | App root, main panels (P0–P4), scroll containers | Default stacking. Never override. | ✅ |
| **Content** | 10–24 | File/folder rows, cells, thumbnails, inline edits, sticky headers | Above base, below nav. Row height ~50px. | ✅ |
| **Panel Nav** | 30–44 | TopNavBar (31), FilesNavBar (32), Bookmarks (33), TabLayout, SessionManager (42), StatusBar (42–43) | Always above content. Fixed at top/bottom. | ✅ |
| **Dropdowns** | 50–59 | View control, sort/group, select-all dropdown, settings, menus | Triggered by navbar. Context-specific menus. | ✅ |
| **Previews** | 60–69 | HoverPreview (62), CompareButton dropdown (63), file preview overlay, soft backdrops (67) | Floating above dropdowns. Non-blocking. | ✅ |
| **Modal Backdrops** | 70–74 | PropertiesDialog backdrop (72) | Dims underlying UI. Blocks interaction. | ✅ |
| **Modal Dialogs** | 75–84 | PropertiesDialog (80), ContextMenu (79), RenameError/Conflict (78/82), Paste/Copy dialogs (83–84) | Draggable windows. Above all content/nav. | ✅ |
| **Toasts/Snackbars** | 90–93 | OpsToasts (91), PasteSnackbar (91), Toaster (91), DeleteSnackbar (91), ErrorModal (92), Theme/Language popups (93) | Topmost UI. Always visible. Non-dismissible. | ✅ |
| **Reserved** | 94–99 | Future: connection lost, read-only mode, critical alerts | Room for 6 new critical components. | — |

---

## Key Rules

### 1. **Never exceed 100**
- All values < 101 (project-wide limit)
- Prevents unintended layering conflicts

### 2. **Respect layer boundaries**
- Don't jump ranges (e.g., dropdown at 80 = error)
- Obey: Base < Content < Nav < Dropdowns < Previews < Modals < Toasts

### 3. **Use gaps for growth**
- Each range has 5–10 value slots for future additions
- Adding component? Check your range's available slots first
- Avoid renumbering established components

### 4. **Fixed vs. Absolute positioning**
- `position: fixed` = use ranges 30–99 (global stacking)
- `position: absolute` = use ranges 1–24 (local stacking context)

### 5. **Within a range, order by importance**
- Lower values = further back
- Example in modals (75–84):
  - 78–79: Error/Rename dialogs (common)
  - 80: PropertiesDialog (important)
  - 83–84: Paste/Copy dialogs (less critical)

### 6. **Backdrops are 2 levels below dialog**
- Backdrop: z = N
- Dialog: z = N + 8 (e.g., backdrop 72 → dialog 80)
- Ensures dialog sits on top of its own backdrop

### 7. **Stacking Context Traps (Critical)**
- **Problem:** Parent with `overflow: hidden` clips `position: fixed` children, trapping them in local stacking context — even `z-[9999]` won't escape
- **Cause:** Container properties that create new stacking contexts: `overflow: hidden`, `transform`, `filter`, `will-change`
- **Solution:** 
  - Use `overflow: visible` on parent container
  - Alternatively: `overflow-x: hidden` + `overflow-y: visible` (when horizontal clipping needed)
  - Give parent explicit `z-index` (within range 30–99 for fixed children)
- **Example:** `.p23-container { overflow: visible; z-index: 55; }` — allows `position: fixed` dropdowns to escape above P3

A parent with transform, filter, or will-change traps even position: fixed children inside its local stacking context — need to find and remove that ancestor trap.
like NewViewControl popup-backdrop is position: fixed with z-index: 59 — global stacking context.
---
"Global stacking context" means position: fixed with explicit z-index stacks relative to the entire document (viewport), not trapped inside parent containers with overflow: hidden/transform/filter.

## Component Checklist

### P1 (Sidebar Folder Tree)
- [ ] RenameError/Conflict dialogs: z-78
- [ ] Properties dialog backdrop: z-72
- [ ] Properties dialog: z-80

### P2 (Main Workspace)
- [ ] ContextMenu: z-79
- [ ] RenameError/Conflict dialogs: z-82
- [ ] Properties dialog backdrop: z-72
- [ ] Properties dialog: z-80
- [ ] SameFolderCopy dialog: z-83
- [ ] PasteConflict dialog: z-84

### P3 (Preview/Duplicate)
- [ ] TableHeaders: z-22
- [ ] SelectAllControl: z-37
- [ ] NewViewControl: z-39
- [ ] CompareButton backdrop: z-67
- [ ] CompareButton dropdown: z-63
- [ ] OpsToasts: z-91
- [ ] PasteSnackbar: z-91

### P23 (Compare Actions Panel)
- [ ] Action container: z-55, position: fixed, overflow: visible (escapes P3)
- [ ] Mode dropdown: z-[59], position: fixed
- [ ] Scan dropdown: z-[59], position: fixed
- [ ] Match dropdown: z-[59], position: fixed
- [ ] Globs dropdown: z-[59], position: fixed
- [ ] View filter dropdown: z-[59], position: fixed

### Global UI
- [ ] TopNavBar: z-31
- [ ] FilesNavBar: z-32
- [ ] Bookmarks bar: z-33
- [ ] Bookmarks overflow menu: z-54
- [ ] Bookmarks context menu: z-55
- [ ] Bookmarks icon picker: z-56
- [ ] Bookmarks color picker: z-56
- [ ] Bookmarks group dropdown: z-57
- [ ] Bookmarks modal backdrop (Add/Edit Group): z-72
- [ ] Bookmarks modal dialog (Add/Edit Group): z-80
- [ ] SessionManager: z-42
- [ ] StatusBar: z-42
- [ ] ClipboardListSnackbar: z-43
- [ ] HoverPreview: z-62
- [ ] Toaster: z-91
- [ ] Toast center/delete: z-91
- [ ] ErrorModal: z-92
- [ ] ThemeSwitcher popup: z-93
- [ ] StatusBar language popup: z-93

---

## Testing Procedure

### Visual Stacking Test
```
1. Open properties dialog (P1/P2)
   ✓ Should appear above all panels/headers
   ✓ Backdrop should dim background
   
2. Show context menu (right-click P2)
   ✓ Should appear above properties dialog if both open
   
3. Trigger hover preview (hover file in P2)
   ✓ Should appear but below dialogs
   
4. Show toast notification
   ✓ Should appear topmost, above all other UI
```

### Command-line Verification
```bash
# Find all z-index declarations
grep -r "z-\[" src/ --include="*.svelte" --include="*.ts" | grep -oE "z-\[[0-9]+\]" | sort -u

# Count by range
grep -r "z-\[" src/ --include="*.svelte" | grep -oE "z-\[[0-9]+\]" | sed 's/z-\[//g' | sed 's/\]//g' | awk '{print int($1/10)*10"-"int($1/10)*10+9}' | sort | uniq -c
```
## How to Use Global Rules

### When Adding a New Component with Z-Index

1. **Identify layer:** What UI role? (dropdown, modal, toast, etc.)
2. **Check range:** Find corresponding range in allocation table (50–59 for dropdowns, 75–84 for modals)
3. **Pick value:** Use lowest available slot in your range that doesn't conflict
4. **Apply:** Set `z-index: value` or Tailwind `z-[value]`
5. **Verify:** Run grep below to ensure no conflicts
6. **Document:** Add checkbox entry in Component Checklist under correct panel/section

### Example: Add new dropdown in P3

```
→ Dropdown layer: 50–59
→ Check existing: CompareButton dropdown z-63 (TOO HIGH—should be z-50-59)
→ Pick z-51 (first available in range)
→ Apply: class="z-51"
→ Verify: grep -r "z-\[51\]" src/ → should only match your component
→ Document: Add to P3 checklist
```

### Verify All Z-Indexes Globally

```bash
# List all z-indexes sorted numerically
grep -r "z-\[" src/ --include="*.svelte" | grep -oE "z-\[[0-9]+\]" | sort -V | uniq

# Check for values ≥ 100 (INVALID)
grep -r "z-\[" src/ --include="*.svelte" | grep -E "z-\[[0-9]{3,}\]"  # Should return nothing

# Find conflicts (same z-index used twice)
grep -r "z-\[" src/ --include="*.svelte" | grep -oE "z-\[[0-9]+\]" | sort | uniq -d
```

---

## Troubleshooting: "Dropdown/Modal Still Appears Below Another Panel"

### Symptom
- Set `z-index: 99` but dropdown still renders **below** P3 panel
- Component uses `position: fixed` but doesn't escape parent bounds

### Debugging Steps

1. **Inspect parent containers** (Chrome DevTools):
   - Right-click dropdown → Inspect
   - Check all ancestors up to `<body>`
   - Look for `overflow: hidden`, `transform`, `filter`, `will-change`

2. **Check for stacking context creators:**
   ```bash
   # Search ancestors for problematic CSS
   grep -r "overflow:\s*hidden" src/ --include="*.svelte" | grep -i "container\|panel\|p23\|p3"
   grep -r "transform" src/ --include="*.svelte" | grep -i "container\|panel"
   ```

3. **Common culprits:**
   - `.p23-container { overflow: hidden; }` ← Traps fixed children
   - `.fileview-container { transform: translateZ(0); }` ← Creates stacking context
   - `.modal-backdrop { will-change: opacity; }` ← Traps children inside

4. **Fix:**
   - Change parent to `overflow: visible` (or `overflow-x: hidden; overflow-y: visible`)
   - Remove `transform` if not needed
   - Add explicit `z-index` to parent in Dropdowns/Previews range (50–69)
   - Example: `.p23-container { overflow: visible; z-index: 55; }`

### Test After Fix
- Open Developer Tools → Elements panel
- Check `.p23-container` style: `overflow: visible ✓` and `z-index: 55 ✓`
- Reopen app → dropdowns should now appear above P3

---

## Updates Log

| Date | Change | Impact |
|------|--------|--------|
| 2026-02-03 | Created z-index hierarchy (0-99 ranges) | Initial framework |
| 2026-02-03 | Migrated all components to ranges | All <100 compliant |
| 2026-02-03 | P1/P2/P3 alignment completed | Consistent stacking |
| 2026-02-16 | Added stacking context trap rules (Rule 7) | Prevents fixed child clipping |
| 2026-02-16 | Added P23 Actions Panel checklist | Action menu dropdowns (z-[59] fixed) |
| 2026-02-16 | Added troubleshooting guide | Debug overflow: hidden clips, transform traps |
| 2026-02-20 | Fixed bookmarks-bar z-indexes | modal-overlay 60→72, modal-box +80, dropdowns 61/62/90→54-57 |

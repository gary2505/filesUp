# FilesUP - Advanced File Manager

**Production-Ready** dual-pane file manager built with Tauri 2, Svelte 5, and DaisyUI.

Added a comprehensive header comment to the _.svelte and _.ts files that includes:
what is the file for?
Added a comprehensive header comment to the file that includes:
This is [path]+File name
Used by: [Path]/[file name] / [not used]
Purpose: Clear description of its role
Trigger: How it's activated
Event Flow: Brief overview of the interaction flow
List of functions
1 line report

## ✨ Features (Days 1-4 Complete - Oct 2025)

### 🚀 Performance

- **Smart Directory Caching** - 20-50x faster folder reopening (LRU + TTL cache)
- **Virtual Scrolling** - Smooth performance with 10,000+ files (60 FPS)
- **Real-time File Watching** - Instant UI updates on external file changes (Rust backend)

### ⚙️ Intelligent Systems

- **GPS (Global Panel States)** - Centralized state management for all 3 panels
- **Auto-Watch Manager** - Panel-aware automatic file system watching
- **Extended Settings** - Granular per-panel and global configuration

### 🎨 Modern UI

- **ConfirmDeleteModal** - WCAG-compliant delete confirmation (replaces native confirm)
- **SelectAllBar** - Floating action bar with keyboard shortcuts (Ctrl+C/X, Delete, Escape)
- **Advanced Settings Modal** - DaisyUI tabs with live controls

### 🎯 User Experience

- **Settings-Driven Design** - Power users can optimize, beginners get safe defaults
- **File Grouping** - Automatic sorting by type (Images, Videos, Documents, Code)
- **Accessibility** - Full keyboard navigation + screen reader support

---

## 📊 Project Status

- ✅ **0 TypeScript compilation errors**
- ✅ **0 Rust compilation errors**
- ✅ **0 Rust warnings**
- ✅ **Critical A11y warnings fixed**
- 📄 **~2,515 production lines delivered**

**See:** [Days 1-4 Complete Summary](README/DAYS_1-4_COMPLETE_SUMMARY.md) for full details

---

## Requirements

In order to run this boilerplate, you need to install Bun and Rust. If you are on Windows I also recommend installing MSVC before the other dependencies (make sure to check the "Desktop development with C++" workload).

Some useful links:

- https://bun.sh/docs/installation
- https://www.rust-lang.org/tools/install
- https://visualstudio.microsoft.com/vs/community/

## Setup

```
git clone https://github.com/alysonhower/tauri2-svelte5-boilerplate.git
cd tauri2-svelte5-boilerplate
bun i
```

## Useful commands

### Start dev server

```
bun run tauri dev
```

### Build executable

```
bun run tauri build
```

## Other links

### Svelte 5

https://svelte.dev/docs

### Tauri 2

https://tauri.app/start/

### DaisyUI

https://daisyui.com/docs/

Note: Boilerplate tested on Windows 11 only.

## 📁 Project Structure

### Frontend (`src/`)

```
src/
├── 📄 app.css                    # Global application styles
├── 📄 app.d.ts                   # TypeScript ambient declarations
├── 📄 app.html                   # Main HTML template
├── 📄 App.svelte                 # Root Svelte component
├── 📄 main.ts                    # Application entry point & initialization
│
├── 📁 lib/                       # Core application library
│   ├── 📄 commands.svelte.ts     # Svelte command definitions
│   ├── 📄 i18n.ts                # Internationalization setup
│   ├── 📄 index.ts               # Library exports
│   ├── 📄 settings.ts            # Application settings
│   ├── 📄 types.ts               # TypeScript type definitions
│   │
│   ├── 📁 actions/               # Svelte actions
│   │   └── 📄 tri.ts
│   │
│   ├── 📁 components/            # Reusable Svelte components
│   │   ├── 📄 *.svelte           # Various UI components
│   │   │
│   │   ├── 📁 layout/            # Layout-specific components
│   │   │   ├── 📄 ResizablePanel.svelte
│   │   │   ├── 📄 SideBar.svelte
│   │   │   ├── 📄 TabsBar.svelte
│   │   │   ├── 📄 Viewer.svelte
│   │   │   └── 📄 WindowControls.svelte
│   │   │
│   │   ├── 📁 navbars/           # Navigation bar components
│   │   │   ├── 📄 BaseNavBar.svelte
│   │   │   ├── 📄 CleanerNavBar.svelte
│   │   │   ├── 📄 CommanderNavBar.svelte
│   │   │   ├── 📄 DiffNavBar.svelte
│   │   │   ├── 📄 ExplorerNavBar.svelte
│   │   │   ├── 📄 FilesNavBar.svelte
│   │   │   ├── 📄 LoggingNavBar.svelte
│   │   │   └── 📄 ServicesNavBar.svelte
│   │   │
│   │   └── 📁 panels/            # Panel components for different views
│   │       ├── 📄 FileViewPanel.svelte
│   │       ├── 📄 FolderTreePanel.svelte
│   │       ├── 📄 MainPanels.svelte
│   │       ├── 📄 MyPCPanel.svelte
│   │       ├── 📄 PinnedFoldersPanel.svelte
│   │       ├── 📄 ServiceListPanel.svelte
│   │       ├── 📄 SideBar.svelte
│   │       └── 📄 TreeNodeView.svelte
│   │
│   ├── 📁 config/                # Configuration files
│   │   └── 📄 settings_group.json
│   │
│   ├── 📁 controllers/           # Business logic controllers
│   │   └── 📄 clipboard.ts
│   │
│   ├── 📁 keyboard/              # Keyboard navigation & shortcuts
│   │   ├── 📁 commands/          # Keyboard commands (ctrlA, shift+click range, etc.)
│   │   │   └── 📄 ctrlA.ts
│   │   ├── 📄 key-navigation-helpers.ts
│   │   ├── 📄 panels-nav-glue.ts
│   │   └── 📄 selection-helpers.ts
│   │
│   ├── 📁 layout/                # Layout components & tabs
│   │   ├── 📄 AppLayout.svelte
│   │   └── 📁 tabs/
│   │       ├── 📄 ServicesTabLayout.svelte
│   │       ├── 📄 Tab1Layout.svelte
│   │       ├── 📄 Tab2Layout.svelte
│   │       └── 📄 Tab3Layout.svelte
│   │
│   ├── 📁 languages/            # Internationalization files
│   │   ├── 📄 _meta.json         # Language metadata (RTL, flags, native names)
│   │   ├── 📄 ar.json            # Arabic
│   │   ├── 📄 en.json            # English
│   │   ├── 📄 es.json            # Spanish
│   │   ├── 📄 fr.json            # French
│   │   ├── 📄 ja.json            # Japanese
│   │   ├── 📄 ru.json            # Russian
│   │   └── 📄 zh.json            # Chinese
│   │
│   ├── 📁 platform/              # 🎯 Platform Detection (Centralized)
│   │   ├── 📄 index.ts           # Main API exports
│   │   ├── 📄 detection.ts       # Core platform detection with Tauri 2 best practices
│   │   ├── 📄 store.ts           # Reactive stores and global access functions
│   │   ├── 📄 types.ts           # Platform types & interfaces
│   │   └── 📄 features.ts        # Platform-specific capabilities
│   │
│   ├── 📁 selection/             # Selection management
│   │   └── (moved to stores/selection.store.ts)
│   │
│   ├── 📁 services/              # Service layer
│   │   └── 📄 file-ops.service.ts
│   │
│   ├── 📁 stores/                # Svelte stores (state management)
│   │   ├── 📄 activeTab.store.ts  # Active tab state
│   │   ├── 📄 panelStates.store.ts # Panel state management
│   │   ├── 📄 pinned.store.ts     # Pinned folders
│   │   ├── 📄 selection.store.ts  # Selection state
│   │   ├── 📄 sessionRestore.store.ts # Session restoration
│   │   ├── 📄 session.store.ts    # Session management
│   │   ├── 📄 settings.store.ts   # Application settings store
│   │   └── 📄 toast.store.ts      # Toast notifications
│   │
│   ├── 📁 tauri/                 # 🦀 Tauri-specific operations
│   │   ├── 📄 fs.ts              # File system operations
│   │   └── 📄 ipc.ts             # 🎯 Centralized IPC wrapper (error handling, capability gating)
│   │
│   ├── 📁 test/                  # (moved to root tests/ directory)
│   │   └── (now in tests/services/rename-folder.test.ts)
│   │
│   └── 📁 utils/                 # 🛠️ Generic utility functions
│       ├── 📄 clipboard.ts       # (moved to controllers/clipboard.ts)
│       ├── 📄 console-hook.ts    # Console debugging hooks
│       ├── 📄 events.ts          # Event handling utilities
│       ├── 📄 folderNameValidation.ts # Folder name validation
│       ├── 📄 logger-tauri.ts    # Tauri-specific logging
│       ├── 📄 logger.ts          # General logging utilities
│       ├── 📄 path-id.ts         # Path ID utilities (moved from ids/)
│       ├── 📄 paths.ts           # Path manipulation utilities
│       ├── 📄 pinnedValidation.ts # Pinned folder validation
│       ├── 📄 settings-io.ts     # Settings I/O operations (renamed from settings.ts)
│       └── 📄 toast.ts           # Toast notification utilities
│
└── 📁 routes/                    # SvelteKit routing
    ├── 📄 +layout.svelte         # Root layout
    ├── 📄 +layout.ts             # Layout configuration
    └── 📄 +page.svelte           # Main page component
```

### Tests (`tests/`)

```
tests/
└── 📁 services/                  # Service layer tests
    └── 📄 rename-folder.test.ts  # File operation tests
```

### Backend (`src-tauri/`)

```
src-tauri/
├── 📄 build.rs                   # Build script
├── 📄 Cargo.toml                 # Rust project configuration
├── 📄 Cargo.lock                 # Dependency lock file
├── 📄 tauri.conf.json           # Tauri configuration
├── 📄 .gitignore                 # Git ignore rules
│
├── 📁 capabilities/              # Tauri capabilities configuration
│   └── 📄 default.json           # Default capabilities
│
├── 📁 gen/                       # Generated files
│   └── 📁 schemas/               # JSON schemas
│
├── 📁 icons/                     # Application icons
│   ├── 📄 icon.ico               # Windows icon
│   ├── 📄 icon.icns              # macOS icon
│   ├── 📄 icon.png               # General icon
│   └── 📄 *.png                  # Various sized icons
│
├── 📁 src/                       # Rust source code
│   ├── 📄 main.rs                # Application entry point
│   ├── 📄 lib.rs                 # Library root
│   ├── 📄 commands.rs            # Tauri command definitions
│   ├── 📄 exlog.rs               # Exception logging
│   ├── 📄 fs_ops.rs              # File system operations
│   ├── 📄 fs_ops_enhanced.rs     # Enhanced file operations
│   ├── 📄 pinned.rs              # Pinned folders management
│   ├── 📄 settings.rs            # Settings management
│   │
│   └── 📁 commands/              # Command modules
│       ├── 📄 mod.rs             # Module declarations
│       ├── 📄 basic.rs           # Basic commands
│       └── 📄 fs_rename.rs       # File renaming commands
│
├── 📁 target/                    # Build artifacts (git ignored)
│   └── 📁 debug/                 # Debug build outputs
│
└── 📁 templates/                 # Platform-specific templates
    ├── 📄 pinned_windows.json    # Windows pinned folders template
    ├── 📄 pinned_macos.json      # macOS pinned folders template
    └── 📄 pinned_linux.json      # Linux pinned folders template
```

### Key Architecture Notes

#### 🎯 **Centralized Platform Detection**

- All platform detection logic consolidated in `src/lib/platform/`
- Follows Tauri 2 best practices with build-time and runtime detection
- Single source of truth for OS, architecture, and capability detection

#### 🔄 **State Management**

- Svelte stores in `src/lib/stores/` for reactive state
- Platform detection accessible via reactive stores and global functions
- Session management and restoration capabilities

#### 🦀 **Rust Backend**

- File system operations handled securely through Tauri commands
- Platform-specific templates for cross-platform compatibility
- Enhanced file operations with proper error handling

#### 🛠️ **Development Features**

- TypeScript throughout for type safety
- Internationalization support (7 languages)
- Comprehensive logging and debugging utilities
- Keyboard navigation and accessibility features
- **Windows 11 File Explorer styling** - See [`README/README_RowColor.md`](README/README_RowColor.md) for authentic color mapping

#### 📚 **Documentation**

- [`README_AI.md`](README/README_AI.md) - AI collaboration guidelines and best practices
- [`README_Dev.md`](README/README_Dev.md) - Comprehensive development guide
- [`README_RowColor.md`](README/README_RowColor.md) - Windows 11 File Explorer color scheme implementation

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

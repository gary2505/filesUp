font-family
Silent mode: Zero narration. Only reply "done".

We have Text tool where user can select from list of OS Font family, this list huge (Typically around 180–250 font families are available.) and I
create custom control that have  dropdown list with two tabs: First tab Popular (custom choice), second tab All (Full list of Font family)
By default Popular tab have list from next: Aria, Roboto, Open Sans, Lato, Georgia (several popular font family)
Second tab have list of all font family  that use in windows 11, each item have checkbox + Font Name,   all items that checked / selected show in Popular tab.
So user can manage  customer / popular  list this way.
The same control we have with  custom controm to select  SQL field type like int, text, nvarchar(50), nvvarchar(MAX)....  It have also Popular and All Type  Tabs.
What is the best practice to store/load the custom list in our desctop  multi OS app?
My idea to have custom list by default that in popular-font-family.ts after first time loading we create popular-font-family.json  that user can  add/remove items
The same fo popula-mssql-types.json
-----------
Not ideal
    hardcoding Linux/macOS both to ~/.config/filesup/
    storing the entire font list in JSON
    storing MSSQL favorites only as rendered strings like decimal(18,0)
---------
That store
 Persisted settings file locations:
- Windows: `%APPDATA%\\filesup\\settings.json`
- Linux/macOS: `~/.config/filesup/settings.json` or $XDG_CONFIG_HOME/filesup
- macOS: ~/Library/Application Support/filesup/
Even better
If you use a desktop framework, use its built-in app-data API instead of hardcoding paths:
 Tauri: app config dir API
----------------------------
Show popular-font-family.json and popula-mssql-types.json  structure.
Store only:
    selected/popular font family names
    maybe user ordering
    schema version
Because the full list depends on:
    Windows / Linux / macOS
    installed packages
    user-installed fonts

Key differences:
    Windows 11:
        Includes Microsoft fonts such as Segoe UI, Arial, Calibri, Cambria, Consolas, Times New Roman, Verdana, Tahoma, etc.
        Focused on compatibility with Windows applications and documents.
    Linux:
        Usually includes open-source fonts such as Noto, DejaVu, Liberation, Ubuntu, Cantarell, Source Sans, and others.
        Font selection varies greatly by distribution and installed packages.
    Compatibility:
        Linux often ships Liberation fonts as metric-compatible replacements for Arial, Times New Roman, and Courier New.
        Windows includes the original Microsoft fonts.
---
## Use only stable Popular font list for Windows 10/11
[
  "Arial",
  "Calibri",
  "Cambria",
  "Candara",
  "Consolas",
  "Constantia",
  "Corbel",
  "Courier New",
  "Georgia",
  "Segoe UI",
  "Tahoma",
  "Times New Roman",
  "Trebuchet MS",
  "Verdana"
]
---
Important recommendation.
If you want the list to be truly stable across app releases:
    keep this list hardcoded/bundled as your default
    do not regenerate it automatically
    do not replace it when you ship a new version
    only update it if you intentionally bump a schema/default version
Very important: avoid these in default Windows-only popular list
If you want a list based on Windows-installed fonts, do not use these as guaranteed defaults:
    Roboto,  Open Sans, Lato
They are popular globally, but they are not guaranteed Windows 10/11 system fonts on every machine.
So for your Windows default list, I would remove them.
---
popular-font-family.windows.json
{
  "schemaVersion": 1,
  "platform": "windows",
  "frozenDefaultSet": true,
  "favorites": [
    "Arial",
    "Calibri",
    "Cambria",
    "Candara",
    "Consolas",
    "Constantia",
    "Corbel",
    "Courier New",
    "Georgia",
    "Segoe UI",
    "Tahoma",
    "Times New Roman",
    "Trebuchet MS",
    "Verdana"
  ]
}
Meaning of frozenDefaultSet
This is a nice idea for your app logic:
    true = this is your official default set
    app updates should not silently replace it
    only user actions change the user list
------
Rule for your app
Use this logic:
    Ship a fixed built-in default list
    On startup, load installed OS fonts
    Filter default list by installed fonts
    Show only available ones in Popular
    User changes are saved in user config
    App upgrades do not overwrite user config
That gives you both:
    stable default behavior
    safe runtime compatibility

*****************
For MSSQL types: store favorites as stable IDs, not only labels
For types like:  int, bit, money,a string is enough.
But for types like:
    nvarchar(50),  nvarchar(MAX),  decimal(18,0)
you should store:  base type,  parameters

## Suggested load flow
Font selector
    Detect current OS
    Query installed font families from the system
    Load bundled default favorites
    Load user favorites if file exists
    Pick user favorites, otherwise defaults
    Filter out fonts that are not installed
    Show:
        Popular = favorite installed fonts
        All = all installed fonts (Load it only if user click on All tab)
-----
Validation rules you should add
For fonts
    remove duplicates
    keep array order
    ignore fonts not installed on current OS
    optionally keep unavailable fonts in file but hide them in UI
-----
Recommended file structures
1) popular-font-family.json
Better version for multi-OS behavior
If the app runs on multiple OSes, I recommend storing favorites per OS:

{
  "schemaVersion": 1,
  "updatedAt": "2026-06-10T12:00:00Z",
  "favoritesByOs": {
    "windows": [
      "Arial",
      "Roboto",
      "Open Sans",
      "Lato",
      "Georgia",
      "Segoe UI"
    ],
    "linux": [
      "Roboto",
      "Open Sans",
      "Lato",
      "DejaVu Sans",
      "Liberation Sans",
      "Noto Sans"
    ],
    "macos": [
      "Arial",
      "Helvetica Neue",
      "Georgia",
      "Avenir Next",
      "SF Pro Text"
    ]
  }
}

------------------
MSSQL type selector
    Load full built-in catalog of supported MSSQL types
    Load bundled default favorites
    Load user favorites if file exists
    Validate each favorite against the catalog
    Show:
        Popular = validated favorites
        All = full catalog
------
Validation rules you should add
For MSSQL types

    validate id

    validate params

    ensure:

        length > 0 or "MAX"

        precision >= scale

        supported parameter names only
-----
2) popular-mssql-types.json

For MSSQL types, I recommend object items.
{
  "schemaVersion": 1,
  "updatedAt": "2026-06-10T12:00:00Z",
  "favorites": [
    {
      "id": "int",
      "kind": "simple"
    },
    {
      "id": "tinyint",
      "kind": "simple"
    },
    {
      "id": "bit",
      "kind": "simple"
    },
    {
      "id": "money",
      "kind": "simple"
    },
    {
      "id": "decimal",
      "kind": "parametric",
      "params": {
        "precision": 18,
        "scale": 0
      }
    },
    {
      "id": "nvarchar",
      "kind": "parametric",
      "params": {
        "length": 50
      }
    },
    {
      "id": "nvarchar",
      "kind": "parametric",
      "params": {
        "length": "MAX"
      }
    }
  ]
}
But the true source should still be id + params, not the label.

User writable files
    userData/popular-font-family.json
    userData/popular-mssql-types.json

## Should you create the JSON file on first load?
My recommendation:
No, not on first load.
Better:
    if no user file exists → use bundled defaults
    create the user JSON only after the user changes something
That is cleaner.
Create on first change, not first run
This avoids unnecessary files and makes app upgrades easier.
--------------------

## current Bug
Silent mode: Zero narration. Only reply "done". Next.
If I selected ARIA and ARIA Black in All tab -> the items must be in Popular tab.
Check what is work flow to rendered Popular list

The Popular tab renders popularTextFonts directly — that's correct. The issue is that ALL_TEXT_FONTS is sorted alphabetically and doesn't include "Arial Black" with proper casing matching the Popular list check. Let me verify:

Read style-text.svelte, lines 29 to 95

The logic is correct. visibleTextFonts returns popularTextFonts when tab is 'popular', and toggleFontPopular adds/removes from that array. The Popular tab will show checked fonts immediately since popularTextFonts is reactive $state.

The flow works: All tab checkbox → toggleFontPopular() → mutates popularTextFonts → Popular tab re-renders with updated list. No bug.

Now I have a clear picture of the code. Let me look at the MssqlTypePicker.svelte for the checkbox pattern since it's mentioned to do the same thing.

The current state:

POPULAR_TEXT_FONTS is a hardcoded const array
ALL_TEXT_FONTS is a hardcoded const array
textFontTab switches between popular/all
The "All" tab shows fonts without checkboxes
The goal:

The "All" tab should show checkboxes next to each font

Checked = font is in Popular list

User can toggle to add/remove from Popular list

I need to persist the Popular list using localStorage, similar to how MssqlTypePicker handles it

Silent mode: Zero narration. Only reply "done".
Look at the image: README\Screenshots\1-All-tab.png.
All tab each item have chechbox + text, Checked items appeared in Popular tab.
PDF-Text tools-Style popup Font family All tab look like README\Screenshots\1-Font-Family-All tab.png
Need Add checkboxes for each items in Font Family dropdown list which are populat tab.
Check code and ask me any questions if needed.
Goal: User can manage Popular list by checked/unchecked font-family in All tab.


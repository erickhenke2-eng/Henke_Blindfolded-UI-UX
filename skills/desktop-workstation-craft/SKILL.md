---
name: desktop-workstation-craft
license: "Proprietary Free-Use — Copyright (c) 2026 Erick Henke. Uso gratuito com atribuicao obrigatoria; venda, revenda ou redistribuicao em outros harnesses/produtos proibidas (veja LICENSE)."
description: Design and audit edge-to-edge docked desktop workstations and 40%-analog hybrid DAW/NLE/instrument UIs (Logic Pro, FL Studio, Pro Tools, SSL, UAD, FabFilter) using `WorkstationBayDensityEngine`, `AnalogDigitalCraftAuditor`, `presets/workstation-analog-40.css/.qss`, and `blindfold audit-workstation` across all 4 Windows DPI presets.
---

# Desktop Workstation Craft — Docked Bays & 40%-Analog Instrument Fidelity

Build and verify native-grade desktop workbenches (Electron, Tauri, PyWebView, PySide6/PyQt6, Win32, or web studios) that feel like precision hardware instruments instead of centered SaaS marketing pages.

## Hard Zero-DOM / Pixels-Only Rules

1. **Zero-DOM / Zero-Source-Code verification**: never declare a workstation layout calibrated by reading CSS variables or Qt stylesheets alone; run `blindfold audit-workstation <target>` across all 4 Windows DPI presets (`desktop1080p`, `win125`, `laptop768p`, `win150`).
2. **Pixels only for telemetry & contrast**: CIELAB luminance (`L*`), recessed well depth, 1px specular bevels, and 1%–5% LED emissive ratios are measured directly from rendered RGBA frames.
3. **Clean-room outputs**: write audit artifacts (`workstation-audit.json`, `workstation-audit.html`, PNG heatmaps) outside the target repository or into an explicit report directory.

## Architectural & Craft Laws

### 1. Edge-to-Edge Docked Bay Partitioning (`WorkstationBayDensityEngine`)
- **Docked Bay Occupancy `>= 90%`**: bays must fill edge-to-edge between the Top and Bottom Master Bridges (`leftEmptyMarginRatio <= 0.15`, `rightEmptyMarginRatio <= 0.15`, `deadVoidRatio <= 0.25`).
- **Crisp `1px–2px` Dividers**: separate Browser, Arrangement/Timeline, and Inspector/Meter bays with `1px–2px` hardware dividers (`MISSING_CRISP_BAY_DIVIDERS` if absent).
- **Zero SaaS Web Padding Inflation**: reject centered narrow web wrappers (`WEB_CENTERED_CONTAINER_WASTE`) and inflated SaaS cards (`WEB_PADDING_INFLATION`: keep bay padding `<= 32px`, tool headings `<= 28px`, structural corner radius `<= 12px`, and docked shadow blur `<= 24px`).

### 2. 40%-Analog Workstation Craft (`AnalogDigitalCraftAuditor`)
- **Anodized Plate vs Recessed Well**: pair brushed anodized chassis plates (`L*` ~14–24, e.g. `#22262E` / `#171E2C`) with deep recessed timeline/waveform wells (`L*` <= 12, `#0A0E16`, `plateWellDeltaL >= 3.0`) and a crisp **`1px` top specular bevel** (`MISSING_SPECULAR_TOP_BEVEL`).
- **1%–5% Hardware LED Discipline**: segmented Pro Tools / FL Studio / SSL green (`#22C55E`), amber (`#F59E0B`), and ruby (`#EF4444`) LED ladders MUST sit inside dark unlit housings (`ledDarkHousingRatio >= 0.65`) and occupy **`0.25%–5.0%`** of pixels (`0%` = `DEAD_TELEMETRY`, `5%–8%` = `LED_BUDGET_WARNING`, `> 8%` = `RGB_GAMER_POLLUTION`).
- **Persistent Top & Bottom Master Telemetry Bridges**: maintain a Top Transport/Mode Bridge (`40px–56px`) and Bottom Telemetry/Status Bridge (`24px–36px`) (`MISSING_MASTER_TELEMETRY_BRIDGE`).
- **`tabular-nums` Discipline**: every timecode, BPM, LUFS, dB, Hz, and CPU counter MUST use `font-variant-numeric: tabular-nums` or a monospace font (`MISSING_TABULAR_NUMS`).
- **Thin Dark Scrollbars**: constrain scrollbars to `<= 8px` dark tracks (`6px` CSS / `8px` QSS) — never ship wide bright OS scrollbars (`FAT_LIGHT_SCROLLBAR_DETECTED`).

## Drop-In Preset Kits & CLI Workflow

- **Electron / Tauri / PyWebView / Web:** copy tokens and classes from `presets/workstation-analog-40.css`.
- **PySide6 / PyQt6 Native Desktop:** load `presets/workstation-analog-40.qss`.

```bash
# 1. Inspect the 12 DAW & Analog Hardware blueprints (Logic Pro, FL Studio, Pro Tools, SSL, UAD, FabFilter)
blindfold bench list --mode daw-and-analog-hardware --json

# 2. Run the unified Workstation + 6-Law + Craft + Tactile + Jakob audit across all 4 Windows DPI presets
blindfold audit-workstation http://127.0.0.1:4173 \
  --profile workstation-daw \
  --presets desktop1080p,win125,laptop768p,win150 \
  --out "$TMPDIR/ws-audit" \
  --json

# 3. Pure-CV workstation audit on a single captured desktop PNG screenshot
blindfold audit-workstation "$TMPDIR/desktop-workstation.png" \
  --profile capcut-apple-daw-hybrid \
  --out "$TMPDIR/ws-audit-png" \
  --json
```

## Concrete Example

If `blindfold audit-workstation` fails with `WEB_CENTERED_CONTAINER_WASTE`, `FLAT_WEB_SURFACE_NO_RECESS`, and `MISSING_TABULAR_NUMS`, replace the centered `max-width: 720px; padding: 48px` card with `.ws-workstation-shell` + `.ws-bay` + `.ws-well` + `.ws-tabular` from `presets/workstation-analog-40.css`, wire persistent `.ws-top-bridge` and `.ws-bottom-bridge` bars, and re-run across all 4 Windows DPI presets until `passed: true`.

---
name: spacing-physics
license: "Proprietary Free-Use — Copyright (c) 2026 Erick Henke. Uso gratuito com atribuicao obrigatoria; venda, revenda ou redistribuicao em outros harnesses/produtos proibidas (veja LICENSE)."
description: Audit the 6 Physical Spacing Laws across Windows DPI scaling presets (1920x1080 @ 100%, 1536x864 @ 125%, 1366x768 @ 100%, 1280x720 @ 150%) using `blindfold audit-spacing`. Use to catch chrome bloat, off-4px rhythm, broken Gestalt ratios, tiny targets, danger airlock collisions, overlaps, dead-space voids, truncated text, raw enums, and clipped modals.
---

# Spacing Physics — 6 Physical Laws & Windows Multi-DPI Audit

Verify geometric and pixel-level layout discipline across real Windows laptop and desktop DPI scaling presets without loosening thresholds.

## Hard Zero-DOM / Zero-Source-Code Jail Rules

1. **Never bypass post-session geometry gates**: `audit-spacing` manages its own gated post-session extraction internally when auditing a `--url`, and runs pure-CV pixel segmentation on `--image`.
2. **Never test only at 1920x1080**: Windows users frequently run `1536x864 @ 125%`, `1366x768 @ 100%`, and `1280x720 @ 150%`. Always audit all 4 presets.
3. **Never disable or relax a Law**: fix the layout until all 6 laws pass at `>= 85/100`.

## CLI Workflow

```bash
# Audit live URL across all 4 Windows DPI presets
blindfold audit-spacing \
  --url http://127.0.0.1:4173 \
  --presets desktop1080p,win125,laptop768p,win150 \
  --density standard \
  --out "$TMPDIR/spacing-out" \
  --json

# Dense workstation mode (DAW/NLE/IDE toolbars allow 28px min target height)
blindfold audit-spacing \
  --url http://127.0.0.1:4173 \
  --density dense \
  --out "$TMPDIR/spacing-dense-out" \
  --json

# Pure-CV audit on a native desktop screenshot PNG
blindfold audit-spacing \
  --image "$TMPDIR/desktop-shot.png" \
  --out "$TMPDIR/spacing-cv-out" \
  --json
```

## The 6 Laws & Violation Codes

| Law | Violation Code(s) | Physical Threshold | Fix |
|---|---|---|---|
| **Law 1: Chrome-to-Canvas** | `LAW1_CHROME_OVER_BUDGET` | Fixed chrome `<= 40%`, stage `>= 60%` | Collapse sidebars/drawers; trim stacked headers |
| **Law 2: 4px Rhythm & Gestalt** | `LAW2_OFF_4PX_GRID`, `LAW2_INTERNAL_PADDING_CRAMPED`, `LAW2_GESTALT_RATIO_BROKEN` | Multiples of `4px`; padX `>= 8px`, padY `>= 6px`; `internal <= 0.5 * externalGap` | Snap to `8/12/16/24/32px`; make card gap >= 2x card padding |
| **Law 3: Targets & Airlock** | `LAW3_TARGET_TOO_SMALL`, `LAW3_CLICKABLES_TOO_CLOSE`, `LAW3_DANGER_AIRLOCK_VIOLATION` | Height `>= 32px` (`28px` dense); gap `>= 8px`; danger gap `>= 16px` | Enlarge buttons; add `>= 24px` airlock around Delete/Reset |
| **Law 4: Crowding vs Void** | `LAW4_CROWDING_OVERLAP`, `LAW4_ASYMMETRIC_DEAD_SPACE` | `0px` unintended overlap; no unilateral void `> 40%` | Fix flex/grid wrapping; balance stage columns |
| **Law 5: Text Integrity** | `LAW5_MUTILATED_TRUNCATION`, `LAW5_GARBLED_GLYPH`, `LAW5_RAW_ENUM_EXPOSED`, `LAW5_VISUAL_TEXT_CLIPPING` | `>= 10` visible chars before `...`; zero `RAW_ENUM` / `undefined` / `NaN` | Widen tabs/labels; map backend enums to human copy |
| **Law 6: Floating Clamping** | `LAW6_FLOATING_EDGE_CLIPPED`, `LAW6_MODAL_MISSING_SCROLL_768P`, `LAW6_CLOSE_BUTTON_OBSCURED` | `>= 12px` viewport clearance; `overflow-y: auto` at `768p`; unobstructed close button | Clamp popovers inside viewport; set `max-height: calc(100vh - 48px)` |

## Concrete Example

If `1536x864 @ 125%` passes Law 1 (`34%` chrome) but `1366x768` fails `LAW6_FLOATING_EDGE_CLIPPED` on a right-aligned dropdown menu overhanging `x = 1380`, anchor the menu with `right: 16px` (or collision flip) and verify `audit-spacing` returns `"passed": true` across all 4 presets.

---
name: ui-blueprint-architect
license: "Proprietary Free-Use — Copyright (c) 2026 Erick Henke. Uso gratuito com atribuicao obrigatoria; venda, revenda ou redistribuicao em outros harnesses/produtos proibidas (veja LICENSE)."
description: Pre-coding UI/UX blueprint architect. ALWAYS invoke BEFORE writing frontend/desktop UI code to lock down 100-app Atlas spatial proportions, Windows 125%/150% DPI drawer budgets, 4px spacing rhythm, Gestalt proximity ratios, danger airlocks, and primary CTA saliency before a single line of HTML/CSS/Qt is written.
---

# UI Blueprint Architect — Pre-Coding Spatial & Visual Contract

Design the exact visual anatomy of any web or Windows desktop interface **before** writing UI code, anchored to the 100-app Atlas Bench consensus and the 6 Physical Spacing Laws.

## Hard Zero-DOM / Pre-Coding Rules

1. **Blueprint BEFORE coding**: query `blindfold bench list` to pull real proportions from the closest industry champions before scaffolding layouts.
2. **Verify after coding**: once built, audit the running app blindfolded with `blindfold session start -> squint -> look -> act -> finish -> report` and `blindfold audit-spacing`.
3. **Design for Windows `125%` (`1536x864`) and `150%` (`1280x720`) from pixel zero**: never assume `1920x1080` is the only viewport.

## Step 1: Pull Champion Proportions from the 100-App Atlas

```bash
# Inspect all 14 archetypes (10 workbench + 4 showcase)
blindfold bench list --summary

# Inspect specific champions (e.g. ide-ai-dev, productivity-apple-hig, daw-audio)
blindfold bench list --archetype productivity-apple-hig --json
```

Read the matched champion's `chromeBudgetRatio`, `canvasRatio`, `primaryCta.quadrant`, `inspector.side`, `inspector.widthPx`, `windowsDpiAdaptations`, `copyThis`, and `avoidThis` fields.

## Step 2: Lock Pre-Coding Structural & Spacing Budgets

1. **Chrome vs Working Stage Budget (Law 1)**:
   - Fixed chrome (top bar + side rails + bottom dock) MUST stay **`<= 40%`** (target **`22%–32%`**) of viewport area at `1920x1080`, `1536x864 @ 125%`, `1366x768`, and `1280x720 @ 150%`.
   - Primary working stage MUST occupy **`>= 60%`** (target **`68%–78%`**).
   - Every drawer/inspector (`240px–320px`) MUST be collapsible or auto-drawer below `1366px` / `150%` DPI.
2. **4px Rhythm & Gestalt Proximity (Law 2)**:
   - Use ONLY `4px` multiples: `4, 8, 12, 16, 20, 24, 32, 48px`.
   - Card internal padding `>= 12px` (`padX >= 8px`, `padY >= 6px`).
   - **Gestalt invariant**: `externalSiblingGap >= 2 * maxInternalPadding` (e.g., `12px` card padding + `12px` inner gap -> `>= 24px` or `32px` grid gap between cards!).
3. **Fitts Targets & Danger Airlock (Law 3)**:
   - Interactive controls: `>= 36px` height (`>= 32px` standard minimum, `>= 28px` dense toolbars).
   - Minimum gap between adjacent clickables: `>= 8px`.
   - Destructive buttons (`Delete`, `Purge`, `Reset`): minimum **`16px–24px` airlock** from normal actions.
4. **Balanced Occupancy & Anti-Void (Law 4)**:
   - Zero overlapping cards or buttons; no unilateral dead-space void `> 40%` of the working stage.
5. **Human Copy & Zero Truncation (Law 5)**:
   - Never ship `UPPER_SNAKE_CASE` enums, `undefined`, `NaN`, or truncated `<10`-char labels (`Confi...`).
6. **Clamped Scrollable Floating Layers (Law 6)**:
   - Modals/menus/popovers MUST keep `>= 12px` clearance from every viewport edge, use `max-height: calc(100vh - 48px); overflow-y: auto;`, and keep close buttons completely unobstructed.
7. **0.5s Squint Primary CTA Saliency**:
   - Give the single Primary CTA a vivid high-chroma accent fill (e.g. `#F97316` or `#2563EB`) with crisp contrast (`>= 4.5:1`), clear surrounding air, and keep secondary actions neutral/outline so the CTA lands in the **Top-3 saliency peaks** during the 0.5s squint blur.

## Step 3: Post-Implementation Verification Gate

```bash
blindfold audit-spacing --url http://127.0.0.1:4173 --presets desktop1080p,win125,laptop768p,win150 --json
blindfold audit-findability --url http://127.0.0.1:4173 --x 1780 --y 28 --label "Export" --json
```

Only sign off when `audit-spacing` passes `>= 85/100` across all 4 Windows DPI presets and `audit-findability` scores `STANDOUT` (`>= 75/100`).

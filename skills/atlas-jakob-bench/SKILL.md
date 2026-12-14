---
name: atlas-jakob-bench
license: "Proprietary Free-Use — Copyright (c) 2026 Erick Henke. Uso gratuito com atribuicao obrigatoria; venda, revenda ou redistribuicao em outros harnesses/produtos proibidas (veja LICENSE)."
description: Benchmark an application screen against the 100-App Workbench & Showcase Anatomical Atlas (`blindfold bench list|compare|collect`). Use to identify the closest real-world champion archetype (Logic Pro, Linear, Figma, VS Code, CapCut, etc.), enforce Jakob's Law muscle-memory expectations, and generate side-by-side champion wireframe comparisons.
---

# Atlas Jakob Bench — 100-App Muscle Memory Benchmark

Users spend most of their time in established industry leaders. Compare your UI's spatial anatomy against 100+ real workbench and showcase blueprints to catch broken muscle-memory expectations.

## Hard Zero-DOM / Zero-Source-Code Jail Rules

1. **Compare from rendered pixels & CV telemetry**: pass real screenshots (`--image`) or blindfold session captures to `blindfold bench compare`.
2. **Respect consensus percentages**: when `>= 75%` of an archetype's champions dock the Primary CTA or Inspector in a specific edge, treat deviations as deliberate risks requiring justification.

## CLI Workflows

```bash
# 1. Inspect archetype consensus summaries across 100 workbench + showcase apps
blindfold bench list --summary --json

# 2. List blueprints for a specific archetype (e.g., daw-audio, video-nle-vfx, ide-ai-dev)
blindfold bench list --archetype daw-audio --json

# 3. Compare a screenshot PNG against its matched archetype consensus
blindfold bench compare \
  --image "$TMPDIR/screen.png" \
  --mode workbench \
  --archetype video-nle-vfx \
  --cta-box 1720,16,160,38 \
  --inspector right \
  --dpi 125 \
  --json

# 4. Collect fresh live Playwright reference shots (into .blindfold-cache/references)
blindfold bench collect --sample 5 --shots 1 --json
```

## Jakob Violation Codes & Interpretation

| Code | Meaning | Fix |
|---|---|---|
| `JAKOB_CTA_QUADRANT_MISMATCH` | Primary CTA sits outside the archetype's dominant quadrant | Relocate CTA to the consensus quadrant (e.g. `top-bar` right) |
| `JAKOB_CHROME_BUDGET_EXCEEDS_ARCHETYPE` | Chrome ratio exceeds archetype median + tolerance | Collapse secondary rails/docks to match champion stage ratio |
| `JAKOB_INSPECTOR_SIDE_INVERTED` | Contextual inspector is on the opposite side of consensus | Dock inspector on consensus edge (`right` or `left`) |
| `JAKOB_WINDOWS_DPI_DRAWER_STARVATION` | At `125%`/`150%` DPI, fixed drawers starve the stage | Add collapsible toggle (`[`, `]`, `Ctrl+B`) and <=320px drawer cap |
| `JAKOB_QUICK_COMMAND_MISSING` | Archetype >=65% expects `Ctrl+K` / quick search palette | Wire instant keyboard command palette shortcut |
| `JAKOB_ANTI_PATTERN_WARNING` | Screen exhibits documented archetype anti-pattern | Eliminate sibling herd camouflage, edge-clipped overlays, or squint loss |

## Concrete Example

Running `blindfold bench compare --image "$TMPDIR/nle.png" --archetype video-nle-vfx --inspector left` on an editor with a 52% chrome footprint and a left-side inspector triggers `JAKOB_CHROME_BUDGET_EXCEEDS_ARCHETYPE` and `JAKOB_INSPECTOR_SIDE_INVERTED`, pointing directly to `capcut.svg` / `final-cut-pro.svg` wireframes.

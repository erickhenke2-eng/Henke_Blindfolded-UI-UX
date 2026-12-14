---
name: human-eye-findability
license: "Proprietary Free-Use — Copyright (c) 2026 Erick Henke. Uso gratuito com atribuicao obrigatoria; venda, revenda ou redistribuicao em outros harnesses/produtos proibidas (veja LICENSE)."
description: Evaluate first-impression visual hierarchy, 0.5s peripheral squint saliency, button camouflage (WCAG + CIELAB Delta-E + sibling herd + Fitts's Law), and ocular scan tax using `blindfold audit-findability` and `blindfold session squint|focus`. Use when checking whether primary CTAs pop immediately or hide in flat monochrome toolbars.
---

# Human-Eye Findability — Biological Squint & Camouflage Scoring

Measure whether a human eye spots the primary action within 0.5 seconds (`INSTANT` / `STANDOUT`) or wastes seconds hunting through camouflaged sibling buttons (`SEARCHED` / `BURIED` / `CAMOUFLAGED`).

## Hard Zero-DOM / Zero-Source-Code Jail Rules

1. **Pixels only**: never read CSS classes, Tailwind tokens, DOM `aria-label`, or component props to decide if a button is visible.
2. **Never judge contrast from memory**: measure CIELAB Delta-E, WCAG luminance ratio, and DoG saliency peaks directly from rendered PNG pixels via `blindfold`.
3. **Clean-room outputs**: write PNG overlays and JSON reports outside any repository directory (or under a dedicated report directory).

## CLI Workflows

### Single-Shot Findability Audit (URL or PNG)

```bash
# Audit a specific button at coordinates (x, y) on a live URL
blindfold audit-findability \
  --url http://127.0.0.1:4173 \
  --viewport 1920x1080 \
  --x 1780 --y 28 \
  --label "Export" \
  --out "$TMPDIR/findability-out" \
  --json

# Or audit an already-captured PNG screenshot
blindfold audit-findability \
  --image "$TMPDIR/screen.png" \
  --x 420 --y 36 \
  --label "Publish" \
  --out "$TMPDIR/findability-out" \
  --json
```

### Inside a Live Blindfold Session

```bash
blindfold session squint --session-dir "$TMPDIR/blindfold-run-1" --json
blindfold session focus --session-dir "$TMPDIR/blindfold-run-1" --quadrant top-bar --target-label "Export" --json
```

## Score & Flag Interpretation Table

| Metric / Flag | Threshold / Meaning | Remediation Guidance |
|---|---|---|
| `verdict: STANDOUT` (`>= 75`) | High figure-ground popout, distinct from siblings, solid Fitts target | Preserve accent & isolation |
| `verdict: MODERATE` (`45–74`) | Discoverable with effort; check weak dimension in breakdown | Boost accent chroma or Fitts padding |
| `verdict: CAMOUFLAGED` (`< 45`) | Blends into background or sibling herd | Redesign primary CTA contrast & isolation |
| `PRIMARY_CTA_LOST_IN_SQUINT` | Primary CTA missed Top-3 DoG saliency peaks in 0.5s blur | Increase chroma/luminance contrast & clear surrounding clutter |
| `LOW_FIGURE_GROUND_CONTRAST` | Weak fill-vs-bg WCAG (`< 3.0`) or CIELAB Delta-E | Use saturated high-contrast accent fill (`#F97316` / `#2563EB`) |
| `SIBLING_HERD_CAMOUFLAGE` | >=4 visually identical buttons in toolbar/neighborhood | Differentiate primary CTA from secondary ghost/outline actions |
| `TINY_FITTS_TARGET` | Min dimension `< 32px` or high Shannon ID | Expand button height `>= 36px`, padding `12px 20px` |
| `MUTE_ICON_ONLY_CONTROL` | Small square icon without clear text label | Add explicit action verb label (`Export`, `Save Project`) |
| `DEV_JARGON_LABEL` | Exposed acronym or `SNAKE_CASE` token (`CFG`, `RAW_ENUM`) | Replace with plain human action verb |
| Scan Tax `INSTANT` (`< 1.6s`) | Found on overview or single high-priority quadrant | Target achieved |
| Scan Tax `BURIED` (`> 4.0s`) | Required >=3 quadrant inspections to locate | Move CTA to dominant archetype quadrant |

## Concrete Example

If `audit-findability` returns `findabilityScore: 28`, `verdict: "CAMOUFLAGED"`, and flags `["LOW_FIGURE_GROUND_CONTRAST", "SIBLING_HERD_CAMOUFLAGE"]` on a gray `#334155` button surrounded by 10 identical gray buttons, promote that single primary action to a high-chroma pill (`#F97316` with `#0B0F17` or `#FFFFFF` ink) and demote siblings to subtle text/ghost buttons.

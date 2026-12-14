---
name: tactile-context-and-codirector
license: "Proprietary Free-Use — Copyright (c) 2026 Erick Henke. Uso gratuito com atribuicao obrigatoria; venda, revenda ou redistribuicao em outros harnesses/produtos proibidas (veja LICENSE)."
description: Verify tactile right-click 3-tier context menus, <250ms 24px radial flick marking menus (`flick-right`), Apple Cherry-Pick selective AI sheets with momentary Hold A/B (`hold-ab`), zero-jargon 1-click Auto-Rescue traffic lights, Ghost Coachmarks ("Mostrar na Mão"), and the Principled Co-Director rubric using `blindfold session act` and `blindfold audit-workstation`.
---

# Tactile Context & Co-Director — Physical Gestures, Cherry-Pick Sheets & Principled Pushback

Verify that workstation and AI-assisted interfaces respond physically to right-clicks, rapid radial flicks, and momentary Hold A/B previews without hijacking the user's physical mouse (`GetCursorPos() === 0 px`) and without burying users in walls of AI prose or sycophantic compliance.

## Hard Zero-DOM / 0 px Physical Mouse Rules

1. **Zero-DOM / Pixels-Only verification**: prove menu opening, radial flick color/state changes, and momentary Hold A/B bypass directly from rendered RGBA frames (`compareFrames` pixel diff), never by trusting JS state variables alone.
2. **0 px Physical Cursor Hijack**: every `right-click`, `flick-right`, and `hold-ab` dispatch across `web`, `cdp`, `qt`, and `win32` MUST keep `GetCursorPos()` displacement at **`0 px`**.
3. **Clean-room session custody**: run interactive `blindfold session start -> squint -> look -> act` walks with `--session-dir` outside any repo and `--forbidden-root .`.

## The 5 Tactile & Co-Director Laws

### 1. 3-Tier Right-Click Context Menu (`< 60ms`, `>= 12px` Edge Margin)
Every interactive canvas, clip, track, or inspector item MUST replace the dead browser context menu with a clamped 3-tier floating menu:
- **Tier 1 (Quick Actions):** `Split`, `Mute`, `Duplicate`, `Normalize` (`role="menuitem"`, `data-tier="1"`).
- **Tier 2 (In-Place Micro-Sliders):** direct range/dial adjustments (`Clip Gain dB`, `Fade Out ms`) inside the menu (`data-tier="2"`, `data-micro-slider="true"`).
- **Tier 3 (Smart / Co-Director Actions):** AI cherry-pick review or `"Mostrar na Mão"` Ghost Coachmark trigger (`data-tier="3"`).
- Fails on `MISSING_CONTEXT_MENU`, `CONTEXT_MENU_LATENCY_EXCEEDED` (`>= 60ms`), `CONTEXT_MENU_EDGE_CLIPPED` (`< 12px` clearance), or `CONTEXT_MENU_INCOMPLETE_TIERS`.

### 2. Rapid 24px `< 250ms` Right-Flick Radial Marking Menu
Support high-velocity 4-direction (`up | right | down | left`) right-button radial flicks (`>= 16px–24px` drag in `< 250ms`) so power users can trigger tools muscle-memory fast without opening a menu.

### 3. `ZERO_AI_WALL_OF_TEXT_LAW` & Apple Cherry-Pick Decision Popup + Hold A/B
- **Zero AI Walls of Text:** prohibit continuous `> 220`-char / `> 3`-line AI prose blocks (`AI_TEXT_WALL_DETECTED`). Replace prose with **`10` weighted score bars** (`progress` / `[role="progressbar"]`) and crisp 1-line scannable items (`<= 95` chars).
- **Apple Cherry-Pick Controls:** include `>= 2` `[✓]` checkboxes plus explicit **`Aplicar Selecionados`**, **`Aceitar Tudo`**, and **`Manter Original`** buttons (`APPLE_CHERRY_PICK_MISSING_CONTROLS`).
- **Momentary Hold A/B + Keyboard Bindings:** provide an interactive **`Antes / Depois` (`Hold A/B`)** button (momentary Bypass A while mouse button is held down, reverting on release) plus **`Space`**, **`Enter`**, and **`Esc`** shortcuts (`APPLE_BYPASS_AB_MISSING`).

### 4. Preventive Traffic-Light & 1-Click Auto-Rescue
- Always show a preventive **`🟢 / 🟡 / 🔴`** status pill (`MISSING_PREVENTIVE_TRAFFIC_LIGHT`).
- **Zero Raw Tech Errors:** NEVER expose stack traces, `TypeError:`, `Traceback`, `SQLITE_BUSY`, `0x800...`, or raw JSON errors in UI (`RAW_TECH_ERROR_EXPOSED`).
- Provide a human-readable recovery message paired with a **1-click self-rescue CTA** (`Auto-Resgatar` / `Corrigir em 1 Clique` / `Reconectar`, avoiding `MISSING_ONE_CLICK_AUTO_RESCUE`).

### 5. Ghost Coachmark (`"Mostrar na Mão"`) & Principled Co-Director Rubric
- **Ghost Coachmark:** clicking `"Mostrar na Mão"` must render a translucent spotlight cutout anchored to a live target control with step progress (`1/N`) (`MISSING_GHOST_COACHMARK`).
- **Principled Co-Director:** reject passive sycophantic "puppy" AI replies (`"Claro! Fiz tudo sem questionar!"` -> `PASSIVE_PUPPY_AI_DETECTED`). When risks exist (copyright/DMCA, retention drop-off, LUFS/clipping, artistic clutter, data loss), the Co-Director must give candid pushback and concrete alternatives.

## CLI Workflow

```bash
# 1. Inspect Apple Tactile & Context blueprints
blindfold bench list --mode apple-tactile-popups-and-context --json

# 2. Live tactile gestures inside a blindfold session (after squint + look)
blindfold session act --session-dir "$TMPDIR/run-1" --token "<tok>" --action right-click --x 420 --y 260 --thought "Opening 3-tier clip menu." --target-desc "Timeline clip" --expectation "3-tier menu opens <60ms" --find-difficulty 1 --json
blindfold session act --session-dir "$TMPDIR/run-1" --token "<tok>" --action flick-right --x 420 --y 260 --dir up --distance 24 --duration-ms 100 --thought "Testing upward radial flick." --target-desc "Flick pad" --expectation "Triggers up radial action" --find-difficulty 2 --json
blindfold session act --session-dir "$TMPDIR/run-1" --token "<tok>" --action hold-ab --x 760 --y 480 --duration-ms 220 --thought "Holding Antes/Depois to verify Bypass A frame." --target-desc "Antes / Depois button" --expectation "Shows original A while held and reverts to B" --find-difficulty 1 --json

# 3. Unified CapCut + Apple + DAW Hybrid workstation audit
blindfold audit-workstation http://127.0.0.1:4173 --profile capcut-apple-daw-hybrid --out "$TMPDIR/hybrid-out" --json
```

## Concrete Example

If `blindfold audit-workstation` flags `AI_TEXT_WALL_DETECTED`, `RAW_TECH_ERROR_EXPOSED`, and `PASSIVE_PUPPY_AI_DETECTED` on an AI assistant drawer, replace the 450-character paragraph with 10 weighted `<progress>` score bars + `[✓]` checkboxes + `Aplicar Selecionados`/`Aceitar Tudo`/`Manter Original`/`Antes / Depois`, replace `SQLITE_BUSY` with a friendly notice + `Auto-Resgatar` button, and revise the Co-Director message to warn candidly about retention/copyright risks with concrete alternatives.

---
name: blindfold-walk
license: "Proprietary Free-Use — Copyright (c) 2026 Erick Henke. Uso gratuito com atribuicao obrigatoria; venda, revenda ou redistribuicao em outros harnesses/produtos proibidas (veja LICENSE)."
description: Execute a strict blindfolded, zero-DOM/zero-source-code interactive UI/UX walkthrough using the Henke Blindfolded CLI (`blindfold session start|squint|look|focus|act|finish|report`). Use whenever verifying a live web, WebView2, Qt, or Win32 app through real human-eye perception, single-use frame tokens, SHA-256 pre-action commitments, and 0px physical cursor hijack protection.
---

# Blindfold Walk — Zero-DOM Interactive UX Audit

Audit a live application strictly from pixels and coordinates, simulating a real first-time human user without ever touching source code, DOM, CSS, selectors, or DevTools.

## Hard Zero-DOM / Zero-Source-Code Jail Rules

1. **NEVER read the target app's source files, HTML, CSS, JS, or repo directory** during a blindfold session. Always pass `--forbidden-root <repo-path>` to `blindfold session start`.
2. **NEVER put `--session-dir` inside a repository**. Always store sessions inside an OS temp clean-room directory (e.g. `$env:TEMP\blindfold-sessions\run-1` on Windows or `/tmp/blindfold-sessions/run-1` on POSIX).
3. **NEVER click without a fresh single-use `frameToken`**. Every pointer/keyboard action consumes the token (`ERR_FRAME_TOKEN_BURNED` on reuse).
4. **ALWAYS run `session squint` before `session look` or `session focus`** on every new screen state (`ERR_SQUINT_REQUIRED_FIRST`).
5. **ALWAYS seal a pre-action commitment BEFORE acting**: `--thought` (>=10 chars), `--target-desc` (>=4 chars), `--expectation` (>=6 chars), and `--find-difficulty` (`1..5`).
6. **NEVER move the user's physical mouse cursor**: `blindfold` dispatches virtual input and verifies `GetCursorPos()` displacement is `0px`.

## Step-by-Step CLI Workflow

```bash
# 1. Start clean-room session daemon (Windows PowerShell example uses %TEMP% / $env:TEMP)
blindfold session start \
  --driver web \
  --target http://127.0.0.1:4173 \
  --viewport 1920x1080 \
  --session-dir "$TMPDIR/blindfold-run-1" \
  --forbidden-root . \
  --strict-squint \
  --json

# 2. First-visit 0.5s Biological Squint Test (unlocks SquintGate, returns Top-K saliency peaks)
blindfold session squint --session-dir "$TMPDIR/blindfold-run-1" --json

# 3. Inspect full viewport with pixel coordinate ruler & obtain single-use frameToken
blindfold session look --session-dir "$TMPDIR/blindfold-run-1" --json

# 4. (Optional) Zoom HD quadrant if small controls need reading (charges ocular scan tax)
blindfold session focus \
  --session-dir "$TMPDIR/blindfold-run-1" \
  --quadrant top-bar \
  --target-label "Primary Export CTA" \
  --json

# 5. Execute action using the fresh frameToken + sealed SHA-256 commitment
blindfold session act \
  --session-dir "$TMPDIR/blindfold-run-1" \
  --token "<frameToken>" \
  --action click \
  --x 1780 --y 28 \
  --label "Export" \
  --thought "Top-right orange Export button stands out as Saliency Peak #1 in squint view." \
  --target-desc "Export button in top-right bar" \
  --expectation "Opens export confirmation modal dialog" \
  --find-difficulty 1 \
  --json

# 6. Repeat squint -> look -> act for subsequent screens, then finish & verify SHA-256 ledger
blindfold session finish --session-dir "$TMPDIR/blindfold-run-1" --json

# 7. Generate offline HTML5 Findability Heatmap & Cognitive Film
blindfold report --session-dir "$TMPDIR/blindfold-run-1" --out "$TMPDIR/blindfold-reports" --json
```

## Error & Anomaly Flag Interpretation

| Code / Flag | Meaning | Required Response |
|---|---|---|
| `ERR_REPO_JAIL_VIOLATION` | Session dir overlaps repo or forbidden root | Move `--session-dir` to OS temp clean room |
| `ERR_SQUINT_REQUIRED_FIRST` | `look`/`focus` called before squinting new screen | Run `blindfold session squint` first |
| `ERR_FRAME_TOKEN_BURNED` | Reused or stale `frameToken` | Capture fresh frame via `squint`, `look`, or `focus` |
| `ERR_COMMITMENT_INCOMPLETE` | Missing/short `thought`, `targetDesc`, `expectation`, or `findDifficulty` | Supply full pre-action hypothesis before acting |
| `DEAD_CLICK_DETECTED` | `< 0.05%` pixel change after click | Log broken/unwired control as critical UX defect |
| `UX_TRAP_LOOP_DETECTED` | >=3 low-change clicks in 48px radius or A<->B oscillation | Abort loop, record UX trap defect, try escape path |

## Concrete Example

When `session act` reports `"deadClickDetected": true` on `"Save Draft"` at `(640, 420)`, do **not** inspect the component's event handler during the walk. Record the failure in the Cognitive Film, test whether an alternative navigation path exists, and only after `session finish` report the exact frame coordinates and pixel-diff evidence (`0.000%` changed pixels) to engineering.

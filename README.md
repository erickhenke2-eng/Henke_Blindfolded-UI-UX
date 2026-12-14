# Henke Blindfolded UI/UX

> **Anti-cheat, zero-DOM, zero-cursor-hijack UI/UX verification runtime & 100-App Anatomical Atlas for AI coding agents on Windows 10/11 x64.**

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D4?style=flat-square)](https://github.com/erickhenke2-eng/Henke_Blindfolded-UI-UX)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-339933?style=flat-square)](https://nodejs.org/)
[![Version](https://img.shields.io/badge/Version-v0.2.0-38BDF8?style=flat-square)](https://github.com/erickhenke2-eng/Henke_Blindfolded-UI-UX)
[![License: Proprietary Free-Use](https://img.shields.io/badge/License-Proprietary%20Free--Use-1E293B?style=flat-square)](./LICENSE)
[![Atlas](https://img.shields.io/badge/Anatomical%20Atlas-126%20Blueprints-F97316?style=flat-square)](#the-100-app-muscle-memory-atlas--8-showcase-blueprints)
[![Skills](https://img.shields.io/badge/Agent%20Skills-7%20SKILL.md-8B5CF6?style=flat-square)](#installing--using-the-7-agent-skills-skills)
[![Cursor Hijack](https://img.shields.io/badge/Physical%20Mouse%20Hijack-0%20px%20(GetCursorPos)-10B981?style=flat-square)](#windows-quick-start-all-6-target-app-stacks)

**[Leia em Português (README.pt-BR.md)](./README.pt-BR.md)**

---

## Why Blindfolded Verification?

Traditional AI UI testing cheats—not maliciously, but structurally. When an agent can read the HTML/React/Qt source tree, inspect `data-testid` selectors, query the DOM, or compute CSS contrast from source tokens, it confirms **what the code claims** instead of **what a first-time human actually sees and feels**.

**Henke Blindfolded UI/UX** puts the AI agent inside a strict sensory clean-room:

- **Zero DOM / Zero Source Code / Zero Selectors:** The agent sees **only** coordinate-ruled PNG screenshots and biological vision telemetry.
- **Cryptographic Anti-Cheat Enforcement:** Single-use HMAC-SHA256 `frameToken`s, a `SquintGate` that forces a 0.5-second peripheral blur before full-screen inspection, and a SHA-256 hash-chained `CommitmentLedger` sealing hypotheses *before* every click.
- **0 px Physical Mouse Hijack:** On Windows 10/11 x64, every capture (`PrintWindow` / CDP / Qt offscreen) and input (`PostMessageW` / CDP `Input.dispatch*` / `QApplication.sendEvent`) runs completely offscreen or in-window without touching the user's physical mouse cursor (`GetCursorPos()` displacement verified at **`0 px`**).
- **Real Windows Multi-DPI Physics:** Audits every screen across `100% (1920x1080)`, `125% (1536x864)`, `1366x768`, and `150% (1280x720)` scaling with Per-Monitor V2 DPI awareness.

---

## Architecture

### System Flow (Mermaid)

```mermaid
flowchart TD
    J["4 Anti-Cheat Jail Traps<br/>(ZeroRepoJail, FrameTokenAuthority,<br/>CommitmentLedger, PixelDiffAndLoopDetector)"]
    D["4 Windows Drivers<br/>(web, cdp, qt, win32)<br/>0px Physical Cursor Guard"]
    V["Human-Eye Biological Vision<br/>(0.5s Squint DoG/CIELAB, Quadrant Scan Tax,<br/>Button Camouflage Scorer 0-100)"]
    S["6 Spacing Physics Laws + Workstation Craft<br/>(Windows Multi-DPI: 100%, 125%, 768p, 150%)"]
    T["Tactile Context, Cherry-Pick & Co-Director<br/>(right-click, flick-right, hold-ab, 10-bar sheet)"]
    A["126-Blueprint Muscle Memory Atlas<br/>(100 Workbench + 8 Showcase + 12 DAW/Analog + 6 Apple Tactile)"]
    R["Offline HTML5 Reports<br/>(findability-heatmap.html, cognitive-film.html,<br/>workstation-audit.html)"]

    J --> D
    D --> V
    V --> S
    S --> T
    T --> A
    A --> R
```

### Compact ASCII Flow

```text
+-------------------------------------------------------------------------+
| 1. 4 Anti-Cheat Jail Traps                                              |
|    ZeroRepoJail -> FrameTokenAuthority -> CommitmentLedger -> PixelDiff |
+-----------------------------------+-------------------------------------+
                                    v
+-------------------------------------------------------------------------+
| 2. 4 Windows Drivers (GetCursorPos() === 0 px Golden Rule)              |
|    web (Playwright) | cdp (Electron/Tauri/pywebview) | qt | win32 HWND  |
+-----------------------------------+-------------------------------------+
                                    v
+-------------------------------------------------------------------------+
| 3. Human-Eye Biological Vision                                          |
|    0.5s Squint Saliency -> Ocular Scan Tax -> Button Camouflage (0-100) |
+-----------------------------------+-------------------------------------+
                                    v
+-------------------------------------------------------------------------+
| 4. 6 Spacing Physics Laws (1920x1080 | 1536x864@125% | 768p | 1280@150%)|
+-----------------------------------+-------------------------------------+
                                    v
+-------------------------------------------------------------------------+
| 5. Atlas of Muscle Memory (126 Blueprints + DAW/Analog + Apple Tactile) |
+-----------------------------------+-------------------------------------+
                                    v
+-------------------------------------------------------------------------+
| 6. Offline HTML5 Reports (Zero CDN, Base64 PNG + SVG + SHA-256 Ledger)  |
+-------------------------------------------------------------------------+
```

---

## Windows Quick Start (All 6 Target App Stacks)

### Prerequisites & Installation

- **OS:** Windows 10 / Windows 11 (x64) primary target (Web & Qt engines also run on macOS/Linux)
- **Runtime:** Node.js `>= 20.0.0`
- **Python (for `win32` & `qt` drivers):** Python `3.10+` (`python` or `py -3`)

```powershell
git clone https://github.com/erickhenke2-eng/Henke_Blindfolded-UI-UX.git
cd Henke_Blindfolded-UI-UX
npm install
npm run build

# Verify Node.js, sharp/pngjs, Python, Chromium/Edge, and Win32 DPI cursor bridge
npx blindfold doctor

# Initialize .blindfold.json and print Agent Skill paths in your project
npx blindfold init --dir <your-project-path>
```

### Windows DPI & Cursor Golden Rules

1. **Per-Monitor V2 DPI Awareness:** `scripts/win32_bridge.py` calls `SetProcessDpiAwarenessContext(PER_MONITOR_AWARE_V2)` (`-4`) on startup so window bounds, DWM extended frame bounds, and captured PNG coordinates never suffer Windows DPI virtualization blur.
2. **Default Windows Scaling Matrix:** Every layout is validated across:
   - `desktop1080p` — `1920x1080 @ 100%`
   - `win125` — `1536x864 @ 125%` (default 1080p Windows laptop scaling)
   - `laptop768p` — `1366x768 @ 100%`
   - `win150` — `1280x720 @ 150%` (high-DPI compact scaling)
3. **`GetCursorPos() === 0 px` Golden Rule:** The runtime **never** calls `SetCursorPos`, `mouse_event`, or `SendInput`. Before and after every action, `WindowsCursorGuard` polls Win32 `GetCursorPos()` and proves `deltaPx === 0`—meaning you can keep using your mouse while the agent tests your app in the background.

### 1. Web / SaaS (`localhost` via `--driver web`)

Uses headless Playwright Chromium / Chrome / Microsoft Edge with zero DOM exposure during sessions:

```powershell
blindfold session start `
  --driver web `
  --target http://127.0.0.1:4173 `
  --viewport win125 `
  --session-dir "$env:TEMP\henke-blindfold\web-run-1" `
  --forbidden-root "<your-repo-path>" `
  --strict-squint `
  --json
```

### 2. Electron (`--driver cdp`)

Launch your Electron app with Chromium remote debugging enabled (e.g. `--remote-debugging-port=9222`), then attach via the restricted CDP driver (whitelisted exclusively to `Page.captureScreenshot`, `Page.navigate`, `Page.getLayoutMetrics`, `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, and `Emulation.setDeviceMetricsOverride`—zero `DOM.*` or `Runtime.evaluate` calls allowed):

```powershell
# Launch Electron with CDP port, then attach blindfold:
blindfold session start `
  --driver cdp `
  --target http://127.0.0.1:9222 `
  --cdp-port 9222 `
  --viewport desktop1080p `
  --session-dir "$env:TEMP\henke-blindfold\electron-run-1" `
  --forbidden-root "<your-repo-path>" `
  --json
```

### 3. Tauri v1 / v2 (`--driver cdp` + `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`)

On Windows, Tauri uses Microsoft Edge WebView2. Expose its CDP debugging port via `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` without modifying app source code:

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9223"
Start-Process "C:\path\to\YourTauriApp.exe"

blindfold session start `
  --driver cdp `
  --target http://127.0.0.1:9223 `
  --cdp-port 9223 `
  --viewport win150 `
  --session-dir "$env:TEMP\henke-blindfold\tauri-run-1" `
  --forbidden-root "<your-repo-path>" `
  --json
```

### 4. `pywebview` (`--driver cdp` or `--driver win32`)

`pywebview` on Windows runs Edge WebView2 by default, so both CDP and native Win32 HWND inspection work cleanly:

```powershell
# Option A: WebView2 CDP mode
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9224"
Start-Process python -ArgumentList "app.py"

blindfold session start `
  --driver cdp `
  --target http://127.0.0.1:9224 `
  --cdp-port 9224 `
  --viewport win125 `
  --session-dir "$env:TEMP\henke-blindfold\pywebview-run-1" `
  --json
```

### 5. PySide6 / PyQt6 / Tkinter (`--driver qt`)

`scripts/qt_blind_harness.py` automatically enforces `QT_QPA_PLATFORM=offscreen` for `pyside6` / `pyqt6` (capturing via `QWidget.grab()` and dispatching `QApplication.sendEvent`), and uses Per-Monitor V2 offscreen `PrintWindow` + widget-targeted dispatch for `tkinter`:

```powershell
# PySide6 or PyQt6 offscreen
blindfold session start `
  --driver qt `
  --toolkit pyside6 `
  --target "<your-app-path>\main.py" `
  --viewport desktop1080p `
  --session-dir "$env:TEMP\henke-blindfold\qt-run-1" `
  --forbidden-root "<your-app-path>" `
  --json

# Tkinter offscreen
blindfold session start `
  --driver qt `
  --toolkit tkinter `
  --target "<your-app-path>\tk_app.py" `
  --viewport win125 `
  --session-dir "$env:TEMP\henke-blindfold\tk-run-1" `
  --json
```

### 6. Native Win32 `.exe` — C++, Rust (`egui` / `iced`), WPF, WinForms (`--driver win32`)

`Win32HwndDriver` + `scripts/win32_bridge.py` capture full hardware-accelerated client pixels via `PrintWindow(PW_RENDERFULLCONTENT=2)` and inject mouse/keyboard events via `PostMessageW` + `SetWindowPos(SWP_NOACTIVATE)`—without stealing window focus or moving the cursor:

```powershell
# Launch a native executable directly
blindfold session start `
  --driver win32 `
  --target "C:\path\to\YourNativeApp.exe" `
  --viewport win150 `
  --session-dir "$env:TEMP\henke-blindfold\win32-run-1" `
  --json

# Or attach to an already-running window by title / process name
blindfold session start `
  --driver win32 `
  --target "Your App Window" `
  --title-contains "Your App" `
  --process-name "YourNativeApp.exe" `
  --session-dir "$env:TEMP\henke-blindfold\win32-attach-1" `
  --json
```

---

## The 4 Anti-Cheat Jail Traps

Every blindfold session enforces four interlocking cryptographic and structural traps in `src/jail/`:

| Trap | Class | What It Blocks | Error Code |
|---|---|---|---|
| **1. Clean-Room & Sanitizer** | `ZeroRepoJail` | Blocks `--session-dir` inside any repository or `--forbidden-root`; strips forbidden keys (`dom`, `html`, `css`, `xpath`, `aria`, `selector`, `console`, `sourcePath`) from all IPC responses; renders coordinate rulers directly onto PNG borders. | `ERR_REPO_JAIL_VIOLATION` |
| **2. Single-Use Frame Tokens** | `FrameTokenAuthority` | Issues 256-bit HMAC-SHA256 signed `bf1` tokens on `squint`, `look`, and `focus`. Every `act` burns the token atomically—replaying or forging a token is impossible. | `ERR_FRAME_TOKEN_BURNED` / `ERR_FRAME_TOKEN_INVALID` |
| **3. Pre-Action Commitments** | `CommitmentLedger` | Rejects any action unless preceded by a sealed hypothesis (`--thought >= 10 chars`, `--target-desc >= 4 chars`, `--expectation >= 6 chars`, `--find-difficulty 1..5`), chained into an immutable SHA-256 `session-ledger.jsonl`. | `ERR_COMMITMENT_INCOMPLETE` / `ERR_LEDGER_TAMPERED` |
| **4. Pixel Diff & Loop Trap** | `PixelDiffAndLoopDetector` | Computes exact before/after RGBA pixel deltas (`<= 6` channel noise threshold) and 64-bit `dHash`. Flags clicks with `< 0.05%` changed pixels as `DEAD_CLICK_DETECTED` and `>= 3` low-change clicks within a `48px` radius (or `A <-> B` dHash oscillation `<= 3` Hamming distance) as `UX_TRAP_LOOP_DETECTED`. | `DEAD_CLICK_DETECTED` / `UX_TRAP_LOOP_DETECTED` |

---

## Biological 0.5s Squint Saliency, Ocular Scan Tax & Button Camouflage

### 1. Biological 0.5s Squint Engine (`SquintGate`)

When `--strict-squint` is active (default), calling `session look` or `session focus` on a new screen state before `session squint` fails with `ERR_SQUINT_REQUIRED_FIRST`.
`BiologicalSquintEngine` models human peripheral foveal blur (`Gaussian` blur + Difference-of-Gaussians across CIELAB luminance `L*` and chrominance `a* / b*`) to extract Top-K saliency peaks. If a primary CTA fails to land in the Top-3 saliency peaks, it emits `PRIMARY_CTA_LOST_IN_SQUINT`.

### 2. Quadrant Ocular Scan Tax (`QuadrantScanTracker`)

Forces realistic visual search costs instead of instant omniscient coordinate guessing:

- **Overview base fixation:** `0.4s`
- **Canonical quadrant inspection costs:**
  - `top-bar`: `0.8s`
  - `center-stage`: `0.8s`
  - `left-rail`: `1.1s`
  - `right-inspector`: `1.1s`
  - `bottom-dock`: `1.4s`
- **Repeated quadrant switch penalty:** `+0.9s` per extra quadrant inspected during the same target search
- **Classification thresholds:**
  - `INSTANT`: `< 1.6s`
  - `SEARCHED`: `1.6s – 4.0s`
  - `BURIED`: `> 4.0s`

### 3. Button Camouflage Scorer (`0–100`)

Evaluates any clicked or audited control from pure pixels across 4 weighted dimensions (`0.30 * contrastScore + 0.30 * herdScore + 0.22 * fittsScore + 0.18 * semanticScore`):

- **Verdicts:** `STANDOUT` (`>= 75`), `MODERATE` (`45–74`), `CAMOUFLAGED` (`< 45`)
- **Diagnostic Flags:**
  - `LOW_FIGURE_GROUND_CONTRAST` (WCAG luminance ratio + CIELAB $\Delta E_{76}$ + chroma popout)
  - `SIBLING_HERD_CAMOUFLAGE` (visually identical neighbor buttons within $\Delta E \le 14$)
  - `TINY_FITTS_TARGET` (Shannon Index of Difficulty & min dimension `< 24px` / `< 36px` target)
  - `MUTE_ICON_ONLY_CONTROL`, `DEV_JARGON_LABEL`, `CRYPTIC_LABEL`

---

## The 6 Spacing Physics Laws & Windows Multi-DPI Presets

`SpacingPhysicsEngine` runs in pure-CV pixel segmentation mode on `--image` and hybrid geometry mode on post-session `--url` audits across all 4 Windows DPI presets (`desktop1080p`, `win125`, `laptop768p`, `win150`). Layouts must score `>= 85/100` without relaxing any law:

| Law | Violation Code(s) | Physical Threshold |
|---|---|---|
| **Law 1: Chrome-to-Canvas Budget** | `LAW1_CHROME_OVER_BUDGET` | Fixed chrome `<= 40%` of viewport; active working stage `>= 60%`. |
| **Law 2: 4px Rhythm & Gestalt** | `LAW2_OFF_4PX_GRID`, `LAW2_INTERNAL_PADDING_CRAMPED`, `LAW2_GESTALT_RATIO_BROKEN` | Snap to `4px` multiples; internal padding `padX >= 8px`, `padY >= 6px`; Gestalt ratio `externalGap >= 2 * internalPadding`. |
| **Law 3: Fitts Targets & Danger Airlock** | `LAW3_TARGET_TOO_SMALL`, `LAW3_CLICKABLES_TOO_CLOSE`, `LAW3_DANGER_AIRLOCK_VIOLATION` | Min target height `>= 32px` (`>= 28px` in `--density dense`); adjacent clickable gap `>= 8px`; destructive action airlock `>= 16px`. |
| **Law 4: Crowding vs Dead-Space Void** | `LAW4_CROWDING_OVERLAP`, `LAW4_ASYMMETRIC_DEAD_SPACE` | `0px` unintended overlap between siblings; no unilateral empty void `> 40%` of stage. |
| **Law 5: Text Integrity & Zero Raw Enums** | `LAW5_MUTILATED_TRUNCATION`, `LAW5_GARBLED_GLYPH`, `LAW5_RAW_ENUM_EXPOSED`, `LAW5_VISUAL_TEXT_CLIPPING` | No mutilated `<10`-char ellipsis truncation, garbled glyphs, CSS clipping, or exposed `UPPER_SNAKE_CASE` / `undefined` / `NaN`. |
| **Law 6: Floating Layer Clamping** | `LAW6_FLOATING_EDGE_CLIPPED`, `LAW6_MODAL_MISSING_SCROLL_768P`, `LAW6_CLOSE_BUTTON_OBSCURED` | Popovers/modals keep `>= 12px` clearance from all edges, scroll cleanly at `768p`/`720p`, and keep close buttons unobstructed. |

---

## The 100-App Muscle Memory Atlas & 8 Showcase Blueprints

Built into `src/bench/blueprints/`, **v0.2.0** expands the Atlas to **126 JSON anatomical blueprints** (`100` workbench + `8` showcase + `12` `daw-and-analog-hardware` + `6` `apple-tactile-popups-and-context`) and **procedural wireframe SVGs** (`src/bench/wireframes/`)—zero proprietary screenshots are shipped in git.

### 10 Workbench Archetypes (100 Apps)

| Archetype ID | Domain | Representative Champions in Atlas |
|---|---|---|
| `daw-audio` | DAW & Audio Production | **Logic Pro**, **FL Studio**, Ableton Live, Pro Tools, Cubase, Reaper, Bitwig Studio, Studio One, Audacity, Adobe Audition |
| `video-nle-vfx` | Video NLE & VFX | **Final Cut Pro**, **CapCut Desktop**, DaVinci Resolve, Adobe Premiere Pro, Adobe After Effects, Apple Motion, Apple Compressor, Vegas Pro, ScreenFlow, HandBrake |
| `ide-ai-dev` | IDE & AI Developer Tools | **Xcode & Instruments**, Visual Studio Code, Cursor, Windsurf, IntelliJ IDEA, Sublime Text, Warp, Windows Terminal, DBeaver, Postman |
| `design-3d-visual` | Design, 3D & Visual Canvas | **Figma**, **Blender**, Adobe Photoshop, Adobe Illustrator, Adobe Lightroom, Affinity Designer, Canva Desktop, Krita, Miro, Spline |
| `productivity-apple-hig` | Productivity & Apple HIG | **Linear**, Notion, Obsidian, Craft, Keynote, Raycast, Spotlight, Todoist, 1Password, Bitwarden |
| `communication-community` | Communication & Community | Slack, Discord, Microsoft Teams, Zoom, Loom, Telegram Desktop, WhatsApp Desktop, Signal Desktop, Crisp, Mozilla Thunderbird |
| `browsers-research` | Browsers & Research | Arc Browser, Google Chrome, Microsoft Edge, Mozilla Firefox, Brave, Vivaldi, Zen Browser, SigmaOS, Everything, WizTree |
| `stores-launchers-streaming` | Stores, Launchers & Streaming | Steam, Epic Games Launcher, GOG Galaxy, itch.io Desktop, Spotify Desktop, Apple Music & TV Desktop, Plex Desktop, VLC Media Player, OBS Studio, Twitch Studio |
| `monitoring-finance-dashboards` | Monitoring & Finance | Grafana, Vercel Dashboard, Cloudflare Dashboard, Stripe Dashboard, Supabase Studio, TradingView Desktop, Docker Desktop, Task Manager (Win11), Process Explorer, GitHub Desktop |
| `creative-utilities-nocode` | AI Runners, Utilities & No-Code | ComfyUI, LM Studio, Ollama / OpenWebUI, n8n, Make, Zapier, CleanShot / Snagit, ShareX, Microsoft PowerToys |

### 4 Showcase Archetypes (8 Showcase Blueprints)

Curated layout anatomy inspired by leading editorial and motion design galleries (**`motionsites.ai`**, **`darkmodedesign`**, **`godly.website`**, **`land-book`**):

- `showcase-kinetic-hero`: `kinetic-dark-saas-hero`, `creative-studio-showreel`
- `showcase-editorial-dark`: `editorial-dark-showcase`, `ai-launch-manifesto`
- `showcase-product-bento`: `split-interactive-demo`, `architectural-bento-showcase`
- `showcase-developer-docs`: `developer-docs-landing`, `high-contrast-pricing-showcase`

### `daw-and-analog-hardware` (12 Blueprints) & `apple-tactile-popups-and-context` (6 Blueprints)

- **`daw-and-analog-hardware` (12):** `fl-studio-piano-roll-rack`, `logic-pro-single-window`, `pro-tools-mix-edit-bridge`, `ableton-live-session-rack`, `ssl-4000-eg-channel-strip`, `uad-1176-fet-limiter`, `uad-teletronix-la2a`, `uad-api-vision-strip`, `rupert-neve-5088-shelford`, `waves-ssl-cla-hybrid`, `softube-console-1-strip`, `fabfilter-pro-q-pro-c`.
- **`apple-tactile-popups-and-context` (6):** `macos-hig-3tier-context-menu`, `apple-cherry-pick-decision-popup`, `apple-instant-bypass-ab-compare`, `apple-ghost-coachmark-spotlight`, `apple-radial-flick-marking-menu`, `apple-one-click-autorescue-traffic-light`.
- **Jakob Profiles:** `--profile workstation-daw` and `--profile capcut-apple-daw-hybrid` enforce persistent top/bottom master bridges, docked bay ergonomics, and non-starved workstation stages.

### Workstation Bay Density, 40%-Analog Craft & Tactile Co-Director Engines (`v0.2.0`)

- **`WorkstationBayDensityEngine`:** Enforces `>= 90%` inter-bridge docked bay occupancy, crisp `1px–2px` bay dividers, and blocks SaaS web padding inflation (`WEB_CENTERED_CONTAINER_WASTE`, `WEB_PADDING_INFLATION`: `<= 32px` padding, `<= 28px` heading, `<= 12px` structural radius, `<= 24px` shadow blur).
- **`AnalogDigitalCraftAuditor`:** Audits anodized plates (`L*` ~14–24) vs darker recessed wells (`deltaL >= 3.0`) + `1px` top specular bevel, Pro Tools/FL Studio `1%–5%` emissive LED pixel budget inside dark housings (blocking `DEAD_TELEMETRY` & `RGB_GAMER_POLLUTION`), Top & Bottom Master Telemetry Bridges, `tabular-nums`, and thin dark scrollbars (`presets/workstation-analog-40.css` & `presets/workstation-analog-40.qss`).
- **Tactile Driver Actions (`0 px` Cursor Hijack):** `right-click`, `flick-right` (`< 250ms`, `24px`, `up|right|down|left`), and momentary `hold-ab` across all 4 drivers (`web`, `cdp`, `qt`, `win32`).
- **`TactileContextAndPopupAuditor`:** Verifies `< 60ms` 3-tier right-click context menus (`>= 12px` edge margin), `ZERO_AI_WALL_OF_TEXT_LAW`, Apple *Cherry-Pick* 10 weighted score bars + checkboxes + `Aplicar Selecionados`/`Aceitar Tudo`/`Manter Original` + `Hold A/B` + `Space/Enter/Esc`, preventive traffic-light `🟢/🟡/🔴` + 1-click Auto-Rescue (zero `RAW_TECH_ERROR_EXPOSED`), Ghost Coachmarks (`"Mostrar na Mão"`), and the Principled Co-Director rubric (blocking `PASSIVE_PUPPY_AI_DETECTED`).

### Jakob's Law Violation Codes & DMCA-Safe Collector

`blindfold bench compare` checks screenshots against archetype consensus and flags:
`JAKOB_CTA_QUADRANT_MISMATCH`, `JAKOB_CHROME_BUDGET_EXCEEDS_ARCHETYPE`, `JAKOB_INSPECTOR_SIDE_INVERTED`, `JAKOB_WINDOWS_DPI_DRAWER_STARVATION`, `JAKOB_QUICK_COMMAND_MISSING`, and `JAKOB_ANTI_PATTERN_WARNING`.

To capture fresh local visual references on demand, run `blindfold bench collect`. Captures are written exclusively to `.blindfold-cache/references/` (gitignored) and compiled locally into normalized JSON anatomical blueprints without ever committing third-party raster images.

---

## Installing & Using the 7 Agent Skills (`skills/`)

The `skills/` directory ships **7** portable `SKILL.md` skills covering **pre-coding layout design**, **workstation analog craft**, **tactile popups/Co-Director**, and **post-build blind verification**:

| Phase | Skill Slug | Purpose |
|---|---|---|
| **Pre-Coding** | `ui-blueprint-architect` | Queries the 126-Blueprint Atlas *before* writing UI code to lock chrome/stage budgets, 4px rhythm, Gestalt ratios, danger airlocks, Windows `125%`/`150%` DPI drawer collapse, and Top-3 squint CTA saliency. |
| **Post-Build 1** | `blindfold-walk` | Enforces the full zero-DOM interactive session loop (`start -> squint -> look -> focus -> act -> finish -> report`), including `right-click`, `flick-right`, and `hold-ab`. |
| **Post-Build 2** | `human-eye-findability` | Runs `audit-findability` and `session squint|focus` to measure 0.5s peripheral popout and button camouflage (`0–100`). |
| **Post-Build 3** | `spacing-physics` | Audits all 6 Spacing Physics Laws across `desktop1080p`, `win125`, `laptop768p`, and `win150`. |
| **Post-Build 4** | `atlas-jakob-bench` | Benchmarks screenshots against the 126 Atlas blueprints (`default`, `workstation-daw`, `capcut-apple-daw-hybrid`) and emits champion wireframe SVG comparisons. |
| **Workstation 5** | `desktop-workstation-craft` | Enforces `>= 90%` docked bay partitioning, `1px–2px` dividers, 40%-analog recessed wells + 1px bevels, `1%–5%` LED budget, `tabular-nums`, and `presets/workstation-analog-40.css/.qss`. |
| **Tactile AI 6** | `tactile-context-and-codirector` | Audits 3-tier `< 60ms` right-click menus, `24px < 250ms` radial flicks, Apple Cherry-Pick 10-bar sheets + `Hold A/B`, 1-click Auto-Rescue traffic lights, Ghost Coachmarks, and Principled Co-Director pushback. |

### Install Across AI Coding Agents (PowerShell)

First run `npx blindfold init --dir <your-project>` to print the exact installed `skills/` directory path, then copy or symlink the 7 skill folders into your preferred agent's skill directory:

- **Antigravity:**
  ```powershell
  Copy-Item -Recurse -Force ".\skills\*" "$env:USERPROFILE\.gemini\config\skills\"
  ```
- **Claude Code:**
  ```powershell
  Copy-Item -Recurse -Force ".\skills\*" "$env:USERPROFILE\.claude\skills\"
  ```
- **OpenCode:**
  ```powershell
  Copy-Item -Recurse -Force ".\skills\*" "$env:USERPROFILE\.config\opencode\skills\"
  ```
- **Cursor (Project Rules / Skills):**
  ```powershell
  New-Item -ItemType Directory -Force "<your-project>\.cursor\skills" | Out-Null
  Copy-Item -Recurse -Force ".\skills\*" "<your-project>\.cursor\skills\"
  ```
- **Codex:**
  ```powershell
  Copy-Item -Recurse -Force ".\skills\*" "$env:USERPROFILE\.codex\skills\"
  ```

---

## Complete CLI Reference

All commands support `--json` for machine-readable output.

### `blindfold init`
Write `.blindfold.json` template and print skill locations.
- `--dir <path>` — Target directory (defaults to current working directory)
- `--force` — Overwrite existing `.blindfold.json`
- `--json` — Emit JSON output

### `blindfold session start`
Start a clean-room blindfolded daemon.
- `--driver <web|cdp|qt|win32>` — Target driver (default: `web`)
- `--target <url|exe|script|title>` — Required target URL, script, executable path, or window title
- `--viewport <spec>` — `desktop1080p` (`1920x1080`), `win125` (`1536x864`), `laptop768p` (`1366x768`), `win150` (`1280x720`), or `WxH[@DPI]`
- `--session-dir <dir>` — Clean-room output folder (recommended: `"$env:TEMP\henke-blindfold\<session>"`)
- `--forbidden-root <path>` — Repeatable repository root blocked from clean-room writes
- `--strict-squint` / `--no-strict-squint` — Require `session squint` before `look`/`focus` on new screens (default: strict enabled)
- `--headed` — Launch browser headed (default: headless)
- `--title-contains <text>` — Window title substring filter (`win32`)
- `--process-name <exe>` — Process executable filter (`win32`)
- `--cdp-port <port>` — CDP debugging port (`cdp`)
- `--toolkit <pyside6|pyqt6|tkinter>` — Python UI toolkit (`qt`)
- `--json` — Emit JSON output

### `blindfold session squint`
Run 0.5s biological squint blur + DoG/CIELAB saliency, unlock `SquintGate`, and issue a single-use `frameToken`.
- `--session-dir <dir>` *(required)*
- `--json`

### `blindfold session look`
Capture a coordinate-ruled full viewport PNG and issue a single-use `frameToken`.
- `--session-dir <dir>` *(required)*
- `--json`

### `blindfold session focus`
Crop an HD quadrant (`top-bar`, `left-rail`, `center-stage`, `right-inspector`, `bottom-dock`), charge ocular scan tax, and issue a single-use `frameToken`.
- `--session-dir <dir>` *(required)*
- `--quadrant <top-bar|left-rail|center-stage|right-inspector|bottom-dock>` *(required)*
- `--target-label <label>` — Target description for scan-tax logging
- `--json`

### `blindfold session act`
Burn `frameToken`, seal SHA-256 pre-action commitment, dispatch zero-hijack input, and detect dead clicks or UX trap loops.
- `--session-dir <dir>` *(required)*
- `--token <frameToken>` *(required)*
- `--action <click|dblclick|right-click|flick-right|hold-ab|drag|type|key|scroll>` *(required)*
- `--dir <up|right|down|left>` — Radial flick direction (`flick-right`)
- `--distance <px>` — Radial flick distance in px (`flick-right`, default `24`)
- `--duration-ms <ms>` — Gesture or momentary hold duration (`flick-right` `<250ms` / `hold-ab`)
- `--thought <text>` *(required, >= 10 chars)*
- `--target-desc <text>` *(required, >= 4 chars)*
- `--expectation <text>` *(required, >= 6 chars)*
- `--find-difficulty <1..5>` *(required integer `1..5`)*
- `--x <n>`, `--y <n>` — Pointer coordinates
- `--to-x <n>`, `--to-y <n>` — Drag destination coordinates
- `--delta-x <n>`, `--delta-y <n>` — Scroll deltas
- `--text <string>` — Text to type (`type`)
- `--key <keyname>` — Key press (`key`)
- `--modifiers <Alt,Control,Meta,Shift>` — Comma-separated modifier keys
- `--label <text>` — Visible control label for camouflage & semantic scoring
- `--json`

### `blindfold session finish`
Close session, run post-session multi-DPI 6-Law audit + Jakob comparison, and verify the SHA-256 `CommitmentLedger`.
- `--session-dir <dir>` *(required)*
- `--archetype <archetypeId>` — Hint archetype for Jakob comparison
- `--mode <workbench|showcase>` — App mode hint
- `--density <standard|dense>` — Spacing target density mode
- `--skip-post-audit` — Skip post-session multi-DPI & Jakob audit
- `--json`

### `blindfold audit-spacing`
Audit the 6 Physical Spacing Laws across Windows DPI presets (`--url`) or a single screenshot (`--image`).
- `--url <url>` or `--image <png>` *(one required)*
- `--presets <list>` — Comma-separated viewports/presets (default: `desktop1080p,win125,laptop768p,win150`)
- `--density <standard|dense>` — Standard (`32px` targets) or dense workstation (`28px` targets)
- `--out <dir>` — Write `spacing-audit.json` and PNG heatmap overlays
- `--json`

### `blindfold audit-findability`
Run 0.5s biological squint + Button Camouflage scoring on a live URL or PNG screenshot.
- `--url <url>` or `--image <png>` *(one required)*
- `--viewport <spec>` — Viewport for `--url` capture
- `--x <n>`, `--y <n>` — Target coordinates (defaults to Top-1 squint peak)
- `--label <text>` — Control label text
- `--icon-only` — Flag control as icon-only
- `--out <dir>` — Write `findability-audit.json`, `findability-heatmap.png`, and `squint-blur.png`
- `--json`

### `blindfold audit-workstation`
Run the unified v0.2.0 workstation pipeline (`SpacingPhysicsEngine` + `WorkstationBayDensityEngine` + `AnalogDigitalCraftAuditor` + `TactileContextAndPopupAuditor` + `JakobLawComparator`) on a live URL across all 4 Windows DPI presets or a static PNG.
- `<target>` or `--url <url>` / `--image <png>` *(one required)*
- `--profile <workstation-daw|capcut-apple-daw-hybrid|default>` — Jakob audit profile (default: `capcut-apple-daw-hybrid`)
- `--presets <list>` — Windows DPI presets (default: `desktop1080p,win125,laptop768p,win150`)
- `--density <standard|dense>` — Target height policy (default: `dense`)
- `--out <dir>` — Write `workstation-audit.json` and offline standalone `workstation-audit.html`
- `--json`

### `blindfold bench list`
List the 126 blueprints in the Atlas (`100` workbench + `8` showcase + `12` `daw-and-analog-hardware` + `6` `apple-tactile-popups-and-context`).
- `--summary` — Print archetype consensus summary
- `--mode <workbench|showcase|daw-and-analog-hardware|apple-tactile-popups-and-context>` — Filter by mode
- `--archetype <archetypeId>` — Filter by archetype
- `--query <text>` — Keyword search
- `--json`

### `blindfold bench compare`
Compare a PNG screenshot against Jakob's Law archetype consensus.
- `--image <png>` *(required)*
- `--mode <workbench|showcase|daw-and-analog-hardware|apple-tactile-popups-and-context>`
- `--profile <default|workstation-daw|capcut-apple-daw-hybrid>`
- `--archetype <archetypeId>`
- `--keywords <k1,k2,...>`
- `--cta-box <x,y,width,height>`
- `--inspector <left|right|bottom|none>`
- `--dpi <percent>`
- `--no-quick-search`
- `--json`

### `blindfold bench collect`
Capture live Playwright reference screenshots into `.blindfold-cache/references/` (gitignored) and compile local JSON blueprints.
- `--sample <n>` — Random sample count
- `--limit <n>` — Max targets
- `--shots <n>` — Shots per target
- `--out <dir>` — Output directory (defaults to `.blindfold-cache/references`)
- `--mode <workbench|showcase>`
- `--archetype <archetypeId>`
- `--json`

### `blindfold report`
Generate standalone offline HTML5 reports (`findability-heatmap.html` and `cognitive-film.html`) with embedded base64 PNGs and inline SVGs (zero external CDNs).
- `--session-dir <dir>` *(required)*
- `--out <dir>` — Output folder (defaults to `BLINDFOLD_REPORT_DIR` or `--session-dir`)
- `--archetype <archetypeId>`
- `--mode <workbench|showcase>`
- `--json`

### `blindfold doctor`
Check Node.js `>= 20`, platform, writable clean-room temp directory, `pngjs`/`sharp`, Python runtime, Chromium/Chrome/Edge availability, and the Win32 DPI cursor bridge.
- `--json`

---

## Calibration Lab Anti-Theater Verification

To prove the engine detects real UX defects rather than rubber-stamping layouts, `test/calibration-lab/` pits two local apps against the full CLI pipeline (`test/stage6-calibration.test.ts`):

| App Fixture | Verified Measured Result |
|---|---|
| **`flawed-app.html`** *(Deliberately broken NLE studio)* | Composite score `<= 45/100`; camouflaged `"Publish"` CTA scores `<= 35/100` (`CAMOUFLAGED`, `SIBLING_HERD_CAMOUFLAGE`); `"Apply Filter"` triggers `DEAD_CLICK_DETECTED`; `"Switch Page"` triggers `UX_TRAP_LOOP_DETECTED`; post-session audit catches all 7 planted spacing defects (`LAW1_CHROME_OVER_BUDGET`, `LAW3_DANGER_AIRLOCK_VIOLATION`, `LAW4_CROWDING_OVERLAP`, `LAW4_ASYMMETRIC_DEAD_SPACE`, `LAW5_MUTILATED_TRUNCATION`, `LAW5_RAW_ENUM_EXPOSED`, `LAW6_FLOATING_EDGE_CLIPPED`); `GetCursorPos()` delta `=== 0 px`. |
| **`golden-app.html`** *(Calibrated NLE studio)* | Composite score `>= 85/100`; multi-DPI 6-Law spacing score `>= 95/100` (`0` violations across `1080p`, `125%`, and `768p`); primary `"Export"` CTA lands in Top-3 squint peaks and scores `>= 88/100` (`STANDOUT`); `0` dead clicks, `0` UX trap loops, SHA-256 `CommitmentLedger` verified, `GetCursorPos()` delta `=== 0 px`. |

---

## Privacy, DMCA & Security Policy

- **Zero Telemetry / 100% Local Offline Execution:** All vision analysis, SHA-256 ledgers, and HTML5 reports execute locally with zero outbound analytics.
- **DMCA-Safe Atlas Design:** The repository ships **only** normalized JSON spatial blueprints and procedural SVG wireframes. Third-party reference screenshots captured via `blindfold bench collect` live exclusively inside `.blindfold-cache/` (gitignored) and are never tracked or redistributed.
- **Automated Pre-Publish Security Gate:** Run `npm run security-check` (`scripts/prepublish-security-check.mjs`) before every commit or release. It inspects 100% of publishable git files and blocks:
  1. Local OS usernames or local workstation/home paths
  2. Tracked `.env*`, `*.pem`, `*.key`, private keys, GitHub/AWS/API tokens
  3. Any tracked raster screenshots (`.png`, `.jpg`, `.jpeg`, `.webp`, `.bmp`, `.gif`)
  4. Repository payloads `>= 10 MB`

```powershell
npm run typecheck
npm run build
npm run security-check
npm test
```

---

## Proprietary Free-Use License & Attribution

**Copyright (c) 2026 Erick Henke. All rights reserved.**  
Distributed under the **Henke Blindfolded UI/UX Proprietary Free-Use License** ([`LICENSE`](./LICENSE)):

- **100% Free to Use in Your Projects:** Developers, students, teams, and companies may download, install, study, and run Henke Blindfolded UI/UX and all **7 Agent Skills** locally free of charge in their own personal or commercial projects without contaminating their own project code.
- **Mandatory Attribution:** Keep [`LICENSE`](./LICENSE), all `Copyright (c) 2026 Erick Henke` notices, and the `license` YAML frontmatter in every `SKILL.md` intact, and credit **Erick Henke** with the official repository URL (`https://github.com/erickhenke2-eng/Henke_Blindfolded-UI-UX`) in any public reference, demo, or study fork.
- **Strict No-Sale, No-SaaS & No-Bundling:** Selling, reselling, renting, sublicensing, bundling inside paid courses/packs/templates/marketplaces, offering as a hosted commercial API/SaaS, or embedding/redistributing the CLI, engines, blueprints, presets, or `SKILL.md` files inside third-party AI harnesses, agents, IDEs, plugins, or distributed products (free or paid) is strictly prohibited without prior written permission from **Erick Henke**.
- **Third-Party Open-Source Notices:** Upstream open-source licenses of npm dependencies remain fully preserved (`playwright`, `sharp`, `typescript` under Apache-2.0; `pngjs`, `ws`, `vitest` under MIT). See [`LICENSE`](./LICENSE) for complete PT-BR and English terms.

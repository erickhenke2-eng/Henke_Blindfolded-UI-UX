# Henke Blindfolded UI/UX

> **Runtime anti-trapaça, zero-DOM e sem sequestro do mouse para verificação real de UI/UX + Atlas Anatômico de 100 Apps para agentes de IA no Windows 10/11 x64.**

[![Plataforma](https://img.shields.io/badge/Plataforma-Windows%2010%2F11%20x64-0078D4?style=flat-square)](https://github.com/erickhenke2-eng/Henke_Blindfolded-UI-UX)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-339933?style=flat-square)](https://nodejs.org/)
[![Versão](https://img.shields.io/badge/Vers%C3%A3o-v0.2.0-38BDF8?style=flat-square)](https://github.com/erickhenke2-eng/Henke_Blindfolded-UI-UX)
[![Licença: Proprietary Free-Use](https://img.shields.io/badge/Licen%C3%A7a-Proprietary%20Free--Use-1E293B?style=flat-square)](./LICENSE)
[![Atlas](https://img.shields.io/badge/Atlas%20Anat%C3%B4mico-126%20Blueprints-F97316?style=flat-square)](#o-atlas-de-memória-muscular-de-100-apps--8-blueprints-de-showcase)
[![Skills](https://img.shields.io/badge/Agent%20Skills-7%20SKILL.md-8B5CF6?style=flat-square)](#instalação-e-uso-das-7-agent-skills-skills)
[![Cursor Hijack](https://img.shields.io/badge/Sequestro%20do%20Mouse-0%20px%20(GetCursorPos)-10B981?style=flat-square)](#guia-rápido-windows-todas-as-6-stacks-de-aplicações)

**[Read in English (README.md)](./README.md)**

---

## Por Que Verificação "De Olhos Vendados" (Blindfolded)?

Testes tradicionais de UI feitos por IA trapaceiam — não por má-fé, mas por construção. Quando um agente consegue ler o código HTML/React/Qt, inspecionar seletores `data-testid`, consultar o DOM ou calcular contraste direto dos tokens CSS, ele confirma **o que o código afirma**, e não **o que um usuário humano vê e sente na primeira visita**.

O **Henke Blindfolded UI/UX** coloca o agente de IA dentro de uma câmara sensorial isolada (clean-room):

- **Zero DOM / Zero Código-Fonte / Zero Seletores:** O agente enxerga **apenas** capturas PNG com régua de coordenadas e telemetria de visão biológica.
- **Blindagem Criptográfica Anti-Trapaça:** Tokens `frameToken` HMAC-SHA256 de uso único, um `SquintGate` que obriga o "olhar semicerrado" de 0,5s antes de inspecionar a tela em alta definição, e um `CommitmentLedger` encadeado por SHA-256 que sela a hipótese do agente *antes* de cada clique.
- **0 px de Sequestro Físico do Mouse:** No Windows 10/11 x64, toda captura (`PrintWindow` / CDP / Qt offscreen) e todo input (`PostMessageW` / CDP `Input.dispatch*` / `QApplication.sendEvent`) acontecem em segundo plano ou offscreen sem encostar no cursor físico do usuário (`GetCursorPos()` verificado em **`0 px`** de deslocamento).
- **Física Real Multi-DPI do Windows:** Audita cada tela nas escalas `100% (1920x1080)`, `125% (1536x864)`, `1366x768` e `150% (1280x720)` com consciência Per-Monitor V2.

---

## Arquitetura

### Fluxo do Sistema (Mermaid)

```mermaid
flowchart TD
    J["4 Armadilhas Anti-Trapaça<br/>(ZeroRepoJail, FrameTokenAuthority,<br/>CommitmentLedger, PixelDiffAndLoopDetector)"]
    D["4 Drivers Windows<br/>(web, cdp, qt, win32)<br/>Guarda 0px do Cursor Físico"]
    V["Visão Biológica Humana<br/>(Squint 0.5s DoG/CIELAB, Taxa Ocular,<br/>Pontuador de Camuflagem 0-100)"]
    S["6 Leis Físicas de Espaçamento + Workstation Craft<br/>(Multi-DPI Windows: 100%, 125%, 768p, 150%)"]
    T["Contexto Tátil, Cherry-Pick & Co-Diretor<br/>(right-click, flick-right, hold-ab, folha 10 barras)"]
    A["Atlas de 126 Blueprints (Lei de Jakob)<br/>(100 Workbench + 8 Showcases + 12 DAW/Analógico + 6 Apple Tátil)"]
    R["Relatórios HTML5 Offline<br/>(findability-heatmap.html, cognitive-film.html,<br/>workstation-audit.html)"]

    J --> D
    D --> V
    V --> S
    S --> T
    T --> A
    A --> R
```

### Fluxo Compacto em ASCII

```text
+-------------------------------------------------------------------------+
| 1. 4 Armadilhas Anti-Trapaça (Jail Traps)                               |
|    ZeroRepoJail -> FrameTokenAuthority -> CommitmentLedger -> PixelDiff |
+-----------------------------------+-------------------------------------+
                                    v
+-------------------------------------------------------------------------+
| 2. 4 Drivers Windows (Regra de Ouro: GetCursorPos() === 0 px)           |
|    web (Playwright) | cdp (Electron/Tauri/pywebview) | qt | win32 HWND  |
+-----------------------------------+-------------------------------------+
                                    v
+-------------------------------------------------------------------------+
| 3. Visão Biológica do Olho Humano                                       |
|    Squint 0.5s -> Taxa de Varredura Ocular -> Camuflagem de Botão (0-100)|
+-----------------------------------+-------------------------------------+
                                    v
+-------------------------------------------------------------------------+
| 4. 6 Leis Físicas de Espaçamento (1080p | 1536@125% | 768p | 1280@150%) |
+-----------------------------------+-------------------------------------+
                                    v
+-------------------------------------------------------------------------+
| 5. Atlas de Memória Muscular (126 Blueprints + DAW/Analógico + Tátil)    |
+-----------------------------------+-------------------------------------+
                                    v
+-------------------------------------------------------------------------+
| 6. Relatórios HTML5 Offline (Zero CDN, PNG Base64 + SVG + SHA-256)      |
+-------------------------------------------------------------------------+
```

---

## Guia Rápido Windows (Todas as 6 Stacks de Aplicações)

### Pré-requisitos e Instalação

- **Sistema:** Windows 10 / Windows 11 (x64) como alvo principal (os motores Web e Qt também rodam em macOS/Linux)
- **Runtime:** Node.js `>= 20.0.0`
- **Python (para drivers `win32` e `qt`):** Python `3.10+` (`python` ou `py -3`)

```powershell
git clone https://github.com/erickhenke2-eng/Henke_Blindfolded-UI-UX.git
cd Henke_Blindfolded-UI-UX
npm install
npm run build

# Verifica Node.js, sharp/pngjs, Python, Chromium/Edge e a ponte Win32 DPI/cursor
npx blindfold doctor

# Inicializa .blindfold.json e exibe os caminhos das Agent Skills no seu projeto
npx blindfold init --dir <caminho-do-seu-projeto>
```

### Regras de Ouro de DPI e Cursor no Windows

1. **Consciência de DPI Per-Monitor V2:** `scripts/win32_bridge.py` chama `SetProcessDpiAwarenessContext(PER_MONITOR_AWARE_V2)` (`-4`) na inicialização para que coordenadas de janela, `DWMWA_EXTENDED_FRAME_BOUNDS` e PNGs capturados nunca sofram distorção de virtualização de DPI.
2. **Matriz Padrão de Escala do Windows:** Todo layout é validado nos 4 presets reais:
   - `desktop1080p` — `1920x1080 @ 100%`
   - `win125` — `1536x864 @ 125%` (escala padrão de notebooks Windows 1080p)
   - `laptop768p` — `1366x768 @ 100%`
   - `win150` — `1280x720 @ 150%` (alta escala DPI / telas compactas)
3. **Regra de Ouro `GetCursorPos() === 0 px`:** O runtime **nunca** chama `SetCursorPos`, `mouse_event` ou `SendInput`. Antes e depois de cada ação, `WindowsCursorGuard` consulta `GetCursorPos()` via Win32 e comprova `deltaPx === 0` — você continua usando o mouse normalmente enquanto o agente testa em segundo plano.

### 1. Web / SaaS (`localhost` via `--driver web`)

Usa Playwright Chromium / Chrome / Microsoft Edge em modo headless com isolamento zero-DOM durante a sessão:

```powershell
blindfold session start `
  --driver web `
  --target http://127.0.0.1:4173 `
  --viewport win125 `
  --session-dir "$env:TEMP\henke-blindfold\web-run-1" `
  --forbidden-root "<caminho-do-seu-repo>" `
  --strict-squint `
  --json
```

### 2. Electron (`--driver cdp`)

Inicie o app Electron com depuração remota Chromium habilitada (ex.: `--remote-debugging-port=9222`) e conecte via driver CDP restrito (limitado exclusivamente a `Page.captureScreenshot`, `Page.navigate`, `Page.getLayoutMetrics`, `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent` e `Emulation.setDeviceMetricsOverride` — zero `DOM.*` ou `Runtime.evaluate`):

```powershell
blindfold session start `
  --driver cdp `
  --target http://127.0.0.1:9222 `
  --cdp-port 9222 `
  --viewport desktop1080p `
  --session-dir "$env:TEMP\henke-blindfold\electron-run-1" `
  --forbidden-root "<caminho-do-seu-repo>" `
  --json
```

### 3. Tauri v1 / v2 (`--driver cdp` + `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`)

No Windows, o Tauri utiliza Microsoft Edge WebView2. Exponha a porta CDP usando `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` sem alterar uma linha de código do app:

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9223"
Start-Process "C:\path\to\SeuAppTauri.exe"

blindfold session start `
  --driver cdp `
  --target http://127.0.0.1:9223 `
  --cdp-port 9223 `
  --viewport win150 `
  --session-dir "$env:TEMP\henke-blindfold\tauri-run-1" `
  --forbidden-root "<caminho-do-seu-repo>" `
  --json
```

### 4. `pywebview` (`--driver cdp` ou `--driver win32`)

O `pywebview` no Windows roda sobre Edge WebView2 por padrão, permitindo auditoria tanto por CDP quanto por HWND Win32 nativo:

```powershell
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

`scripts/qt_blind_harness.py` força automaticamente `QT_QPA_PLATFORM=offscreen` para `pyside6` / `pyqt6` (captura via `QWidget.grab()` e disparo por `QApplication.sendEvent`), e utiliza captura offscreen `PrintWindow` com Per-Monitor V2 + eventos direcionados a widgets no `tkinter`:

```powershell
# PySide6 ou PyQt6 offscreen
blindfold session start `
  --driver qt `
  --toolkit pyside6 `
  --target "<caminho-do-seu-app>\main.py" `
  --viewport desktop1080p `
  --session-dir "$env:TEMP\henke-blindfold\qt-run-1" `
  --forbidden-root "<caminho-do-seu-app>" `
  --json

# Tkinter offscreen
blindfold session start `
  --driver qt `
  --toolkit tkinter `
  --target "<caminho-do-seu-app>\tk_app.py" `
  --viewport win125 `
  --session-dir "$env:TEMP\henke-blindfold\tk-run-1" `
  --json
```

### 6. Executáveis Win32 Nativos `.exe` — C++, Rust (`egui` / `iced`), WPF, WinForms (`--driver win32`)

`Win32HwndDriver` + `scripts/win32_bridge.py` capturam pixels reais da janela via `PrintWindow(PW_RENDERFULLCONTENT=2)` e enviam cliques/teclas via `PostMessageW` + `SetWindowPos(SWP_NOACTIVATE)` — sem roubar foco e sem mover o cursor físico:

```powershell
# Lançar um executável nativo diretamente
blindfold session start `
  --driver win32 `
  --target "C:\path\to\SeuAppNativo.exe" `
  --viewport win150 `
  --session-dir "$env:TEMP\henke-blindfold\win32-run-1" `
  --json

# Ou anexar a uma janela já aberta por título / processo
blindfold session start `
  --driver win32 `
  --target "Janela do App" `
  --title-contains "Seu App" `
  --process-name "SeuAppNativo.exe" `
  --session-dir "$env:TEMP\henke-blindfold\win32-attach-1" `
  --json
```

---

## As 4 Armadilhas Anti-Trapaça (Jail Traps)

Toda sessão blindfold aplica quatro travas criptográficas e estruturais em `src/jail/`:

| Armadilha | Classe | O Que Bloqueia | Código de Erro |
|---|---|---|---|
| **1. Clean-Room e Sanitizador** | `ZeroRepoJail` | Bloqueia `--session-dir` dentro de qualquer repositório ou `--forbidden-root`; remove chaves proibidas (`dom`, `html`, `css`, `xpath`, `aria`, `selector`, `console`, `sourcePath`) das respostas IPC; desenha réguas de coordenadas direto nas bordas do PNG. | `ERR_REPO_JAIL_VIOLATION` |
| **2. Tokens de Frame Únicos** | `FrameTokenAuthority` | Emite tokens `bf1` assinados com HMAC-SHA256 de 256 bits em `squint`, `look` e `focus`. Cada `act` consome e queima o token atomicamente — replay ou falsificação são bloqueados. | `ERR_FRAME_TOKEN_BURNED` / `ERR_FRAME_TOKEN_INVALID` |
| **3. Compromissos Pré-Ação** | `CommitmentLedger` | Rejeita qualquer ação sem hipótese selada antes do clique (`--thought >= 10 chars`, `--target-desc >= 4 chars`, `--expectation >= 6 chars`, `--find-difficulty 1..5`), encadeada no ledger imutável SHA-256 `session-ledger.jsonl`. | `ERR_COMMITMENT_INCOMPLETE` / `ERR_LEDGER_TAMPERED` |
| **4. Pixel Diff e Detector de Loops** | `PixelDiffAndLoopDetector` | Calcula deltas exatos de pixels RGBA antes/depois (limiar de ruído `<= 6` por canal) e `dHash` de 64 bits. Marca cliques com `< 0.05%` de mudança como `DEAD_CLICK_DETECTED` e `>= 3` cliques sem efeito em raio de `48px` (ou oscilação `A <-> B` com distância Hamming `<= 3`) como `UX_TRAP_LOOP_DETECTED`. | `DEAD_CLICK_DETECTED` / `UX_TRAP_LOOP_DETECTED` |

---

## Saliência Biológica 0.5s Squint, Taxa Ocular & Camuflagem de Botões

### 1. Motor de Olhar Semicerrado 0.5s (`SquintGate`)

Com `--strict-squint` ativo (padrão), chamar `session look` ou `session focus` numa nova tela antes de executar `session squint` falha com `ERR_SQUINT_REQUIRED_FIRST`.
`BiologicalSquintEngine` modela o desfoque periférico humano (`Gaussian` + Difference-of-Gaussians em luminância `L*` e crominância `a* / b*` CIELAB) para extrair os Top-K picos de saliência. Se o CTA primário não aparecer no Top-3, sinaliza `PRIMARY_CTA_LOST_IN_SQUINT`.

### 2. Taxa de Varredura Ocular por Quadrante (`QuadrantScanTracker`)

Cobra o custo temporal real de procura visual em vez de permitir "adivinhação onisciente" de coordenadas:

- **Fixação base de visão geral (overview):** `0.4s`
- **Custo por quadrante inspecionado:**
  - `top-bar`: `0.8s`
  - `center-stage`: `0.8s`
  - `left-rail`: `1.1s`
  - `right-inspector`: `1.1s`
  - `bottom-dock`: `1.4s`
- **Penalidade por troca de quadrante na mesma busca:** `+0.9s` por quadrante adicional
- **Classificação:**
  - `INSTANT`: `< 1.6s`
  - `SEARCHED`: `1.6s – 4.0s`
  - `BURIED`: `> 4.0s`

### 3. Pontuador de Camuflagem de Botões (`0–100`)

Avalia qualquer controle clicado ou auditado a partir dos pixels em 4 dimensões ponderadas (`0.30 * contrastScore + 0.30 * herdScore + 0.22 * fittsScore + 0.18 * semanticScore`):

- **Vereditos:** `STANDOUT` (`>= 75`), `MODERATE` (`45–74`), `CAMOUFLAGED` (`< 45`)
- **Flags Diagnósticas:**
  - `LOW_FIGURE_GROUND_CONTRAST` (razão WCAG + CIELAB $\Delta E_{76}$ + destaque cromático)
  - `SIBLING_HERD_CAMOUFLAGE` (rebanho de botões vizinhos idênticos com $\Delta E \le 14$)
  - `TINY_FITTS_TARGET` (Índice de Dificuldade de Shannon e dimensão mínima `< 24px` / alvo `< 36px`)
  - `MUTE_ICON_ONLY_CONTROL`, `DEV_JARGON_LABEL`, `CRYPTIC_LABEL`

---

## As 6 Leis Físicas de Espaçamento e Presets Multi-DPI do Windows

`SpacingPhysicsEngine` roda em modo puramente CV (`--image`) ou geometria híbrida pós-sessão (`--url`) nos 4 presets de DPI do Windows (`desktop1080p`, `win125`, `laptop768p`, `win150`). Layouts precisam atingir `>= 85/100` sem relaxar nenhuma lei:

| Lei | Códigos de Violação | Limite Físico |
|---|---|---|
| **Lei 1: Orçamento Chrome vs Palco** | `LAW1_CHROME_OVER_BUDGET` | Chrome fixo `<= 40%` da viewport; palco ativo `>= 60%`. |
| **Lei 2: Ritmo 4px e Gestalt** | `LAW2_OFF_4PX_GRID`, `LAW2_INTERNAL_PADDING_CRAMPED`, `LAW2_GESTALT_RATIO_BROKEN` | Múltiplos de `4px`; padding interno `padX >= 8px`, `padY >= 6px`; razão Gestalt `gapExterno >= 2 * paddingInterno`. |
| **Lei 3: Alvos de Fitts e Airlock de Perigo** | `LAW3_TARGET_TOO_SMALL`, `LAW3_CLICKABLES_TOO_CLOSE`, `LAW3_DANGER_AIRLOCK_VIOLATION` | Altura mínima `>= 32px` (`>= 28px` em `--density dense`); espaço entre clicáveis `>= 8px`; airlock ao redor de botões destrutivos `>= 16px`. |
| **Lei 4: Aglomeração vs Vazio Assimétrico** | `LAW4_CROWDING_OVERLAP`, `LAW4_ASYMMETRIC_DEAD_SPACE` | `0px` de sobreposição acidental; nenhum vazio unilateral `> 40%` do palco. |
| **Lei 5: Integridade Textual e Zero Enums Crus** | `LAW5_MUTILATED_TRUNCATION`, `LAW5_GARBLED_GLYPH`, `LAW5_RAW_ENUM_EXPOSED`, `LAW5_VISUAL_TEXT_CLIPPING` | Zero truncamento mutilado (`<10` chars antes de `...`), zero glifos quebrados, zero recorte CSS e zero `UPPER_SNAKE_CASE` / `undefined` / `NaN`. |
| **Lei 6: Contenção de Camadas Flutuantes** | `LAW6_FLOATING_EDGE_CLIPPED`, `LAW6_MODAL_MISSING_SCROLL_768P`, `LAW6_CLOSE_BUTTON_OBSCURED` | Modais/popovers com margem `>= 12px` das bordas, scroll funcional em `768p`/`720p` e botão de fechar desobstruído. |

---

## O Atlas de Memória Muscular de 100 Apps & 8 Blueprints de Showcase

Embutido em `src/bench/blueprints/`, a **v0.2.0** expande o Atlas para **126 blueprints anatômicos em JSON** (`100` workbench + `8` showcase + `12` `daw-and-analog-hardware` + `6` `apple-tactile-popups-and-context`) e **wireframes SVG procedurais** (`src/bench/wireframes/`) — nenhuma captura proprietária de terceiros é versionada no git.

### 10 Arquétipos Workbench (100 Apps)

| ID do Arquétipo | Domínio | Campeões de Referência no Atlas |
|---|---|---|
| `daw-audio` | DAW & Produção de Áudio | **Logic Pro**, **FL Studio**, Ableton Live, Pro Tools, Cubase, Reaper, Bitwig Studio, Studio One, Audacity, Adobe Audition |
| `video-nle-vfx` | Edição de Vídeo (NLE) & VFX | **Final Cut Pro**, **CapCut Desktop**, DaVinci Resolve, Adobe Premiere Pro, Adobe After Effects, Apple Motion, Apple Compressor, Vegas Pro, ScreenFlow, HandBrake |
| `ide-ai-dev` | IDEs & Ferramentas Dev com IA | **Xcode & Instruments**, Visual Studio Code, Cursor, Windsurf, IntelliJ IDEA, Sublime Text, Warp, Windows Terminal, DBeaver, Postman |
| `design-3d-visual` | Design, 3D & Canvas Visual | **Figma**, **Blender**, Adobe Photoshop, Adobe Illustrator, Adobe Lightroom, Affinity Designer, Canva Desktop, Krita, Miro, Spline |
| `productivity-apple-hig` | Produtividade & Apple HIG | **Linear**, Notion, Obsidian, Craft, Keynote, Raycast, Spotlight, Todoist, 1Password, Bitwarden |
| `communication-community` | Comunicação & Comunidade | Slack, Discord, Microsoft Teams, Zoom, Loom, Telegram Desktop, WhatsApp Desktop, Signal Desktop, Crisp, Mozilla Thunderbird |
| `browsers-research` | Navegadores & Pesquisa | Arc Browser, Google Chrome, Microsoft Edge, Mozilla Firefox, Brave, Vivaldi, Zen Browser, SigmaOS, Everything, WizTree |
| `stores-launchers-streaming` | Lojas, Launchers & Streaming | Steam, Epic Games Launcher, GOG Galaxy, itch.io Desktop, Spotify Desktop, Apple Music & TV Desktop, Plex Desktop, VLC Media Player, OBS Studio, Twitch Studio |
| `monitoring-finance-dashboards` | Monitoramento & Finanças | Grafana, Vercel Dashboard, Cloudflare Dashboard, Stripe Dashboard, Supabase Studio, TradingView Desktop, Docker Desktop, Task Manager (Win11), Process Explorer, GitHub Desktop |
| `creative-utilities-nocode` | Runners de IA, Utilitários & No-Code | ComfyUI, LM Studio, Ollama / OpenWebUI, n8n, Make, Zapier, CleanShot / Snagit, ShareX, Microsoft PowerToys |

### 4 Arquétipos Showcase (8 Blueprints de Showcase)

Anatomia curada a partir de galerias de design editorial e motion de referência (**`motionsites.ai`**, **`darkmodedesign`**, **`godly.website`**, **`land-book`**):

- `showcase-kinetic-hero`: `kinetic-dark-saas-hero`, `creative-studio-showreel`
- `showcase-editorial-dark`: `editorial-dark-showcase`, `ai-launch-manifesto`
- `showcase-product-bento`: `split-interactive-demo`, `architectural-bento-showcase`
- `showcase-developer-docs`: `developer-docs-landing`, `high-contrast-pricing-showcase`

### `daw-and-analog-hardware` (12 Blueprints) & `apple-tactile-popups-and-context` (6 Blueprints)

- **`daw-and-analog-hardware` (12):** `fl-studio-piano-roll-rack`, `logic-pro-single-window`, `pro-tools-mix-edit-bridge`, `ableton-live-session-rack`, `ssl-4000-eg-channel-strip`, `uad-1176-fet-limiter`, `uad-teletronix-la2a`, `uad-api-vision-strip`, `rupert-neve-5088-shelford`, `waves-ssl-cla-hybrid`, `softube-console-1-strip`, `fabfilter-pro-q-pro-c`.
- **`apple-tactile-popups-and-context` (6):** `macos-hig-3tier-context-menu`, `apple-cherry-pick-decision-popup`, `apple-instant-bypass-ab-compare`, `apple-ghost-coachmark-spotlight`, `apple-radial-flick-marking-menu`, `apple-one-click-autorescue-traffic-light`.
- **Perfis Jakob:** `--profile workstation-daw` e `--profile capcut-apple-daw-hybrid` exigem pontes mestras persistentes no topo/base, baias acopladas e palco livre de sufocamento.

### Motores de Densidade de Workstation, Craft 40% Analógico & Co-Diretor Tátil (`v0.2.0`)

- **`WorkstationBayDensityEngine`:** Exige `>= 90%` de ocupação por baias acopladas entre pontes, divisores nítidos de `1px–2px`, e bloqueia inflação de padding web SaaS (`WEB_CENTERED_CONTAINER_WASTE`, `WEB_PADDING_INFLATION`: padding `<= 32px`, título `<= 28px`, raio estrutural `<= 12px`, sombra `<= 24px`).
- **`AnalogDigitalCraftAuditor`:** Audita placas anodizadas (`L*` ~14–24) vs poços rebaixados (`deltaL >= 3.0`) + chanfro especular de `1px`, orçamento de `1%–5%` de LEDs segmentados Pro Tools/FL Studio em alojamento escuro (bloqueando `DEAD_TELEMETRY` e `RGB_GAMER_POLLUTION`), Pontes Mestras de Telemetria no Topo e Base, `tabular-nums` e scrollbars finas escuras (`presets/workstation-analog-40.css` e `presets/workstation-analog-40.qss`).
- **Ações Táteis (`0 px` de Sequestro do Mouse):** `right-click`, `flick-right` (`< 250ms`, `24px`, `up|right|down|left`) e `hold-ab` momentâneo nos 4 drivers (`web`, `cdp`, `qt`, `win32`).
- **`TactileContextAndPopupAuditor`:** Verifica menu de contexto em 3 camadas `< 60ms` (margem `>= 12px`), `ZERO_AI_WALL_OF_TEXT_LAW`, Popup Apple *Cherry-Pick* (10 barras ponderadas + checkboxes + `Aplicar Selecionados`/`Aceitar Tudo`/`Manter Original` + `Hold A/B` + `Space/Enter/Esc`), Semáforo Preventivo `🟢/🟡/🔴` + Auto-Resgate em 1 Clique (zero `RAW_TECH_ERROR_EXPOSED`), Ghost Coachmark (`"Mostrar na Mão"`) e a Rubrica do Co-Diretor com Critério (bloqueando `PASSIVE_PUPPY_AI_DETECTED`).

### Códigos da Lei de Jakob & Coletor Seguro Contra DMCA

`blindfold bench compare` compara capturas contra o consenso do arquétipo e reporta:
`JAKOB_CTA_QUADRANT_MISMATCH`, `JAKOB_CHROME_BUDGET_EXCEEDS_ARCHETYPE`, `JAKOB_INSPECTOR_SIDE_INVERTED`, `JAKOB_WINDOWS_DPI_DRAWER_STARVATION`, `JAKOB_QUICK_COMMAND_MISSING` e `JAKOB_ANTI_PATTERN_WARNING`.

Para coletar referências visuais locais sob demanda, execute `blindfold bench collect`. As capturas ficam exclusivamente em `.blindfold-cache/references/` (ignorado pelo git) e são compiladas localmente em blueprints JSON normalizados, sem nunca redistribuir screenshots de terceiros.

---

## Instalação e Uso das 7 Agent Skills (`skills/`)

A pasta `skills/` traz **7** arquivos `SKILL.md` portáveis cobrindo o **design pré-código**, o **craft analógico de workstation**, **popups táteis / Co-Diretor** e a **auditoria cega pós-build**:

| Fase | Slug da Skill | Função |
|---|---|---|
| **Pré-Código** | `ui-blueprint-architect` | Consulta o Atlas de 126 Blueprints *antes* de escrever UI para travar orçamentos chrome/palco, ritmo 4px, razões Gestalt, airlocks de perigo, colapso em `125%`/`150%` DPI e saliência Top-3 no squint. |
| **Pós-Build 1** | `blindfold-walk` | Executa o loop interativo completo zero-DOM (`start -> squint -> look -> focus -> act -> finish -> report`), incluindo `right-click`, `flick-right` e `hold-ab`. |
| **Pós-Build 2** | `human-eye-findability` | Roda `audit-findability` e `session squint|focus` para medir destaque periférico em 0,5s e camuflagem de botões (`0–100`). |
| **Pós-Build 3** | `spacing-physics` | Audita as 6 Leis Físicas de Espaçamento em `desktop1080p`, `win125`, `laptop768p` e `win150`. |
| **Pós-Build 4** | `atlas-jakob-bench` | Compara telas com os 126 blueprints do Atlas (`default`, `workstation-daw`, `capcut-apple-daw-hybrid`) e gera comparações com wireframes SVG campeões. |
| **Workstation 5** | `desktop-workstation-craft` | Impõe particionamento de baias `>= 90%`, divisores `1px–2px`, poços rebaixados 40% analógicos + chanfros 1px, orçamento LED `1%–5%`, `tabular-nums` e `presets/workstation-analog-40.css/.qss`. |
| **IA Tátil 6** | `tactile-context-and-codirector` | Audita menus 3 camadas `< 60ms`, flick radial `24px < 250ms`, folha Apple Cherry-Pick 10 barras + `Hold A/B`, Auto-Resgate em 1 clique + semáforo, Ghost Coachmark e Co-Diretor com Critério. |

### Como Instalar nos Agentes de IA (PowerShell)

Execute `npx blindfold init --dir <seu-projeto>` para exibir o caminho exato da pasta `skills/` instalada e copie as 7 skills para o agente desejado:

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
- **Cursor (Skills do Projeto):**
  ```powershell
  New-Item -ItemType Directory -Force "<seu-projeto>\.cursor\skills" | Out-Null
  Copy-Item -Recurse -Force ".\skills\*" "<seu-projeto>\.cursor\skills\"
  ```
- **Codex:**
  ```powershell
  Copy-Item -Recurse -Force ".\skills\*" "$env:USERPROFILE\.codex\skills\"
  ```

---

## Referência Completa da CLI

Todos os comandos aceitam `--json` para saída estruturada.

### `blindfold init`
Cria o template `.blindfold.json` e lista os caminhos das 7 skills.
- `--dir <caminho>` — Diretório alvo (padrão: diretório atual)
- `--force` — Sobrescreve `.blindfold.json` existente
- `--json` — Saída JSON

### `blindfold session start`
Inicia o daemon isolado (clean-room) da sessão blindfold.
- `--driver <web|cdp|qt|win32>` — Driver alvo (padrão: `web`)
- `--target <url|exe|script|título>` — URL, script Python, executável ou título da janela (obrigatório)
- `--viewport <spec>` — `desktop1080p` (`1920x1080`), `win125` (`1536x864`), `laptop768p` (`1366x768`), `win150` (`1280x720`) ou `LxA[@DPI]`
- `--session-dir <dir>` — Pasta temporária clean-room (recomendado: `"$env:TEMP\henke-blindfold\<sessao>"`)
- `--forbidden-root <caminho>` — Raiz de repositório bloqueada contra escrita/leitura (repetível)
- `--strict-squint` / `--no-strict-squint` — Exige `session squint` antes de `look`/`focus` (padrão: ativo)
- `--headed` — Abre o navegador visível (padrão: headless)
- `--title-contains <texto>` — Filtro de título da janela (`win32`)
- `--process-name <exe>` — Filtro de executável (`win32`)
- `--cdp-port <porta>` — Porta CDP (`cdp`)
- `--toolkit <pyside6|pyqt6|tkinter>` — Toolkit Python (`qt`)
- `--json`

### `blindfold session squint`
Executa o desfoque biológico de 0,5s + saliência DoG/CIELAB, destrava o `SquintGate` e emite um `frameToken` de uso único.
- `--session-dir <dir>` *(obrigatório)*
- `--json`

### `blindfold session look`
Captura a viewport completa com régua de coordenadas e emite um `frameToken` de uso único.
- `--session-dir <dir>` *(obrigatório)*
- `--json`

### `blindfold session focus`
Recorta um quadrante em HD (`top-bar`, `left-rail`, `center-stage`, `right-inspector`, `bottom-dock`), cobra a taxa de varredura ocular e emite um `frameToken` de uso único.
- `--session-dir <dir>` *(obrigatório)*
- `--quadrant <top-bar|left-rail|center-stage|right-inspector|bottom-dock>` *(obrigatório)*
- `--target-label <texto>` — Rótulo do alvo no rastreamento ocular
- `--json`

### `blindfold session act`
Queima o `frameToken`, sela o compromisso SHA-256 pré-ação, executa o input sem sequestro do cursor e detecta dead clicks ou loops de armadilha UX.
- `--session-dir <dir>` *(obrigatório)*
- `--token <frameToken>` *(obrigatório)*
- `--action <click|dblclick|right-click|flick-right|hold-ab|drag|type|key|scroll>` *(obrigatório)*
- `--dir <up|right|down|left>` — Direção do flick radial (`flick-right`)
- `--distance <px>` — Distância do flick em px (`flick-right`, padrão `24`)
- `--duration-ms <ms>` — Duração do gesto ou hold momentâneo (`flick-right` `<250ms` / `hold-ab`)
- `--thought <texto>` *(obrigatório, >= 10 caracteres)*
- `--target-desc <texto>` *(obrigatório, >= 4 caracteres)*
- `--expectation <texto>` *(obrigatório, >= 6 caracteres)*
- `--find-difficulty <1..5>` *(obrigatório, inteiro de `1` a `5`)*
- `--x <n>`, `--y <n>` — Coordenadas do ponteiro
- `--to-x <n>`, `--to-y <n>` — Coordenadas finais de `drag`
- `--delta-x <n>`, `--delta-y <n>` — Deltas de `scroll`
- `--text <texto>` — Texto para digitação (`type`)
- `--key <tecla>` — Tecla (`key`)
- `--modifiers <Alt,Control,Meta,Shift>` — Modificadores separados por vírgula
- `--label <texto>` — Rótulo visível para pontuação de camuflagem e semântica
- `--json`

### `blindfold session finish`
Encerra a sessão, executa auditoria multi-DPI das 6 Leis + comparação Jakob e valida a cadeia SHA-256 do `CommitmentLedger`.
- `--session-dir <dir>` *(obrigatório)*
- `--archetype <archetypeId>` — Sugestão de arquétipo para comparação Jakob
- `--mode <workbench|showcase>` — Modo da aplicação
- `--density <standard|dense>` — Modo de densidade de alvos
- `--skip-post-audit` — Pula a auditoria multi-DPI pós-sessão
- `--json`

### `blindfold audit-spacing`
Audita as 6 Leis Físicas de Espaçamento nos presets DPI do Windows (`--url`) ou em um PNG (`--image`).
- `--url <url>` ou `--image <png>` *(um obrigatório)*
- `--presets <lista>` — Presets/resoluções separados por vírgula (padrão: `desktop1080p,win125,laptop768p,win150`)
- `--density <standard|dense>` — Alvos padrão (`32px`) ou workstation densa (`28px`)
- `--out <dir>` — Salva `spacing-audit.json` e PNGs de mapa de calor
- `--json`

### `blindfold audit-findability`
Executa squint biológico de 0,5s + pontuação de camuflagem de botão em uma URL ou captura PNG.
- `--url <url>` ou `--image <png>` *(um obrigatório)*
- `--viewport <spec>` — Viewport para captura de `--url`
- `--x <n>`, `--y <n>` — Coordenadas do alvo (padrão: pico #1 de saliência)
- `--label <texto>` — Texto visível do controle
- `--icon-only` — Marca controle como somente ícone
- `--out <dir>` — Salva `findability-audit.json`, `findability-heatmap.png` e `squint-blur.png`
- `--json`

### `blindfold audit-workstation`
Executa o pipeline unificado v0.2.0 (`SpacingPhysicsEngine` + `WorkstationBayDensityEngine` + `AnalogDigitalCraftAuditor` + `TactileContextAndPopupAuditor` + `JakobLawComparator`) em uma URL nos 4 presets DPI do Windows ou em uma captura PNG.
- `<target>` ou `--url <url>` / `--image <png>` *(um obrigatório)*
- `--profile <workstation-daw|capcut-apple-daw-hybrid|default>` — Perfil Jakob (padrão: `capcut-apple-daw-hybrid`)
- `--presets <lista>` — Presets DPI do Windows (padrão: `desktop1080p,win125,laptop768p,win150`)
- `--density <standard|dense>` — Política de altura mínima de alvo (padrão: `dense`)
- `--out <dir>` — Grava `workstation-audit.json` e o relatório HTML5 offline `workstation-audit.html`
- `--json`

### `blindfold bench list`
Lista os 126 blueprints do Atlas (`100` workbench + `8` showcase + `12` `daw-and-analog-hardware` + `6` `apple-tactile-popups-and-context`).
- `--summary` — Exibe resumo de consenso por arquétipo
- `--mode <workbench|showcase|daw-and-analog-hardware|apple-tactile-popups-and-context>` — Filtra por modo
- `--archetype <archetypeId>` — Filtra por arquétipo
- `--query <texto>` — Busca por palavra-chave
- `--json`

### `blindfold bench compare`
Compara uma captura PNG contra o consenso da Lei de Jakob do arquétipo.
- `--image <png>` *(obrigatório)*
- `--mode <workbench|showcase|daw-and-analog-hardware|apple-tactile-popups-and-context>`
- `--profile <default|workstation-daw|capcut-apple-daw-hybrid>`
- `--archetype <archetypeId>`
- `--keywords <k1,k2,...>`
- `--cta-box <x,y,width,height>`
- `--inspector <left|right|bottom|none>`
- `--dpi <percentual>`
- `--no-quick-search`
- `--json`

### `blindfold bench collect`
Captura screenshots reais com Playwright em `.blindfold-cache/references/` (ignorado pelo git) e compila blueprints JSON locais.
- `--sample <n>` — Amostra aleatória
- `--limit <n>` — Máximo de alvos
- `--shots <n>` — Capturas por alvo
- `--out <dir>` — Diretório de saída (padrão: `.blindfold-cache/references`)
- `--mode <workbench|showcase>`
- `--archetype <archetypeId>`
- `--json`

### `blindfold report`
Gera relatórios HTML5 offline independentes (`findability-heatmap.html` e `cognitive-film.html`) com PNGs base64 e SVGs inline (zero CDNs externos).
- `--session-dir <dir>` *(obrigatório)*
- `--out <dir>` — Pasta de saída (padrão: `BLINDFOLD_REPORT_DIR` ou `--session-dir`)
- `--archetype <archetypeId>`
- `--mode <workbench|showcase>`
- `--json`

### `blindfold doctor`
Verifica Node.js `>= 20`, plataforma, diretório temporário gravável, `pngjs`/`sharp`, Python, Chromium/Chrome/Edge e a ponte Win32 de DPI/cursor.
- `--json`

---

## Laboratório de Calibração Anti-Teatro (`flawed-app` vs `golden-app`)

Para provar que o motor detecta defeitos reais em vez de aprovar qualquer tela, `test/calibration-lab/` submete duas aplicações locais ao fluxo completo da CLI (`test/stage6-calibration.test.ts`):

| Aplicação de Teste | Resultado Medido e Verificado |
|---|---|
| **`flawed-app.html`** *(Estúdio NLE propositalmente quebrado)* | Pontuação composta `<= 45/100`; CTA camuflado `"Publish"` pontua `<= 35/100` (`CAMOUFLAGED`, `SIBLING_HERD_CAMOUFLAGE`); `"Apply Filter"` dispara `DEAD_CLICK_DETECTED`; `"Switch Page"` dispara `UX_TRAP_LOOP_DETECTED`; auditoria pós-sessão captura todos os 7 defeitos de espaçamento plantados (`LAW1_CHROME_OVER_BUDGET`, `LAW3_DANGER_AIRLOCK_VIOLATION`, `LAW4_CROWDING_OVERLAP`, `LAW4_ASYMMETRIC_DEAD_SPACE`, `LAW5_MUTILATED_TRUNCATION`, `LAW5_RAW_ENUM_EXPOSED`, `LAW6_FLOATING_EDGE_CLIPPED`); delta de `GetCursorPos()` `=== 0 px`. |
| **`golden-app.html`** *(Estúdio NLE calibrado)* | Pontuação composta `>= 85/100`; espaçamento multi-DPI das 6 Leis `>= 95/100` (`0` violações em `1080p`, `125%` e `768p`); CTA primário `"Export"` aparece nos Top-3 picos de squint e pontua `>= 88/100` (`STANDOUT`); `0` dead clicks, `0` loops UX, `CommitmentLedger` SHA-256 verificado, delta de `GetCursorPos()` `=== 0 px`. |

---

## Privacidade, DMCA & Segurança

- **Zero Telemetria / 100% Execução Local Offline:** Toda análise visual, ledgers SHA-256 e relatórios HTML5 rodam localmente sem envio de dados externos.
- **Atlas Seguro Contra DMCA:** O repositório distribui **apenas** blueprints espaciais JSON normalizados e wireframes SVG procedurais. Capturas geradas por `blindfold bench collect` ficam isoladas em `.blindfold-cache/` (ignorado pelo git) e nunca são versionadas nem redistribuídas.
- **Portão Automático Pré-Publicação:** Execute `npm run security-check` (`scripts/prepublish-security-check.mjs`) antes de qualquer commit ou release. Ele inspeciona 100% dos arquivos publicáveis e bloqueia:
  1. Nomes de usuário locais do sistema operacional ou caminhos locais de estação/home
  2. Arquivos `.env*`, `*.pem`, `*.key`, chaves privadas e tokens GitHub/AWS/API
  3. Qualquer imagem raster rastreada no repositório (`.png`, `.jpg`, `.jpeg`, `.webp`, `.bmp`, `.gif`)
  4. Repositório total `>= 10 MB`

```powershell
npm run typecheck
npm run build
npm run security-check
npm test
```

---

## Licença Proprietária de Uso Gratuito & Atribuição

**Copyright (c) 2026 Erick Henke. Todos os direitos reservados.**  
Distribuído sob a **Licença Proprietária de Uso Gratuito — Henke Blindfolded UI/UX** ([`LICENSE`](./LICENSE)):

- **Uso 100% Gratuito para Desenvolvedores:** você pode baixar, instalar, estudar e executar o Henke Blindfolded UI/UX e todas as suas **7 Agent Skills** gratuitamente no seu fluxo de trabalho (inclusive para construir e auditar seus próprios projetos pessoais e softwares comerciais), sem contaminar o código dos seus projetos.
- **Atribuição Obrigatória:** mantenha intactos [`LICENSE`](./LICENSE), os avisos `Copyright (c) 2026 Erick Henke` e o campo `license` YAML de cada `SKILL.md`, atribuindo crédito visível a **Erick Henke** com link para `https://github.com/erickhenke2-eng/Henke_Blindfolded-UI-UX` em qualquer referência pública, demo ou fork de estudo.
- **Proibido Vender, Revender, Oferecer como SaaS ou Embutir em Outros Harnesses:** sem autorização prévia e por escrito de **Erick Henke**, é estritamente proibido vender, revender, alugar, sublicenciar, incluir em cursos/pacotes/templates/mentorias/marketplaces pagos, operar como API/SaaS comercial hospedada ou embutir/redistribuir a CLI, motores, blueprints, presets ou `SKILL.md` dentro de outros harnesses de IA, agentes, IDEs, plugins, SDKs ou produtos distribuídos (gratuitos ou pagos).
- **Componentes de Terceiros:** as licenças open-source originais das dependências npm permanecem integralmente preservadas (`playwright`, `sharp`, `typescript` sob Apache-2.0; `pngjs`, `ws`, `vitest` sob MIT). Veja os termos completos em [`LICENSE`](./LICENSE).

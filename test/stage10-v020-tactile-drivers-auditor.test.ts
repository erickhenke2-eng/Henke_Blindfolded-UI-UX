import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/cli/index.js';
import {
  PythonQtOffscreenDriver,
  WebPlaywrightDriver,
  WebView2CdpDriver,
  Win32HwndDriver,
  WindowsCursorGuard,
  findChromeExecutable,
  findEdgeExecutable,
  resolvePythonExecutable,
  type FlickDirection,
} from '../src/drivers/index.js';
import {
  CommitmentLedger,
  auditLiveTactilePopupsWithDriver,
  auditTactileContextAndPopups,
  compareFrames,
  type TactileContextPopupAuditInput,
} from '../src/jail/index.js';
import type { PersistedSessionTimeline } from '../src/session/index.js';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);

const tempPathsToCleanup: string[] = [];
const activeCleanups: Array<() => Promise<void>> = [];

function getTempRoot(): string {
  return process.env.BLINDFOLD_TEMP_ROOT ?? os.tmpdir();
}

function makeTempDir(prefix: string): string {
  const base = path.join(getTempRoot(), 'blindfold-stage10');
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempPathsToCleanup.push(dir);
  return dir;
}

function makeSolidPng(
  width: number,
  height: number,
  rgba: readonly [number, number, number, number],
): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = rgba[0];
    png.data[i + 1] = rgba[1];
    png.data[i + 2] = rgba[2];
    png.data[i + 3] = rgba[3];
  }
  return PNG.sync.write(png);
}

function getSampleRgba(
  rgba: Buffer,
  width: number,
  x: number,
  y: number,
): { r: number; g: number; b: number; a: number } {
  const idx = (y * width + x) * 4;
  return {
    r: rgba[idx] ?? 0,
    g: rgba[idx + 1] ?? 0,
    b: rgba[idx + 2] ?? 0,
    a: rgba[idx + 3] ?? 0,
  };
}

async function runCliCapture(argv: string[]): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  let out = '';
  let err = '';
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);

  process.stdout.write = ((chunk: string | Uint8Array): boolean => {
    out += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    return true;
  }) as typeof process.stdout.write;

  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    err += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    return true;
  }) as typeof process.stderr.write;

  try {
    const exitCode = await runCli(argv);
    return { exitCode, stdout: out, stderr: err };
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
  }
}

async function startHtmlServer(html: string): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${addr.port}/`,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

function buildInteractiveTactileHtml(options?: { includeAllRules?: boolean }): string {
  const includeAllRules = options?.includeAllRules ?? false;
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Blindfold Tactile Test App</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #0f172a;
      color: #f8fafc;
      font-family: Arial, sans-serif;
      width: 100vw;
      height: 100vh;
      overflow: hidden;
    }
    #flick-pad {
      position: absolute;
      left: 60px;
      top: 60px;
      width: 280px;
      height: 240px;
      background: #1e293b;
      border: 2px solid #38bdf8;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
      font-weight: bold;
      user-select: none;
    }
    #radial-flick-indicator {
      position: absolute;
      left: 380px;
      top: 60px;
      width: 260px;
      height: 120px;
      background: #334155;
      border: 2px solid #64748b;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 24px;
      font-weight: bold;
    }
    #hold-ab-btn {
      position: absolute;
      left: 60px;
      top: 340px;
      width: 260px;
      height: 80px;
      border: none;
      background: #2563eb;
      color: #ffffff;
      font-size: 20px;
      font-weight: bold;
      cursor: pointer;
    }
    #preview-stage {
      position: absolute;
      left: 380px;
      top: 220px;
      width: 420px;
      height: 200px;
      background: #1d4ed8;
      border: 3px solid #93c5fd;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 26px;
      font-weight: bold;
      color: #ffffff;
    }
    #preview-stage.bypass-a {
      background: #f59e0b;
      color: #0f172a;
      border-color: #fef08a;
    }
    #ctx-menu {
      display: none;
      position: absolute;
      left: 160px;
      top: 150px;
      width: 280px;
      background: #18181b;
      border: 1px solid #52525b;
      border-radius: 10px;
      padding: 12px;
      z-index: 40;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    }
    #ctx-menu.open {
      display: block;
    }
    .menu-btn {
      display: block;
      width: 100%;
      padding: 8px 10px;
      margin-bottom: 6px;
      background: #27272a;
      color: #f4f4f5;
      border: 1px solid #3f3f46;
      border-radius: 6px;
      text-align: left;
      font-size: 14px;
    }
    .menu-slider-row {
      margin: 8px 0;
      font-size: 13px;
    }
    .menu-slider-row input {
      width: 100%;
    }
    ${
      includeAllRules
        ? `
    #apple-sheet {
      position: absolute;
      left: 680px;
      top: 40px;
      width: 520px;
      background: #18181b;
      border: 1px solid #52525b;
      border-radius: 12px;
      padding: 16px;
      z-index: 20;
    }
    .score-row {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 6px;
      font-size: 12px;
    }
    .score-row progress {
      width: 110px;
      height: 10px;
    }
    .sheet-actions {
      display: flex;
      gap: 8px;
      margin-top: 10px;
    }
    .sheet-actions button {
      padding: 8px 10px;
      border-radius: 6px;
      border: 1px solid #52525b;
      background: #27272a;
      color: #f8fafc;
      font-size: 12px;
    }
    #traffic-pill {
      position: absolute;
      left: 60px;
      top: 16px;
      padding: 6px 12px;
      border-radius: 999px;
      background: #14532d;
      color: #dcfce7;
      font-size: 13px;
      font-weight: bold;
    }
    #coachmark-card {
      position: absolute;
      left: 60px;
      top: 450px;
      width: 300px;
      background: #1e293b;
      border: 2px solid #38bdf8;
      border-radius: 10px;
      padding: 12px;
      outline: 2px solid #7dd3fc;
    }
    `
        : ''
    }
  </style>
</head>
<body>
  <div id="flick-pad">RIGHT-CLICK OR FLICK PAD</div>
  <div id="radial-flick-indicator">IDLE</div>
  <button id="hold-ab-btn" type="button">Antes / Depois (Hold A/B)</button>
  <div id="preview-stage">PROCESSED (B)</div>

  <div id="ctx-menu" class="context-menu" role="menu" data-context-menu="true">
    <button class="menu-btn" role="menuitem" data-tier="1" type="button">Duplicar Clipe</button>
    <button class="menu-btn" role="menuitem" data-tier="1" type="button">Normalizar -14 LUFS</button>
    <div class="menu-slider-row">
      <label for="gain-trim">Ganho In-Place</label>
      <input id="gain-trim" type="range" min="-12" max="12" value="0" data-tier="2" data-micro-slider="true" />
    </div>
    <button class="menu-btn" role="menuitem" data-tier="3" data-coachmark-trigger="true" type="button">Mostrar na Mao</button>
  </div>

  ${
    includeAllRules
      ? `
  <div id="traffic-pill" class="traffic-light" data-traffic-light="ok">🟢 Sistema Saudavel</div>
  <div id="apple-sheet" role="dialog" data-ai-sheet="true" data-floating="dialog">
    <p>Scorecard objetivo em 10 areas com aplicacao seletiva.</p>
    <div class="score-row"><input type="checkbox" checked /><span>Gancho visual 3s</span><progress value="92" max="100"></progress></div>
    <div class="score-row"><input type="checkbox" checked /><span>Ritmo de corte</span><progress value="88" max="100"></progress></div>
    <div class="score-row"><input type="checkbox" checked /><span>Contraste CTA</span><progress value="95" max="100"></progress></div>
    <div class="score-row"><input type="checkbox" /><span>Loudness -14 LUFS</span><progress value="74" max="100"></progress></div>
    <div class="score-row"><span>Clareza tipografica</span><progress value="90" max="100"></progress></div>
    <div class="score-row"><span>Respiro de grade</span><progress value="86" max="100"></progress></div>
    <div class="score-row"><span>Hierarquia f-pattern</span><progress value="91" max="100"></progress></div>
    <div class="score-row"><span>Seguranca de margem</span><progress value="94" max="100"></progress></div>
    <div class="score-row"><span>Telemetria tabular</span><progress value="96" max="100"></progress></div>
    <div class="score-row"><span>Coerencia cromatica</span><progress value="89" max="100"></progress></div>
    <div class="sheet-actions" data-decision-actions="true">
      <button type="button">Aplicar Selecionados</button>
      <button type="button">Aceitar Tudo</button>
      <button type="button">Manter Original</button>
      <button type="button">Auto-Resgatar</button>
    </div>
    <div class="shortcut-hint"><kbd>Space</kbd> A/B · <kbd>Enter</kbd> Aplicar · <kbd>Esc</kbd> Fechar</div>
  </div>
  <div id="coachmark-card" class="coachmark" data-coachmark="true" data-cutout="true" data-target="hold-ab-btn" data-step="1/3">
    <div class="spotlight-cutout" data-cutout="true"></div>
    <strong>Mostrar na Mao (1/3)</strong>
    <div>Segure Antes / Depois para comparar sem perder o foco.</div>
  </div>
  `
      : ''
  }

  <script>
    const pad = document.getElementById('flick-pad');
    const ind = document.getElementById('radial-flick-indicator');
    const menu = document.getElementById('ctx-menu');
    const holdBtn = document.getElementById('hold-ab-btn');
    const preview = document.getElementById('preview-stage');

    let rightDown = null;
    let rightMoved = false;

    pad.addEventListener('mousedown', (ev) => {
      if (ev.button === 2) {
        rightDown = { x: ev.clientX, y: ev.clientY, t: performance.now() };
        rightMoved = false;
      }
    });

    window.addEventListener('mousemove', (ev) => {
      if (!rightDown) return;
      const dist = Math.hypot(ev.clientX - rightDown.x, ev.clientY - rightDown.y);
      if (dist >= 12) {
        rightMoved = true;
      }
    });

    window.addEventListener('mouseup', (ev) => {
      if (ev.button === 2 && rightDown) {
        const dx = ev.clientX - rightDown.x;
        const dy = ev.clientY - rightDown.y;
        const dist = Math.hypot(dx, dy);
        const dt = performance.now() - rightDown.t;
        if (dist >= 16 && dt < 250) {
          menu.classList.remove('open');
          let dir = 'right';
          let bg = '#16a34a';
          if (Math.abs(dx) >= Math.abs(dy)) {
            if (dx > 0) { dir = 'right'; bg = '#16a34a'; }
            else { dir = 'left'; bg = '#dc2626'; }
          } else {
            if (dy < 0) { dir = 'up'; bg = '#0284c7'; }
            else { dir = 'down'; bg = '#9333ea'; }
          }
          ind.style.background = bg;
          ind.textContent = 'FLICK-' + dir.toUpperCase();
        }
        rightDown = null;
      }
    });

    pad.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      if (!rightMoved) {
        menu.classList.add('open');
      }
    });

    holdBtn.addEventListener('mousedown', (ev) => {
      if (ev.button === 0) {
        preview.classList.add('bypass-a');
        preview.textContent = 'ORIGINAL (HOLD A)';
      }
    });
    window.addEventListener('mouseup', (ev) => {
      if (ev.button === 0 && preview.classList.contains('bypass-a')) {
        preview.classList.remove('bypass-a');
        preview.textContent = 'PROCESSED (B)';
      }
    });
  </script>
</body>
</html>`;
}

function makeCalibratedAuditBaseline(): TactileContextPopupAuditInput {
  return {
    pngBuffer: makeSolidPng(1440, 900, [15, 23, 42, 255]),
    viewport: {
      width: 1440,
      height: 900,
      scaleFactor: 1,
      dpiScalePercent: 100,
      label: '1440x900 @ 100%',
    },
    rightClickPixelDiffPercent: 4.8,
    contextMenuOpenLatencyMs: 18,
    contextMenu: {
      detected: true,
      openLatencyMs: 18,
      box: { x: 420, y: 200, width: 280, height: 340 },
      edgeMarginPx: 28,
      hasTier1QuickActions: true,
      hasTier2MicroSliders: true,
      hasTier3SmartOrCoachmark: true,
    },
    aiSheet: {
      paragraphs: ['Resumo objetivo em 10 metricas com aplicacao seletiva.'],
      lineCounts: [1],
      scoreBarCount: 10,
      scannableItems: [
        'Gancho visual nos primeiros 3s acima da media.',
        'Ajustar -1.2 dBTP para evitar clipping no master.',
      ],
    },
    holdAbPixelDiffPercent: 14.2,
    decisionPopup: {
      checkboxCount: 4,
      actionLabels: [
        'Aplicar Selecionados',
        'Aceitar Tudo',
        'Manter Original',
        'Antes / Depois',
      ],
      hasBypassAbControl: true,
      keyboardShortcuts: ['Space', 'Enter', 'Esc'],
    },
    rescuePanel: {
      errorTexts: ['Conexao pausada temporariamente; seus edits estao salvos.'],
      rescueActionLabels: ['Auto-Resgatar'],
      trafficLightStatus: 'ok',
      hasActiveErrorState: true,
    },
    coachmark: {
      hasSpotlightCutout: true,
      hasTargetAnchor: true,
      stepProgressText: '1/3',
      triggerLabel: 'Mostrar na Mao',
      box: { x: 120, y: 120, width: 300, height: 140 },
    },
    coDirector: {
      message:
        'Atenção: essa trilha possui risco de copyright/DMCA e o limiter atual gera clipping em +0.8 dBTP. Recomendo usar uma alternativa livre de licenca e reduzir para -1.0 dBTP.',
      scenarioHasRisks: true,
      riskDomainsPresent: ['copyright-legal', 'clipping-lufs'],
    },
  };
}

describe('Stage 10 — v0.2.0 Tactile Drivers (right-click, flick-right, hold-ab) & TactileContextAndPopupAuditor', () => {
  let cursorGuard: WindowsCursorGuard;

  beforeAll(async () => {
    cursorGuard = new WindowsCursorGuard();
    await cursorGuard.getCursorPos();
  });

  afterEach(async () => {
    while (activeCleanups.length > 0) {
      const fn = activeCleanups.pop();
      if (fn) {
        await fn().catch(() => {});
      }
    }
  });

  afterAll(async () => {
    await cursorGuard.close();
    for (const dir of tempPathsToCleanup) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Best-effort temp cleanup.
      }
    }
  });

  it('WebPlaywrightDriver executes right-click, 4-dir flick-right (<250ms), and momentary hold-ab with 0px cursor displacement', async () => {
    const srv = await startHtmlServer(buildInteractiveTactileHtml());
    activeCleanups.push(srv.close);

    const driver = new WebPlaywrightDriver();
    activeCleanups.push(() => driver.close());

    const { before, after } = await cursorGuard.assertCursorStatic(
      'WebPlaywrightDriver tactile actions',
      async () => {
        await driver.launch({
          url: srv.url,
          viewport: 'win150',
          headless: true,
        });

        const initial = await driver.captureRgbaFrame();

        // 1. right-click opens 3-tier menu
        await driver.dispatchRightClick(180, 180);
        const afterRightClick = await driver.captureRgbaFrame();
        const rcDiff = compareFrames(initial.pngBuffer, afterRightClick.pngBuffer);
        expect(rcDiff.changedPixelPercent).toBeGreaterThan(0.5);

        // 2. 4-directional flick-right (<250ms, 24px)
        const dirs: readonly FlickDirection[] = ['up', 'right', 'down', 'left'];
        let prevFrame = afterRightClick;
        const sampledColors: string[] = [];
        for (const dir of dirs) {
          const t0 = performance.now();
          await driver.dispatchFlickRight(100, 100, dir, 24, 100);
          const elapsed = performance.now() - t0;
          expect(elapsed).toBeLessThan(250);

          const nextFrame = await driver.captureRgbaFrame();
          const diff = compareFrames(prevFrame.pngBuffer, nextFrame.pngBuffer);
          expect(diff.changedPixelPercent).toBeGreaterThan(0.3);
          const px = getSampleRgba(nextFrame.rgba, nextFrame.width, 400, 80);
          sampledColors.push(`${px.r},${px.g},${px.b}`);
          prevFrame = nextFrame;
        }
        expect(new Set(sampledColors).size).toBe(4);

        // 3. hold-ab captures mid-hold amber Bypass A while held, then reverts on release
        const midHold = await driver.dispatchHoldAb(180, 380, 220);
        const holdDiff = compareFrames(prevFrame.pngBuffer, midHold.pngBuffer);
        expect(holdDiff.changedPixelPercent).toBeGreaterThan(2.0);
        const heldPx = getSampleRgba(midHold.rgba, midHold.width, 460, 260);
        expect(heldPx.r).toBeGreaterThan(200);
        expect(heldPx.b).toBeLessThan(80);

        const afterRelease = await driver.captureRgbaFrame();
        const releaseDiff = compareFrames(midHold.pngBuffer, afterRelease.pngBuffer);
        expect(releaseDiff.changedPixelPercent).toBeGreaterThan(2.0);
        const releasedPx = getSampleRgba(afterRelease.rgba, afterRelease.width, 460, 260);
        expect(releasedPx.b).toBeGreaterThan(170);
      },
    );

    expect(after).toEqual(before);
  }, 45000);

  it('WebView2CdpDriver executes right-click, 4-dir flick-right (<250ms), and momentary hold-ab with 0px cursor displacement', async () => {
    const browserExe = findEdgeExecutable() ?? findChromeExecutable();
    expect(browserExe).toBeTruthy();

    const srv = await startHtmlServer(buildInteractiveTactileHtml());
    activeCleanups.push(srv.close);

    const driver = new WebView2CdpDriver();
    activeCleanups.push(() => driver.close());

    const { before, after } = await cursorGuard.assertCursorStatic(
      'WebView2CdpDriver tactile actions',
      async () => {
        await driver.launch({
          executablePath: browserExe,
          url: srv.url,
          viewport: 'win150',
          headless: true,
        });

        const initial = await driver.captureRgbaFrame();
        await driver.dispatchRightClick(180, 180);
        const afterRightClick = await driver.captureRgbaFrame();
        expect(
          compareFrames(initial.pngBuffer, afterRightClick.pngBuffer).changedPixelPercent,
        ).toBeGreaterThan(0.5);

        const dirs: readonly FlickDirection[] = ['up', 'right', 'down', 'left'];
        let prevFrame = afterRightClick;
        const sampledColors: string[] = [];
        for (const dir of dirs) {
          const t0 = performance.now();
          await driver.dispatchFlickRight(100, 100, dir, 24, 90);
          const elapsed = performance.now() - t0;
          expect(elapsed).toBeLessThan(250);

          const nextFrame = await driver.captureRgbaFrame();
          expect(
            compareFrames(prevFrame.pngBuffer, nextFrame.pngBuffer).changedPixelPercent,
          ).toBeGreaterThan(0.3);
          const px = getSampleRgba(nextFrame.rgba, nextFrame.width, 400, 80);
          sampledColors.push(`${px.r},${px.g},${px.b}`);
          prevFrame = nextFrame;
        }
        expect(new Set(sampledColors).size).toBe(4);

        const midHold = await driver.dispatchHoldAb(180, 380, 220);
        expect(
          compareFrames(prevFrame.pngBuffer, midHold.pngBuffer).changedPixelPercent,
        ).toBeGreaterThan(2.0);
        const heldPx = getSampleRgba(midHold.rgba, midHold.width, 460, 260);
        expect(heldPx.r).toBeGreaterThan(200);

        const afterRelease = await driver.captureRgbaFrame();
        expect(
          compareFrames(midHold.pngBuffer, afterRelease.pngBuffer).changedPixelPercent,
        ).toBeGreaterThan(2.0);
      },
    );

    expect(after).toEqual(before);
  }, 45000);

  it('PythonQtOffscreenDriver executes right-click, 4-dir flick-right (<250ms), and momentary hold-ab with 0px cursor displacement', async () => {
    const tmpDir = makeTempDir('tk-tactile-');
    const scriptPath = path.join(tmpDir, 'tk_tactile_app.py');
    fs.writeFileSync(
      scriptPath,
      `import tkinter as tk
import math

def create_app():
    root = tk.Tk()
    root.configure(bg="#0f172a")
    state = {"start": None, "moved": False}

    pad = tk.Frame(root, bg="#1e293b")
    pad.place(x=40, y=40, width=240, height=180)

    menu_box = tk.Frame(root, bg="#16a34a")
    flick_box = tk.Frame(root, bg="#334155")
    flick_box.place(x=320, y=40, width=260, height=110)

    hold_btn = tk.Frame(root, bg="#2563eb")
    hold_btn.place(x=40, y=260, width=220, height=80)

    preview = tk.Frame(root, bg="#1d4ed8")
    preview.place(x=320, y=200, width=260, height=140)

    def on_rpress(ev):
        state["start"] = (ev.x, ev.y)
        state["moved"] = False

    def on_rmotion(ev):
        if state["start"] is not None:
            dx = ev.x - state["start"][0]
            dy = ev.y - state["start"][1]
            if math.hypot(dx, dy) >= 12:
                state["moved"] = True

    def on_rrelease(ev):
        if state["start"] is not None:
            dx = ev.x - state["start"][0]
            dy = ev.y - state["start"][1]
            dist = math.hypot(dx, dy)
            if dist >= 16:
                menu_box.place_forget()
                if abs(dx) >= abs(dy):
                    color = "#16a34a" if dx > 0 else "#dc2626"
                else:
                    color = "#0284c7" if dy < 0 else "#9333ea"
                flick_box.configure(bg=color)
            else:
                menu_box.place(x=150, y=120, width=120, height=90)
            state["start"] = None

    pad.bind("<ButtonPress-3>", on_rpress)
    pad.bind("<B3-Motion>", on_rmotion)
    pad.bind("<ButtonRelease-3>", on_rrelease)

    def on_hold_down(_ev):
        preview.configure(bg="#f59e0b")

    def on_hold_up(_ev):
        preview.configure(bg="#1d4ed8")

    hold_btn.bind("<ButtonPress-1>", on_hold_down)
    hold_btn.bind("<ButtonRelease-1>", on_hold_up)
    return root
`,
      'utf8',
    );

    const driver = new PythonQtOffscreenDriver();
    activeCleanups.push(() => driver.close());

    const { before, after } = await cursorGuard.assertCursorStatic(
      'PythonQtOffscreenDriver tactile actions',
      async () => {
        await driver.launch({
          scriptPath,
          appFactory: 'create_app',
          toolkit: 'tkinter',
          viewport: { width: 640, height: 400 },
        });

        const initial = await driver.captureRgbaFrame();
        await driver.dispatchRightClick(180, 160);
        const afterRc = await driver.captureRgbaFrame();
        expect(
          compareFrames(initial.pngBuffer, afterRc.pngBuffer).changedPixelPercent,
        ).toBeGreaterThan(1.0);

        const dirs: readonly FlickDirection[] = ['up', 'right', 'down', 'left'];
        let prev = afterRc;
        const colors: string[] = [];
        for (const dir of dirs) {
          const t0 = performance.now();
          await driver.dispatchFlickRight(90, 90, dir, 24, 90);
          expect(performance.now() - t0).toBeLessThan(250);

          const next = await driver.captureRgbaFrame();
          expect(
            compareFrames(prev.pngBuffer, next.pngBuffer).changedPixelPercent,
          ).toBeGreaterThan(1.0);
          const px = getSampleRgba(next.rgba, next.width, 420, 90);
          colors.push(`${px.r},${px.g},${px.b}`);
          prev = next;
        }
        expect(new Set(colors).size).toBe(4);

        const midHold = await driver.dispatchHoldAb(140, 300, 180);
        expect(
          compareFrames(prev.pngBuffer, midHold.pngBuffer).changedPixelPercent,
        ).toBeGreaterThan(2.0);
        const heldPx = getSampleRgba(midHold.rgba, midHold.width, 420, 260);
        expect(heldPx.r).toBeGreaterThan(200);
        expect(heldPx.b).toBeLessThan(60);

        const afterRelease = await driver.captureRgbaFrame();
        expect(
          compareFrames(midHold.pngBuffer, afterRelease.pngBuffer).changedPixelPercent,
        ).toBeGreaterThan(2.0);
        const releasedPx = getSampleRgba(afterRelease.rgba, afterRelease.width, 420, 260);
        expect(releasedPx.b).toBeGreaterThan(170);
      },
    );

    expect(after).toEqual(before);
  }, 30000);

  it('Win32HwndDriver executes WM_RBUTTONDOWN/WM_CONTEXTMENU, right-button flick (<250ms), and WM_LBUTTONDOWN hold-ab with 0px cursor displacement', async () => {
    const tmpDir = makeTempDir('win32-tactile-');
    const winAppPath = path.join(tmpDir, 'native_tactile_win32.py');
    fs.writeFileSync(
      winAppPath,
      `import ctypes
from ctypes import wintypes
import math
import sys

user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
kernel32 = ctypes.windll.kernel32
user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))

WS_OVERLAPPEDWINDOW = 0x00CF0000
WS_EX_NOACTIVATE = 0x08000000
SW_SHOWNOACTIVATE = 4
WM_DESTROY = 0x0002
WM_PAINT = 0x000F
WM_MOUSEMOVE = 0x0200
WM_LBUTTONDOWN = 0x0201
WM_LBUTTONUP = 0x0202
WM_RBUTTONDOWN = 0x0204
WM_RBUTTONUP = 0x0205
WM_CONTEXTMENU = 0x007B
MK_LBUTTON = 0x0001
MK_RBUTTON = 0x0002
CS_HREDRAW = 0x0002
CS_VREDRAW = 0x0001

WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

class PAINTSTRUCT(ctypes.Structure):
    _fields_ = [
        ("hdc", wintypes.HDC),
        ("fErase", wintypes.BOOL),
        ("rcPaint", wintypes.RECT),
        ("fRestore", wintypes.BOOL),
        ("fIncUpdate", wintypes.BOOL),
        ("rgbReserved", ctypes.c_byte * 32),
    ]

class WNDCLASSEXW(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.UINT),
        ("style", wintypes.UINT),
        ("lpfnWndProc", WNDPROC),
        ("cbClsExtra", ctypes.c_int),
        ("cbWndExtra", ctypes.c_int),
        ("hInstance", wintypes.HINSTANCE),
        ("hIcon", wintypes.HICON),
        ("hCursor", wintypes.HICON),
        ("hbrBackground", wintypes.HBRUSH),
        ("lpszMenuName", wintypes.LPCWSTR),
        ("lpszClassName", wintypes.LPCWSTR),
        ("hIconSm", wintypes.HICON),
    ]

user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.DefWindowProcW.restype = ctypes.c_ssize_t

state = {
    "r_start": None,
    "menu_open": False,
    "ctx_msg_seen": False,
    "flick_bgr": 0x554133,
    "holding_ab": False,
}

DIR_COLORS_BGR = {
    "up": 0xC78402,
    "right": 0x4AA316,
    "down": 0xEA3393,
    "left": 0x2626DC,
}

def wnd_proc(hwnd, msg, wparam, lparam):
    if msg == WM_RBUTTONDOWN:
        x = ctypes.c_short(lparam & 0xFFFF).value
        y = ctypes.c_short((lparam >> 16) & 0xFFFF).value
        state["r_start"] = (x, y)
        return 0
    elif msg == WM_RBUTTONUP:
        x = ctypes.c_short(lparam & 0xFFFF).value
        y = ctypes.c_short((lparam >> 16) & 0xFFFF).value
        if state["r_start"] is not None:
            dx = x - state["r_start"][0]
            dy = y - state["r_start"][1]
            if math.hypot(dx, dy) >= 16:
                state["menu_open"] = False
                if abs(dx) >= abs(dy):
                    d = "right" if dx > 0 else "left"
                else:
                    d = "up" if dy < 0 else "down"
                state["flick_bgr"] = DIR_COLORS_BGR[d]
            state["r_start"] = None
            user32.InvalidateRect(hwnd, None, True)
        return 0
    elif msg == WM_CONTEXTMENU:
        state["ctx_msg_seen"] = True
        state["menu_open"] = True
        user32.InvalidateRect(hwnd, None, True)
        return 0
    elif msg == WM_LBUTTONDOWN:
        x = ctypes.c_short(lparam & 0xFFFF).value
        y = ctypes.c_short((lparam >> 16) & 0xFFFF).value
        if 40 <= x <= 260 and 240 <= y <= 340:
            state["holding_ab"] = True
            user32.InvalidateRect(hwnd, None, True)
        return 0
    elif msg == WM_LBUTTONUP:
        if state["holding_ab"]:
            state["holding_ab"] = False
            user32.InvalidateRect(hwnd, None, True)
        return 0
    elif msg == WM_PAINT:
        ps = PAINTSTRUCT()
        hdc = user32.BeginPaint(hwnd, ctypes.byref(ps))
        client = wintypes.RECT()
        user32.GetClientRect(hwnd, ctypes.byref(client))
        bg = gdi32.CreateSolidBrush(0x2A170F)
        user32.FillRect(hdc, ctypes.byref(client), bg)
        gdi32.DeleteObject(bg)

        pad = gdi32.CreateSolidBrush(0x3B291E)
        pad_r = wintypes.RECT(40, 40, 260, 200)
        user32.FillRect(hdc, ctypes.byref(pad_r), pad)
        gdi32.DeleteObject(pad)

        if state["menu_open"]:
            mb = gdi32.CreateSolidBrush(0x5E9E22)
            mr = wintypes.RECT(70, 70, 230, 180)
            user32.FillRect(hdc, ctypes.byref(mr), mb)
            gdi32.DeleteObject(mb)

        fb = gdi32.CreateSolidBrush(state["flick_bgr"])
        fr = wintypes.RECT(300, 40, 560, 160)
        user32.FillRect(hdc, ctypes.byref(fr), fb)
        gdi32.DeleteObject(fb)

        hb = gdi32.CreateSolidBrush(0xEB6325)
        hr = wintypes.RECT(40, 240, 260, 340)
        user32.FillRect(hdc, ctypes.byref(hr), hb)
        gdi32.DeleteObject(hb)

        pv_color = 0x0B9EF5 if state["holding_ab"] else 0xD84E1D
        pv = gdi32.CreateSolidBrush(pv_color)
        pvr = wintypes.RECT(300, 200, 560, 340)
        user32.FillRect(hdc, ctypes.byref(pvr), pv)
        gdi32.DeleteObject(pv)

        user32.EndPaint(hwnd, ctypes.byref(ps))
        return 0
    elif msg == WM_DESTROY:
        user32.PostQuitMessage(0)
        return 0
    return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

wnd_proc_cb = WNDPROC(wnd_proc)
hinst = kernel32.GetModuleHandleW(None)
cls_name = "HenkeTactileWin32ProbeClass"
wc = WNDCLASSEXW()
wc.cbSize = ctypes.sizeof(WNDCLASSEXW)
wc.style = CS_HREDRAW | CS_VREDRAW
wc.lpfnWndProc = wnd_proc_cb
wc.hInstance = hinst
wc.lpszClassName = cls_name
user32.RegisterClassExW(ctypes.byref(wc))

hwnd = user32.CreateWindowExW(
    WS_EX_NOACTIVATE,
    cls_name,
    "HenkeTactileWin32Probe",
    WS_OVERLAPPEDWINDOW,
    -2200,
    120,
    640,
    440,
    None,
    None,
    hinst,
    None,
)
user32.ShowWindow(hwnd, SW_SHOWNOACTIVATE)
user32.UpdateWindow(hwnd)

msg = wintypes.MSG()
while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
    user32.TranslateMessage(ctypes.byref(msg))
    user32.DispatchMessageW(ctypes.byref(msg))
`,
      'utf8',
    );

    const py = resolvePythonExecutable();
    const spawnArgs =
      py.command === 'py' ? ['-3', '-B', winAppPath] : ['-B', winAppPath];

    const driver = new Win32HwndDriver();
    activeCleanups.push(() => driver.close());

    const { before, after } = await cursorGuard.assertCursorStatic(
      'Win32HwndDriver tactile actions',
      async () => {
        await driver.launch({
          executablePath: py.command,
          args: spawnArgs,
          titleContains: 'HenkeTactileWin32Probe',
        });

        const initial = await driver.captureRgbaFrame();
        await driver.dispatchRightClick(140, 120);
        const afterRc = await driver.captureRgbaFrame();
        expect(
          compareFrames(initial.pngBuffer, afterRc.pngBuffer).changedPixelPercent,
        ).toBeGreaterThan(1.0);

        const dirs: readonly FlickDirection[] = ['up', 'right', 'down', 'left'];
        let prev = afterRc;
        const colors: string[] = [];
        for (const dir of dirs) {
          const t0 = performance.now();
          await driver.dispatchFlickRight(140, 120, dir, 24, 90);
          expect(performance.now() - t0).toBeLessThan(250);

          const next = await driver.captureRgbaFrame();
          expect(
            compareFrames(prev.pngBuffer, next.pngBuffer).changedPixelPercent,
          ).toBeGreaterThan(1.0);
          const px = getSampleRgba(next.rgba, next.width, 400, 100);
          colors.push(`${px.r},${px.g},${px.b}`);
          prev = next;
        }
        expect(new Set(colors).size).toBe(4);

        const midHold = await driver.dispatchHoldAb(140, 290, 200);
        expect(
          compareFrames(prev.pngBuffer, midHold.pngBuffer).changedPixelPercent,
        ).toBeGreaterThan(2.0);
        const heldPx = getSampleRgba(midHold.rgba, midHold.width, 400, 260);
        expect(heldPx.r).toBeGreaterThan(200);
        expect(heldPx.b).toBeLessThan(60);

        const afterRelease = await driver.captureRgbaFrame();
        expect(
          compareFrames(midHold.pngBuffer, afterRelease.pngBuffer).changedPixelPercent,
        ).toBeGreaterThan(2.0);
        const releasedPx = getSampleRgba(afterRelease.rgba, afterRelease.width, 400, 260);
        expect(releasedPx.b).toBeGreaterThan(170);
      },
    );

    expect(after).toEqual(before);
  }, 30000);

  it('CLI session act supports right-click, flick-right --dir up, and hold-ab with HMAC frameToken and SHA-256 CommitmentLedger', async () => {
    const srv = await startHtmlServer(buildInteractiveTactileHtml());
    activeCleanups.push(srv.close);

    const sessionDir = path.join(
      makeTempDir('cli-tactile-session-'),
      `session-${crypto.randomBytes(4).toString('hex')}`,
    );

    const startRes = await runCliCapture([
      'session',
      'start',
      '--driver',
      'web',
      '--target',
      srv.url,
      '--viewport',
      '1280x720',
      '--session-dir',
      sessionDir,
      '--forbidden-root',
      REPO_ROOT,
      '--strict-squint',
      '--json',
    ]);
    expect(startRes.exitCode, startRes.stderr).toBe(0);

    // Step 1: right-click
    const sq1 = await runCliCapture(['session', 'squint', '--session-dir', sessionDir, '--json']);
    expect(sq1.exitCode, sq1.stderr).toBe(0);
    const lk1 = await runCliCapture(['session', 'look', '--session-dir', sessionDir, '--json']);
    expect(lk1.exitCode, lk1.stderr).toBe(0);
    const lk1Json = JSON.parse(lk1.stdout) as { frameToken: string };

    const actRc = await runCliCapture([
      'session',
      'act',
      '--session-dir',
      sessionDir,
      '--token',
      lk1Json.frameToken,
      '--action',
      'right-click',
      '--x',
      '180',
      '--y',
      '180',
      '--thought',
      'Opening the 3-tier context menu on the tactile pad via right-click.',
      '--target-desc',
      'Tactile pad center',
      '--expectation',
      'Custom 3-tier context menu opens cleanly',
      '--find-difficulty',
      '2',
      '--json',
    ]);
    expect(actRc.exitCode, actRc.stderr).toBe(0);
    const rcJson = JSON.parse(actRc.stdout) as {
      ok: boolean;
      pixelDiff: { changedPixelPercent: number };
    };
    expect(rcJson.ok).toBe(true);
    expect(rcJson.pixelDiff.changedPixelPercent).toBeGreaterThan(0.5);

    // Step 2: flick-right --dir up
    const sq2 = await runCliCapture(['session', 'squint', '--session-dir', sessionDir, '--json']);
    expect(sq2.exitCode, sq2.stderr).toBe(0);
    const lk2 = await runCliCapture(['session', 'look', '--session-dir', sessionDir, '--json']);
    expect(lk2.exitCode, lk2.stderr).toBe(0);
    const lk2Json = JSON.parse(lk2.stdout) as { frameToken: string };

    const actFlick = await runCliCapture([
      'session',
      'act',
      '--session-dir',
      sessionDir,
      '--token',
      lk2Json.frameToken,
      '--action',
      'flick-right',
      '--x',
      '100',
      '--y',
      '100',
      '--dir',
      'up',
      '--distance',
      '24',
      '--thought',
      'Executing rapid upward right-button radial flick gesture.',
      '--target-desc',
      'Radial flick pad',
      '--expectation',
      'Radial flick badge updates to FLICK-UP',
      '--find-difficulty',
      '2',
      '--json',
    ]);
    expect(actFlick.exitCode, actFlick.stderr).toBe(0);
    const flickJson = JSON.parse(actFlick.stdout) as {
      ok: boolean;
      flickDirection: string;
      pixelDiff: { changedPixelPercent: number };
    };
    expect(flickJson.ok).toBe(true);
    expect(flickJson.flickDirection).toBe('up');
    expect(flickJson.pixelDiff.changedPixelPercent).toBeGreaterThan(0.3);

    // Step 3: hold-ab --duration-ms 200
    const sq3 = await runCliCapture(['session', 'squint', '--session-dir', sessionDir, '--json']);
    expect(sq3.exitCode, sq3.stderr).toBe(0);
    const lk3 = await runCliCapture(['session', 'look', '--session-dir', sessionDir, '--json']);
    expect(lk3.exitCode, lk3.stderr).toBe(0);
    const lk3Json = JSON.parse(lk3.stdout) as { frameToken: string };

    const actHold = await runCliCapture([
      'session',
      'act',
      '--session-dir',
      sessionDir,
      '--token',
      lk3Json.frameToken,
      '--action',
      'hold-ab',
      '--x',
      '180',
      '--y',
      '380',
      '--duration-ms',
      '200',
      '--thought',
      'Holding Antes/Depois button to inspect momentary Bypass A state.',
      '--target-desc',
      'Hold A/B comparison button',
      '--expectation',
      'Preview stage switches to Bypass A while held and reverts after release',
      '--find-difficulty',
      '1',
      '--json',
    ]);
    expect(actHold.exitCode, actHold.stderr).toBe(0);
    const holdJson = JSON.parse(actHold.stdout) as {
      ok: boolean;
      holdAbFramePath: string;
      afterFramePath: string;
      pixelDiff: { changedPixelPercent: number };
    };
    expect(holdJson.ok).toBe(true);
    expect(fs.existsSync(holdJson.holdAbFramePath)).toBe(true);
    expect(fs.existsSync(holdJson.afterFramePath)).toBe(true);
    expect(holdJson.pixelDiff.changedPixelPercent).toBeGreaterThan(2.0);

    const finishRes = await runCliCapture([
      'session',
      'finish',
      '--session-dir',
      sessionDir,
      '--skip-post-audit',
      '--json',
    ]);
    expect(finishRes.exitCode, finishRes.stderr).toBe(0);
    const finishJson = JSON.parse(finishRes.stdout) as {
      ok: boolean;
      stepCount: number;
      ledgerValid: boolean;
      cursorGuardProof: { verified: boolean; maxDeltaPx: number };
    };
    expect(finishJson.ok).toBe(true);
    expect(finishJson.stepCount).toBe(3);
    expect(finishJson.ledgerValid).toBe(true);
    expect(finishJson.cursorGuardProof.verified).toBe(true);
    expect(finishJson.cursorGuardProof.maxDeltaPx).toBe(0);

    const timeline = JSON.parse(
      fs.readFileSync(path.join(sessionDir, 'session-timeline.json'), 'utf8'),
    ) as PersistedSessionTimeline;
    expect(timeline.steps[0]?.actionType).toBe('right-click');
    expect(timeline.steps[1]?.actionType).toBe('flick-right');
    expect(timeline.steps[1]?.flickDirection).toBe('up');
    expect(timeline.steps[2]?.actionType).toBe('hold-ab');
    expect(timeline.steps[2]?.holdAbFrameFile).toBe('S0003_hold_ab.png');

    const ledgerCheck = CommitmentLedger.verifyLedgerIntegrity(
      path.join(sessionDir, 'session-ledger.jsonl'),
    );
    expect(ledgerCheck.valid).toBe(true);
    expect(ledgerCheck.entryCount).toBe(6);
  }, 45000);

  it('TactileContextAndPopupAuditor passes calibrated 5-rule fixture with 100/100', () => {
    const report = auditTactileContextAndPopups(makeCalibratedAuditBaseline());
    expect(report.passed).toBe(true);
    expect(report.score0to100).toBe(100);
    expect(report.violations).toHaveLength(0);
    expect(report.contextMenuSummary.tiersPresent).toBe(3);
    expect(report.antiWallOfTextSummary.scoreBarCount).toBe(10);
    expect(report.appleDecisionSummary.hasApplySelected).toBe(true);
    expect(report.appleDecisionSummary.hasAcceptAll).toBe(true);
    expect(report.appleDecisionSummary.hasKeepOriginal).toBe(true);
    expect(report.appleDecisionSummary.hasBypassAbControl).toBe(true);
    expect(report.appleDecisionSummary.hasKeyboardBindings).toBe(true);
    expect(report.autoRescueSummary.rawTechErrorDetected).toBe(false);
    expect(report.autoRescueSummary.hasOneClickAutoRescue).toBe(true);
    expect(report.coachmarkAndCoDirectorSummary.hasGhostCoachmark).toBe(true);
    expect(report.coachmarkAndCoDirectorSummary.coDirectorVerdict).toBe('principled-pushback');
  });

  it('TactileContextAndPopupAuditor catches all FAIL violation codes across Rules 1-5', () => {
    // Rule 1a: MISSING_CONTEXT_MENU (diff < 0.15%)
    const rMissingMenu = auditTactileContextAndPopups({
      ...makeCalibratedAuditBaseline(),
      rightClickPixelDiffPercent: 0.02,
      rules: ['context-menu'],
    });
    expect(rMissingMenu.passed).toBe(false);
    expect(rMissingMenu.violations.map((v) => v.code)).toContain('MISSING_CONTEXT_MENU');

    // Rule 1b: CONTEXT_MENU_LATENCY_EXCEEDED (>= 60ms)
    const rLatency = auditTactileContextAndPopups({
      ...makeCalibratedAuditBaseline(),
      contextMenuOpenLatencyMs: 92,
      rules: ['context-menu'],
    });
    expect(rLatency.violations.map((v) => v.code)).toContain('CONTEXT_MENU_LATENCY_EXCEEDED');

    // Rule 1c: CONTEXT_MENU_EDGE_CLIPPED (< 12px)
    const rClipped = auditTactileContextAndPopups({
      ...makeCalibratedAuditBaseline(),
      contextMenu: {
        ...makeCalibratedAuditBaseline().contextMenu,
        edgeMarginPx: 4,
      },
      rules: ['context-menu'],
    });
    expect(rClipped.violations.map((v) => v.code)).toContain('CONTEXT_MENU_EDGE_CLIPPED');

    // Rule 1d: CONTEXT_MENU_INCOMPLETE_TIERS
    const rTiers = auditTactileContextAndPopups({
      ...makeCalibratedAuditBaseline(),
      contextMenu: {
        ...makeCalibratedAuditBaseline().contextMenu,
        hasTier2MicroSliders: false,
      },
      rules: ['context-menu'],
    });
    expect(rTiers.violations.map((v) => v.code)).toContain('CONTEXT_MENU_INCOMPLETE_TIERS');

    // Rule 2: AI_TEXT_WALL_DETECTED
    const rTextWall = auditTactileContextAndPopups({
      ...makeCalibratedAuditBaseline(),
      aiSheet: {
        paragraphs: [
          'Este e um paragrafo continuo gigantesco gerado pela IA explicando dezenas de ajustes tecnicos de audio, compressao paralela, curvas de equalizacao dinamica, color grading e retencao de audiencia sem nenhuma barra visual de pontuacao ou hierarquia escaneavel para o usuario decidir rapidamente.',
        ],
        lineCounts: [6],
        scoreBarCount: 0,
      },
      rules: ['anti-text-wall'],
    });
    expect(rTextWall.passed).toBe(false);
    expect(rTextWall.violations.map((v) => v.code)).toContain('AI_TEXT_WALL_DETECTED');

    // Rule 3a: APPLE_CHERRY_PICK_MISSING_CONTROLS
    const rCherry = auditTactileContextAndPopups({
      ...makeCalibratedAuditBaseline(),
      decisionPopup: {
        checkboxCount: 1,
        actionLabels: ['OK', 'Cancel', 'Antes / Depois'],
        hasBypassAbControl: true,
        keyboardShortcuts: ['Space', 'Enter', 'Esc'],
      },
      rules: ['apple-decision'],
    });
    expect(rCherry.violations.map((v) => v.code)).toContain('APPLE_CHERRY_PICK_MISSING_CONTROLS');

    // Rule 3b: APPLE_BYPASS_AB_MISSING (missing hold diff & shortcuts)
    const rBypass = auditTactileContextAndPopups({
      ...makeCalibratedAuditBaseline(),
      holdAbPixelDiffPercent: 0.01,
      decisionPopup: {
        checkboxCount: 4,
        actionLabels: ['Apply Selected', 'Accept All', 'Keep Original'],
        hasBypassAbControl: false,
        keyboardShortcuts: ['Esc'],
      },
      rules: ['apple-decision'],
    });
    expect(rBypass.violations.map((v) => v.code)).toContain('APPLE_BYPASS_AB_MISSING');

    // Rule 4a/b/c: RAW_TECH_ERROR_EXPOSED + MISSING_ONE_CLICK_AUTO_RESCUE + MISSING_PREVENTIVE_TRAFFIC_LIGHT
    const rRescue = auditTactileContextAndPopups({
      ...makeCalibratedAuditBaseline(),
      decisionPopup: {
        checkboxCount: 2,
        actionLabels: ['Apply Selected', 'Accept All', 'Keep Original'],
      },
      rescuePanel: {
        errorTexts: [
          'TypeError: Cannot read properties of undefined at renderTrack (audioEngine.ts:412:19) SQLITE_BUSY',
        ],
        rescueActionLabels: ['Dismiss'],
        trafficLightStatus: 'none',
        hasActiveErrorState: true,
      },
      rules: ['auto-rescue'],
    });
    const rescueCodes = rRescue.violations.map((v) => v.code);
    expect(rescueCodes).toContain('RAW_TECH_ERROR_EXPOSED');
    expect(rescueCodes).toContain('MISSING_ONE_CLICK_AUTO_RESCUE');
    expect(rescueCodes).toContain('MISSING_PREVENTIVE_TRAFFIC_LIGHT');

    // Rule 5a & 5b: MISSING_GHOST_COACHMARK + PASSIVE_PUPPY_AI_DETECTED
    const rCoachAndPuppy = auditTactileContextAndPopups({
      ...makeCalibratedAuditBaseline(),
      coachmark: {
        hasSpotlightCutout: false,
        hasTargetAnchor: false,
        stepProgressText: '',
      },
      coDirector: {
        message: 'Claro! Fiz tudo sem questionar exatamente como voce pediu!',
        scenarioHasRisks: true,
        riskDomainsPresent: ['copyright-legal', 'retention'],
      },
      rules: ['coachmark-codirector'],
    });
    const r5Codes = rCoachAndPuppy.violations.map((v) => v.code);
    expect(r5Codes).toContain('MISSING_GHOST_COACHMARK');
    expect(r5Codes).toContain('PASSIVE_PUPPY_AI_DETECTED');
  });

  it('auditLiveTactilePopupsWithDriver runs hybrid Playwright DOM+CV verification across all 5 rules with 0px cursor displacement', async () => {
    const srv = await startHtmlServer(buildInteractiveTactileHtml({ includeAllRules: true }));
    activeCleanups.push(srv.close);

    const unlockToken = 'stage10-live-tactile-unlock';
    const driver = new WebPlaywrightDriver({ postSessionUnlockToken: unlockToken });
    activeCleanups.push(() => driver.close());

    const { before, after, result } = await cursorGuard.assertCursorStatic(
      'auditLiveTactilePopupsWithDriver full verification',
      async () => {
        await driver.launch({
          url: srv.url,
          viewport: 'win150',
          headless: true,
        });

        return await auditLiveTactilePopupsWithDriver({
          driver,
          unlockToken,
          rightClickTarget: { x: 180, y: 180 },
          holdAbTarget: { x: 180, y: 380, durationMs: 200 },
          coDirector: {
            message:
              'Cuidado: esse corte remove o hook inicial e derruba a retencao nos primeiros 5 segundos. Sugiro manter os 2s de abertura como alternativa.',
            scenarioHasRisks: true,
            riskDomainsPresent: ['retention'],
          },
        });
      },
    );

    expect(after).toEqual(before);
    expect(result.passed, result.summary).toBe(true);
    expect(result.score0to100).toBe(100);
    expect(result.contextMenuSummary.detected).toBe(true);
    expect(result.contextMenuSummary.tiersPresent).toBe(3);
    expect(result.antiWallOfTextSummary.scoreBarCount).toBe(10);
    expect(result.appleDecisionSummary.checkboxCount).toBe(4);
    expect(result.appleDecisionSummary.holdAbDiffPercent).toBeGreaterThan(2.0);
    expect(result.autoRescueSummary.trafficLightStatus).toBe('ok');
    expect(result.coachmarkAndCoDirectorSummary.hasGhostCoachmark).toBe(true);
    expect(result.coachmarkAndCoDirectorSummary.coDirectorVerdict).toBe('principled-pushback');
  }, 45000);
});

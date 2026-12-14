import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { afterAll, describe, expect, it } from 'vitest';
import {
  WebPlaywrightDriver,
  type PostSessionGeometrySnapshot,
  type ResolvedViewport,
} from '../src/drivers/index.js';
import {
  BlindfoldError,
  auditAnalogDigitalCraft,
  auditWorkstationBayDensity,
  auditWorkstationBayDensityAcrossPresets,
} from '../src/jail/index.js';
import { drawRectFilled, drawTextOnPng } from '../src/utils/bitmapFont.js';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);

const cleanups: Array<() => Promise<void>> = [];

afterAll(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) {
      await fn().catch(() => {});
    }
  }
});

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

function makeResolvedViewport(
  width: number,
  height: number,
  scaleFactor = 1,
): ResolvedViewport {
  return {
    width,
    height,
    scaleFactor,
    dpiScalePercent: Math.round(scaleFactor * 100),
    label: `${width}x${height} @ ${Math.round(scaleFactor * 100)}%`,
  };
}

function makeBaseGeometry(
  width: number,
  height: number,
  overrides: Partial<PostSessionGeometrySnapshot> = {},
): PostSessionGeometrySnapshot {
  return {
    viewport: makeResolvedViewport(width, height),
    elementCount: 1,
    elements: [],
    chromePanels: [],
    containers: [],
    clickables: [],
    textNodes: [],
    floatingLayers: [],
    collectedAtIso: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * Draws a calibrated 40%-analog dark workstation PNG with:
 * - Persistent Top Master Bridge (44px) & Bottom Master Bridge (28px)
 * - 3 docked bays (Left Browser, Center Arrangement Well, Right Inspector) with 1px dividers
 * - Anodized bay plates (#242832) with 1px top specular bevel (#3d4452)
 * - Recessed dark well (#0a0c10)
 * - Segmented Pro Tools green/amber/ruby LED meters inside dark housing (#07080b) (~1.8% LED pixels)
 */
function buildCalibratedWorkstationPng(options?: {
  width?: number;
  height?: number;
  includeTopBridge?: boolean;
  includeBottomBridge?: boolean;
  includeSpecularBevel?: boolean;
  includeRecessedWell?: boolean;
  ledMode?: 'calibrated' | 'dead' | 'gamer' | 'warning' | 'no-housing';
  includeFatLightScrollbar?: boolean;
}): Buffer {
  const width = options?.width ?? 1280;
  const height = options?.height ?? 720;
  const includeTop = options?.includeTopBridge ?? true;
  const includeBottom = options?.includeBottomBridge ?? true;
  const includeBevel = options?.includeSpecularBevel ?? true;
  const includeWell = options?.includeRecessedWell ?? true;
  const ledMode = options?.ledMode ?? 'calibrated';
  const includeFatLightScrollbar = options?.includeFatLightScrollbar ?? false;

  const png = new PNG({ width, height });

  const plateColor = { r: 36, g: 40, b: 50, a: 255 }; // L* ~ 16.5
  const plateTopColor = { r: 44, g: 49, b: 60, a: 255 }; // L* ~ 20.5
  const bevelColor = { r: 66, g: 73, b: 86, a: 255 }; // L* ~ 30.8 (+14 L* above plate)
  const dividerColor = { r: 16, g: 18, b: 23, a: 255 };
  const wellColor = includeWell
    ? { r: 10, g: 12, b: 16, a: 255 } // L* ~ 3.6
    : plateColor;
  const housingColor = { r: 8, g: 10, b: 13, a: 255 };
  const unlitLedColor = { r: 22, g: 26, b: 33, a: 255 };
  const textColor = { r: 220, g: 226, b: 236, a: 255 };

  // Fill entire frame with anodized plate
  drawRectFilled(png, 0, 0, width, height, plateColor);

  const topH = includeTop ? 44 : 0;
  const botH = includeBottom ? 28 : 0;
  const workY0 = topH;
  const workH = height - topH - botH;

  if (includeTop) {
    drawRectFilled(png, 0, 0, width, topH - 1, plateTopColor);
    if (includeBevel) {
      drawRectFilled(png, 0, 0, width, 1, bevelColor);
    }
    drawRectFilled(png, 0, topH - 1, width, 1, dividerColor);
    drawTextOnPng(png, 'MASTER BRIDGE 128.0 BPM  00:02:14.08', 16, 14, textColor, 2, 1);
  }

  if (includeBottom) {
    const by = height - botH;
    drawRectFilled(png, 0, by, width, botH, plateTopColor);
    drawRectFilled(png, 0, by, width, 1, includeBevel ? bevelColor : dividerColor);
    drawTextOnPng(png, '48.0kHz  24-BIT  CPU 14%  SYNC LOCK', 16, by + 8, textColor, 2, 1);
  }

  // Left docked bay (0..220) + center bay (221..width-241) + right bay (width-240..width)
  const leftW = 220;
  const rightX = width - 240;
  const centerX = leftW + 1;
  const centerW = rightX - centerX - 1;

  if (includeBevel) {
    drawRectFilled(png, 0, workY0, leftW, 1, bevelColor);
    drawRectFilled(png, centerX, workY0, centerW, 1, bevelColor);
    drawRectFilled(png, rightX, workY0, 240, 1, bevelColor);
  }

  // Crisp 1px vertical dividers between docked bays
  drawRectFilled(png, leftW, workY0, 1, workH, dividerColor);
  drawRectFilled(png, rightX - 1, workY0, 1, workH, dividerColor);

  // Left bay UI text
  drawTextOnPng(png, 'RACK BROWSER', 14, workY0 + 14, textColor, 2, 1);
  drawTextOnPng(png, 'CH 01 DRUMS', 14, workY0 + 44, textColor, 2, 1);
  drawTextOnPng(png, 'CH 02 BASS', 14, workY0 + 68, textColor, 2, 1);

  // Center recessed well (arrangement / waveform cavity)
  const wellX = centerX + 12;
  const wellY = workY0 + 32;
  const wellW = Math.max(120, centerW - 24);
  const wellH = Math.max(120, workH - 48);
  drawRectFilled(png, wellX, wellY, wellW, wellH, wellColor);

  if (includeWell) {
    // Draw waveform / clip grid ticks inside recessed well
    for (let x = wellX + 24; x < wellX + wellW - 24; x += 64) {
      drawRectFilled(png, x, wellY + 8, 1, wellH - 16, { r: 22, g: 26, b: 34, a: 255 });
    }
  }

  // Right bay UI text & LED meter bank
  drawTextOnPng(png, 'MASTER METERS', rightX + 14, workY0 + 14, textColor, 2, 1);

  if (ledMode === 'calibrated' || ledMode === 'warning') {
    // Draw dark housing cavity with segmented Pro Tools green/amber/ruby LED bars
    const meterBoxX = rightX + 16;
    const meterBoxY = workY0 + 44;
    const meterBoxW = ledMode === 'warning' ? 200 : 160;
    const meterBoxH = ledMode === 'warning' ? 520 : 220;
    drawRectFilled(png, meterBoxX, meterBoxY, meterBoxW, meterBoxH, housingColor);

    const cols = ledMode === 'warning' ? 12 : 7;
    const segW = ledMode === 'warning' ? 12 : 14;
    const segH = ledMode === 'warning' ? 7 : 5;
    const segStepY = ledMode === 'warning' ? 9 : 7;
    const colGap = ledMode === 'warning' ? 16 : 20;

    for (let c = 0; c < cols; c++) {
      const sx = meterBoxX + 10 + c * colGap;
      const maxRows = Math.floor((meterBoxH - 20) / segStepY);
      for (let r = 0; r < maxRows; r++) {
        const sy = meterBoxY + meterBoxH - 12 - r * segStepY;
        const pct = r / maxRows;
        let segColor = unlitLedColor;
        if (ledMode === 'warning') {
          if (pct < 0.72) segColor = { r: 34, g: 197, b: 94, a: 255 };
          else if (pct < 0.88) segColor = { r: 245, g: 158, b: 11, a: 255 };
          else if (pct < 0.94) segColor = { r: 239, g: 68, b: 68, a: 255 };
        } else {
          if (pct < 0.52) segColor = { r: 34, g: 197, b: 94, a: 255 };
          else if (pct < 0.66) segColor = { r: 245, g: 158, b: 11, a: 255 };
          else if (pct < 0.72) segColor = { r: 239, g: 68, b: 68, a: 255 };
        }
        drawRectFilled(png, sx, sy, segW, segH, segColor);
      }
    }
  } else if (ledMode === 'gamer') {
    // > 8% glowing RGB neon clutter
    drawRectFilled(png, centerX + 20, workY0 + 40, Math.floor(width * 0.42), Math.floor(height * 0.35), {
      r: 0,
      g: 255,
      b: 140,
      a: 255,
    });
    drawRectFilled(png, centerX + 40, workY0 + 80, Math.floor(width * 0.25), Math.floor(height * 0.22), {
      r: 255,
      g: 20,
      b: 180,
      a: 255,
    });
  } else if (ledMode === 'no-housing') {
    // Solid bright green LEDs placed on a bright light grey surface (#9aa3b2, L* ~ 66) with NO dark housing
    drawRectFilled(png, rightX + 12, workY0 + 40, 210, 220, { r: 154, g: 163, b: 178, a: 255 });
    drawRectFilled(png, rightX + 36, workY0 + 64, 150, 120, { r: 34, g: 220, b: 94, a: 255 });
  }

  if (includeFatLightScrollbar) {
    // 16px bright default OS scrollbar on right edge
    drawRectFilled(png, width - 16, workY0, 16, workH, { r: 240, g: 242, b: 245, a: 255 });
    drawRectFilled(png, width - 14, workY0 + 20, 12, 90, { r: 193, g: 198, b: 205, a: 255 });
  }

  return PNG.sync.write(png);
}

/**
 * Draws a typical narrow centered SaaS web page PNG (wide empty lateral margins, rounded card).
 */
function buildNarrowWebPagePng(width = 1280, height = 720): Buffer {
  const png = new PNG({ width, height });
  const bg = { r: 15, g: 23, b: 42, a: 255 };
  const cardBg = { r: 30, g: 41, b: 59, a: 255 };
  const textColor = { r: 226, g: 232, b: 240, a: 255 };

  drawRectFilled(png, 0, 0, width, height, bg);

  const cardW = 540;
  const cardX = Math.floor((width - cardW) / 2);
  const cardY = 80;
  const cardH = 540;
  drawRectFilled(png, cardX, cardY, cardW, cardH, cardBg);

  // Carve 20px rounded corners on the card so CV corner detector picks up radius > 12px
  const r = 20;
  for (let dy = 0; dy < r; dy++) {
    for (let dx = 0; dx < r; dx++) {
      const dist = Math.hypot(r - dx, r - dy);
      if (dist > r) {
        drawRectFilled(png, cardX + dx, cardY + dy, 1, 1, bg);
        drawRectFilled(png, cardX + cardW - 1 - dx, cardY + dy, 1, 1, bg);
        drawRectFilled(png, cardX + dx, cardY + cardH - 1 - dy, 1, 1, bg);
        drawRectFilled(png, cardX + cardW - 1 - dx, cardY + cardH - 1 - dy, 1, 1, bg);
      }
    }
  }

  // Inflated 56px padding inside card
  drawTextOnPng(png, 'SaaS Hero Settings', cardX + 56, cardY + 56, textColor, 2, 1);
  return PNG.sync.write(png);
}

describe('Stage 9: v0.2.0 Workstation Bay Density, Analog-Digital Craft & MIT Preset Kits', () => {
  it('enforces ERR_REPO_JAIL_VIOLATION when running auditWorkstationBayDensityAcrossPresets while blind-locked', async () => {
    const srv = await startHtmlServer('<!doctype html><html><body><div>Locked</div></body></html>');
    cleanups.push(srv.close);

    const token = 'stage9-strict-token';
    const driver = new WebPlaywrightDriver({ postSessionUnlockToken: token });
    cleanups.push(() => driver.close());

    await driver.launch({
      url: srv.url,
      viewport: 'desktop1080p',
      headless: true,
    });

    await expect(
      auditWorkstationBayDensityAcrossPresets(driver, token, ['desktop1080p']),
    ).rejects.toMatchObject({
      code: 'ERR_REPO_JAIL_VIOLATION',
    });
  }, 20000);

  describe('WorkstationBayDensityEngine (Pure-CV + Multi-DPI Playwright)', () => {
    it('fails narrow centered SaaS web layout in pure-CV PNG mode with WEB_CENTERED_CONTAINER_WASTE, DOCKED_BAY_OCCUPANCY_BELOW_90, MISSING_CRISP_BAY_DIVIDERS, and WEB_PADDING_INFLATION', () => {
      const pngBuffer = buildNarrowWebPagePng(1280, 720);
      const report = auditWorkstationBayDensity({ pngBuffer });

      expect(report.analysisMode).toBe('pure-cv');
      expect(report.passed).toBe(false);
      expect(report.leftEmptyMarginRatio).toBeGreaterThan(0.15);
      expect(report.rightEmptyMarginRatio).toBeGreaterThan(0.15);
      expect(report.dockedBayOccupancyRatio).toBeLessThan(0.9);
      expect(report.crispDividerCount).toBe(0);

      const codes = report.violations.map((v) => v.code);
      expect(codes).toContain('WEB_CENTERED_CONTAINER_WASTE');
      expect(codes).toContain('DOCKED_BAY_OCCUPANCY_BELOW_90');
      expect(codes).toContain('MISSING_CRISP_BAY_DIVIDERS');
      expect(codes).toContain('WEB_PADDING_INFLATION');
    });

    it('fails narrow centered SaaS web layout in real Playwright DOM geometry (48px padding, 36px heading, 20px radius, 32px shadow)', async () => {
      const saasHtml = `<!doctype html><html><head><style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { width: 100vw; height: 100vh; background: #0f172a; color: #e2e8f0; font-family: Arial, sans-serif; overflow: hidden; }
        main.saas-wrap { width: 100%; height: 100%; display: flex; justify-content: center; align-items: center; }
        section.card {
          width: 680px;
          padding: 48px;
          background: #1e293b;
          border-radius: 20px;
          box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
        }
        h1 { font-size: 36px; margin-bottom: 16px; }
        .led-dot { width: 10px; height: 10px; border-radius: 50%; background: #22c55e; display: inline-block; }
      </style></head><body>
        <main class="saas-wrap">
          <section class="card">
            <h1>Audio Cloud Workspace</h1>
            <p>Centered web card with inflated SaaS spacing.</p>
            <span class="led-dot"></span>
          </section>
        </main>
      </body></html>`;

      const srv = await startHtmlServer(saasHtml);
      cleanups.push(srv.close);

      const token = 'stage9-saas-fail';
      const driver = new WebPlaywrightDriver({ postSessionUnlockToken: token });
      cleanups.push(() => driver.close());

      await driver.launch({
        url: srv.url,
        viewport: 'desktop1080p',
        headless: true,
      });
      driver.unlockPostSession(token);

      const frame = await driver.captureRgbaFrame();
      const geom = await driver.collectPostSessionGeometry(token);
      const report = auditWorkstationBayDensity({
        pngBuffer: frame.pngBuffer,
        viewport: frame,
        geometry: geom,
      });

      expect(report.analysisMode).toBe('hybrid-geometry');
      expect(report.passed).toBe(false);
      expect(report.leftEmptyMarginRatio).toBeGreaterThan(0.15);
      expect(report.rightEmptyMarginRatio).toBeGreaterThan(0.15);
      expect(report.dockedBayOccupancyRatio).toBeLessThan(0.9);
      expect(report.maxContainerPaddingPx).toBeGreaterThan(32);
      expect(report.maxHeadingFontSizePx).toBeGreaterThan(28);
      expect(report.maxStructuralRadiusPx).toBeGreaterThan(12);
      expect(report.maxDockedShadowBlurPx).toBeGreaterThan(24);

      const codes = report.violations.map((v) => v.code);
      expect(codes).toContain('WEB_CENTERED_CONTAINER_WASTE');
      expect(codes).toContain('DOCKED_BAY_OCCUPANCY_BELOW_90');
      expect(codes).toContain('WEB_PADDING_INFLATION');
    }, 25000);

    it('passes >= 90% docked bay partitioning with 1px-2px dividers across all 4 Windows DPI presets (1080p, 125%, 768p, 150%) and ignores <= 20px round LED dots', async () => {
      const presetCss = fs.readFileSync(
        path.join(REPO_ROOT, 'presets', 'workstation-analog-40.css'),
        'utf8',
      );
      const workstationHtml = `<!doctype html><html><head><style>${presetCss}
        .ws-bay-title { font-size: 13px; font-weight: 600; color: #e6ebf2; margin: 0; }
        .ws-meter-row { display: flex; gap: 10px; align-items: flex-end; height: 220px; padding: 8px; }
        .ws-meter-col { display: flex; flex-direction: column-reverse; gap: 2px; padding: 4px; background: #0a0c0f; border: 1px solid #040507; }
        .ws-led-cell { width: 12px; height: 6px; border-radius: 1px; background: #181c23; }
        .ws-led-cell.g { background: #22c55e; }
        .ws-led-cell.a { background: #f59e0b; }
        .ws-led-cell.r { background: #ef4444; }
        .ws-wave-bar { width: 100%; height: 14px; background: #141923; border-left: 2px solid #06b6d4; margin-bottom: 6px; }
      </style></head><body class="ws-workstation-shell">
        <header class="ws-top-bridge" data-ws-bridge="top">
          <div style="display:flex;align-items:center;gap:12px;">
            <span class="ws-led-dot ws-led-dot--active"></span>
            <strong style="font-size:13px;">STUDIO RACK PRO</strong>
          </div>
          <div style="display:flex;align-items:center;gap:16px;">
            <span class="ws-tabular">00:02:14.08</span>
            <span class="ws-tabular">128.0 BPM</span>
          </div>
        </header>
        <div class="ws-workspace">
          <section class="ws-bay ws-bay--left" data-bay="browser">
            <div class="ws-bay-header"><h2 class="ws-bay-title">Browser</h2><span class="ws-tabular">12</span></div>
            <div class="ws-well">
              <div style="padding:4px 0;">01 Kick Bus</div>
              <div style="padding:4px 0;">02 Snare Top</div>
              <div style="padding:4px 0;">03 Sub Bass</div>
            </div>
          </section>
          <div class="ws-divider-v" role="separator"></div>
          <section class="ws-bay ws-bay--main" data-bay="timeline">
            <div class="ws-bay-header"><h2 class="ws-bay-title">Arrangement</h2><span class="ws-tabular">-6.2 dB</span></div>
            <div class="ws-well" style="flex:1;">
              <div class="ws-wave-bar"></div>
              <div class="ws-wave-bar"></div>
              <div class="ws-wave-bar"></div>
            </div>
          </section>
          <div class="ws-divider-v" role="separator"></div>
          <section class="ws-bay ws-bay--right" data-bay="inspector">
            <div class="ws-bay-header"><h2 class="ws-bay-title">Master Meters</h2><span class="ws-tabular">48000 Hz</span></div>
            <div class="ws-well">
              <div class="ws-meter-row">
                ${Array.from({ length: 6 })
                  .map(
                    () => `<div class="ws-meter-col">
                      ${Array.from({ length: 22 })
                        .map((_, idx) => {
                          const cls =
                            idx < 12
                              ? 'g'
                              : idx < 16
                                ? 'a'
                                : idx < 18
                                  ? 'r'
                                  : '';
                          return `<span class="ws-led-cell ${cls}"></span>`;
                        })
                        .join('')}
                    </div>`,
                  )
                  .join('')}
              </div>
            </div>
          </section>
        </div>
        <footer class="ws-bottom-bridge" data-ws-bridge="bottom">
          <span class="ws-tabular">48.0 kHz / 24-BIT</span>
          <span class="ws-tabular">CPU 14%</span>
        </footer>
      </body></html>`;

      const srv = await startHtmlServer(workstationHtml);
      cleanups.push(srv.close);

      const token = 'stage9-multi-dpi-pass';
      const driver = new WebPlaywrightDriver({ postSessionUnlockToken: token });
      cleanups.push(() => driver.close());

      await driver.launch({
        url: srv.url,
        viewport: 'desktop1080p',
        headless: true,
      });
      driver.unlockPostSession(token);

      const multiReport = await auditWorkstationBayDensityAcrossPresets(
        driver,
        token,
      );

      expect(multiReport.presets).toHaveLength(4);
      expect(multiReport.presets.map((p) => p.presetName)).toEqual([
        'desktop1080p',
        'win125',
        'laptop768p',
        'win150',
      ]);
      expect(multiReport.passed, multiReport.summary).toBe(true);
      expect(multiReport.totalViolations).toBe(0);
      expect(multiReport.overallScore0to100).toBe(100);

      for (const entry of multiReport.presets) {
        expect(entry.report.dockedBayOccupancyRatio).toBeGreaterThanOrEqual(0.9);
        expect(entry.report.crispDividerCount).toBeGreaterThanOrEqual(2);
        expect(entry.report.leftEmptyMarginRatio).toBeLessThanOrEqual(0.15);
        expect(entry.report.rightEmptyMarginRatio).toBeLessThanOrEqual(0.15);
        expect(entry.report.maxStructuralRadiusPx).toBeLessThanOrEqual(12);
        expect(entry.report.maxContainerPaddingPx).toBeLessThanOrEqual(32);
        expect(entry.report.maxHeadingFontSizePx).toBeLessThanOrEqual(28);
      }

      // Also verify pure-CV PNG pass on the calibrated 1280x720 frame
      const pureCvPass = auditWorkstationBayDensity({
        pngBuffer: buildCalibratedWorkstationPng({ width: 1280, height: 720 }),
      });
      expect(pureCvPass.passed, pureCvPass.summary).toBe(true);
      expect(pureCvPass.dockedBayOccupancyRatio).toBeGreaterThanOrEqual(0.9);
      expect(pureCvPass.crispDividerCount).toBeGreaterThanOrEqual(2);
    }, 35000);
  });

  describe('AnalogDigitalCraftAuditor (40%-Analog Craft, LED Budget, Bridges, Tabular Nums, Scrollbars)', () => {
    it('passes a calibrated 40%-analog workstation PNG frame in pure-CV mode', () => {
      const pngBuffer = buildCalibratedWorkstationPng({
        width: 1280,
        height: 720,
        ledMode: 'calibrated',
      });
      const report = auditAnalogDigitalCraft({ pngBuffer });

      expect(report.analysisMode).toBe('pure-cv');
      expect(report.passed, report.summary).toBe(true);
      expect(report.score0to100).toBe(100);
      expect(report.anodizedPlateLuminance).toBeGreaterThanOrEqual(10);
      expect(report.anodizedPlateLuminance).toBeLessThanOrEqual(28);
      expect(report.recessedWellLuminance).toBeLessThanOrEqual(12);
      expect(report.plateWellDeltaL).toBeGreaterThanOrEqual(3.0);
      expect(report.hasSpecularTopBevel).toBe(true);
      expect(report.emissiveLedPixelPercent).toBeGreaterThanOrEqual(0.25);
      expect(report.emissiveLedPixelPercent).toBeLessThanOrEqual(5.0);
      expect(report.ledDarkHousingRatio).toBeGreaterThanOrEqual(0.65);
      expect(report.hasTopMasterBridge).toBe(true);
      expect(report.hasBottomMasterBridge).toBe(true);
      expect(report.hasThinDarkScrollbar).toBe(true);
      expect(report.violations).toHaveLength(0);
    });

    it('fails DEAD_TELEMETRY (0% LED), RGB_GAMER_POLLUTION (>8% LED), LED_BUDGET_WARNING (5%-8%), and LED_MISSING_DARK_HOUSING', () => {
      const deadReport = auditAnalogDigitalCraft({
        pngBuffer: buildCalibratedWorkstationPng({ ledMode: 'dead' }),
      });
      expect(deadReport.passed).toBe(false);
      expect(deadReport.emissiveLedPixelPercent).toBeLessThan(0.05);
      expect(deadReport.violations.map((v) => v.code)).toContain('DEAD_TELEMETRY');

      const gamerReport = auditAnalogDigitalCraft({
        pngBuffer: buildCalibratedWorkstationPng({ ledMode: 'gamer' }),
      });
      expect(gamerReport.passed).toBe(false);
      expect(gamerReport.emissiveLedPixelPercent).toBeGreaterThan(8.0);
      expect(gamerReport.violations.map((v) => v.code)).toContain('RGB_GAMER_POLLUTION');

      const warnReport = auditAnalogDigitalCraft({
        pngBuffer: buildCalibratedWorkstationPng({ ledMode: 'warning' }),
      });
      expect(warnReport.passed).toBe(false);
      expect(warnReport.emissiveLedPixelPercent).toBeGreaterThan(5.0);
      expect(warnReport.emissiveLedPixelPercent).toBeLessThanOrEqual(8.0);
      expect(warnReport.violations.map((v) => v.code)).toContain('LED_BUDGET_WARNING');

      const noHousingReport = auditAnalogDigitalCraft({
        pngBuffer: buildCalibratedWorkstationPng({ ledMode: 'no-housing' }),
      });
      expect(noHousingReport.passed).toBe(false);
      expect(noHousingReport.ledDarkHousingRatio).toBeLessThan(0.65);
      expect(noHousingReport.violations.map((v) => v.code)).toContain(
        'LED_MISSING_DARK_HOUSING',
      );
    });

    it('fails FLAT_WEB_SURFACE_NO_RECESS, MISSING_SPECULAR_TOP_BEVEL, MISSING_MASTER_TELEMETRY_BRIDGE, and FAT_LIGHT_SCROLLBAR_DETECTED', () => {
      const flatReport = auditAnalogDigitalCraft({
        pngBuffer: buildCalibratedWorkstationPng({ includeRecessedWell: false }),
      });
      expect(flatReport.passed).toBe(false);
      expect(flatReport.violations.map((v) => v.code)).toContain(
        'FLAT_WEB_SURFACE_NO_RECESS',
      );

      const noBevelReport = auditAnalogDigitalCraft({
        pngBuffer: buildCalibratedWorkstationPng({ includeSpecularBevel: false }),
      });
      expect(noBevelReport.passed).toBe(false);
      expect(noBevelReport.hasSpecularTopBevel).toBe(false);
      expect(noBevelReport.violations.map((v) => v.code)).toContain(
        'MISSING_SPECULAR_TOP_BEVEL',
      );

      const noBridgesReport = auditAnalogDigitalCraft({
        pngBuffer: buildCalibratedWorkstationPng({
          includeTopBridge: false,
          includeBottomBridge: false,
        }),
      });
      expect(noBridgesReport.passed).toBe(false);
      expect(noBridgesReport.hasTopMasterBridge).toBe(false);
      expect(noBridgesReport.hasBottomMasterBridge).toBe(false);
      expect(noBridgesReport.violations.map((v) => v.code)).toContain(
        'MISSING_MASTER_TELEMETRY_BRIDGE',
      );

      const fatScrollReport = auditAnalogDigitalCraft({
        pngBuffer: buildCalibratedWorkstationPng({
          includeFatLightScrollbar: true,
        }),
      });
      expect(fatScrollReport.passed).toBe(false);
      expect(fatScrollReport.hasThinDarkScrollbar).toBe(false);
      expect(fatScrollReport.violations.map((v) => v.code)).toContain(
        'FAT_LIGHT_SCROLLBAR_DETECTED',
      );
    });

    it('fails MISSING_TABULAR_NUMS when numeric readouts lack tabular-nums in Playwright geometry and passes calibrated workstation HTML', async () => {
      const presetCss = fs.readFileSync(
        path.join(REPO_ROOT, 'presets', 'workstation-analog-40.css'),
        'utf8',
      );

      // Failing HTML: numeric readouts use Arial without tabular-nums + missing bottom bridge
      const badNumsHtml = `<!doctype html><html><head><style>${presetCss}
        .bad-num { font-family: Arial, sans-serif; font-variant-numeric: normal; font-size: 14px; color: #e6ebf2; }
      </style></head><body style="margin:0;width:1280px;height:720px;background:#22262e;color:#e6ebf2;overflow:hidden;">
        <header class="ws-top-bridge" data-ws-bridge="top">
          <span>MIXER</span>
          <span class="bad-num">00:01:44.20</span>
          <span class="bad-num">-12.4 dB</span>
        </header>
        <div class="ws-workspace" style="height:676px;">
          <section class="ws-bay ws-bay--main">
            <div class="ws-well" style="height:560px;">
              <span class="bad-num">128.0 BPM</span>
            </div>
          </section>
        </div>
      </body></html>`;

      const srvBad = await startHtmlServer(badNumsHtml);
      cleanups.push(srvBad.close);

      const token = 'stage9-craft-geom';
      const driverBad = new WebPlaywrightDriver({ postSessionUnlockToken: token });
      cleanups.push(() => driverBad.close());
      await driverBad.launch({
        url: srvBad.url,
        viewport: { width: 1280, height: 720, scaleFactor: 1 },
        headless: true,
      });
      driverBad.unlockPostSession(token);
      const badFrame = await driverBad.captureRgbaFrame();
      const badGeom = await driverBad.collectPostSessionGeometry(token);

      expect(badGeom.workstationMeta?.hasTabularNums).toBe(false);
      expect(badGeom.workstationMeta?.numericElementCount).toBeGreaterThanOrEqual(2);

      const badCraft = auditAnalogDigitalCraft({
        pngBuffer: badFrame.pngBuffer,
        viewport: badFrame,
        geometry: badGeom,
      });
      expect(badCraft.passed).toBe(false);
      expect(badCraft.hasTabularNums).toBe(false);
      const badCodes = badCraft.violations.map((v) => v.code);
      expect(badCodes).toContain('MISSING_TABULAR_NUMS');
      expect(badCodes).toContain('MISSING_MASTER_TELEMETRY_BRIDGE');

      // Passing Playwright HTML using workstation-analog-40.css
      const goodHtml = `<!doctype html><html><head><style>${presetCss}
        .ws-meter-row { display: flex; gap: 14px; align-items: flex-end; height: 320px; padding: 8px; }
        .ws-meter-col { display: flex; flex-direction: column-reverse; gap: 3px; padding: 6px; background: #0a0c0f; border: 1px solid #040507; }
        .ws-led-seg { width: 14px; height: 7px; }
      </style></head><body class="ws-workstation-shell">
        <header class="ws-top-bridge" data-ws-bridge="top">
          <div style="display:flex;align-items:center;gap:10px;">
            <span class="ws-led-dot ws-led-dot--active"></span>
            <strong>CONSOLE 40</strong>
          </div>
          <div style="display:flex;align-items:center;gap:16px;">
            <span class="ws-tabular">00:02:14.08</span>
            <span class="ws-tabular">128.0 BPM</span>
          </div>
        </header>
        <div class="ws-workspace">
          <section class="ws-bay ws-bay--left" data-bay="browser">
            <div class="ws-bay-header"><span>Channels</span><span class="ws-tabular">08</span></div>
            <div class="ws-well" style="flex:1;">
              <div>CH 01 Drums</div>
              <div>CH 02 Bass</div>
            </div>
          </section>
          <div class="ws-divider-v"></div>
          <section class="ws-bay ws-bay--main" data-bay="timeline">
            <div class="ws-bay-header"><span>Timeline Well</span><span class="ws-tabular">-6.2 dB</span></div>
            <div class="ws-well" style="flex:1;"></div>
          </section>
          <div class="ws-divider-v"></div>
          <section class="ws-bay ws-bay--right" data-bay="meters">
            <div class="ws-bay-header"><span>Output</span><span class="ws-tabular">-0.8 dB</span></div>
            <div class="ws-well" style="flex:1;">
              <div class="ws-meter-row">
                ${Array.from({ length: 8 })
                  .map(
                    () => `<div class="ws-meter-col">
                      ${Array.from({ length: 28 })
                        .map((_, idx) => {
                          const cls =
                            idx < 14
                              ? 'ws-led-seg--green'
                              : idx < 19
                                ? 'ws-led-seg--amber'
                                : idx < 22
                                  ? 'ws-led-seg--ruby'
                                  : 'ws-led-seg--unlit';
                          return `<span class="ws-led-seg ${cls}"></span>`;
                        })
                        .join('')}
                    </div>`,
                  )
                  .join('')}
              </div>
            </div>
          </section>
        </div>
        <footer class="ws-bottom-bridge" data-ws-bridge="bottom">
          <span class="ws-tabular">48000 Hz</span>
          <span class="ws-tabular">CPU 12%</span>
        </footer>
      </body></html>`;

      const srvGood = await startHtmlServer(goodHtml);
      cleanups.push(srvGood.close);

      const driverGood = new WebPlaywrightDriver({ postSessionUnlockToken: token });
      cleanups.push(() => driverGood.close());
      await driverGood.launch({
        url: srvGood.url,
        viewport: { width: 1280, height: 720, scaleFactor: 1 },
        headless: true,
      });
      driverGood.unlockPostSession(token);
      const goodFrame = await driverGood.captureRgbaFrame();
      const goodGeom = await driverGood.collectPostSessionGeometry(token);

      expect(goodGeom.workstationMeta?.hasTopMasterBridge).toBe(true);
      expect(goodGeom.workstationMeta?.hasBottomMasterBridge).toBe(true);
      expect(goodGeom.workstationMeta?.hasTabularNums).toBe(true);
      expect(goodGeom.workstationMeta?.hasCustomDarkScrollbar).toBe(true);
      expect(goodGeom.workstationMeta?.detectedWideLightScrollbar).toBe(false);

      const goodCraft = auditAnalogDigitalCraft({
        pngBuffer: goodFrame.pngBuffer,
        viewport: goodFrame,
        geometry: goodGeom,
      });
      expect(goodCraft.passed, goodCraft.summary).toBe(true);
      expect(goodCraft.score0to100).toBe(100);
      expect(goodCraft.hasTabularNums).toBe(true);
      expect(goodCraft.hasThinDarkScrollbar).toBe(true);
      expect(goodCraft.hasTopMasterBridge).toBe(true);
      expect(goodCraft.hasBottomMasterBridge).toBe(true);
      expect(goodCraft.hasSpecularTopBevel).toBe(true);
    }, 30000);

    it('detects synthetic geometry numeric readouts even if workstationMeta is omitted', () => {
      const pngBuffer = buildCalibratedWorkstationPng({
        width: 1280,
        height: 720,
      });
      const geom = makeBaseGeometry(1280, 720, {
        elements: [
          {
            tag: 'span',
            x: 100,
            y: 10,
            width: 80,
            height: 20,
            fontSizePx: 14,
            lineHeightPx: 18,
            paddingTopPx: 0,
            paddingRightPx: 0,
            paddingBottomPx: 0,
            paddingLeftPx: 0,
            marginTopPx: 0,
            marginRightPx: 0,
            marginBottomPx: 0,
            marginLeftPx: 0,
            overflowX: 'visible',
            overflowY: 'visible',
            isClipped: false,
            zIndex: 'auto',
            fontVariantNumeric: 'normal',
            fontFamily: 'Arial, sans-serif',
          },
        ],
        textNodes: [
          {
            text: '00:01:24.00',
            box: { x: 100, y: 10, width: 80, height: 20 },
            scrollWidth: 80,
            clientWidth: 80,
            hasEllipsisOverflow: false,
          },
        ],
      });

      const report = auditAnalogDigitalCraft({ pngBuffer, geometry: geom });
      expect(report.passed).toBe(false);
      expect(report.violations.map((v) => v.code)).toContain('MISSING_TABULAR_NUMS');
    });
  });

  describe('Proprietary Free-Use Preset Kits (presets/workstation-analog-40.css & .qss)', () => {
    it('validates presets/workstation-analog-40.css and presets/workstation-analog-40.qss exist, carry Proprietary Free-Use headers, and include all required tokens/selectors', () => {
      const cssPath = path.join(REPO_ROOT, 'presets', 'workstation-analog-40.css');
      const qssPath = path.join(REPO_ROOT, 'presets', 'workstation-analog-40.qss');

      expect(fs.existsSync(cssPath)).toBe(true);
      expect(fs.existsSync(qssPath)).toBe(true);

      const css = fs.readFileSync(cssPath, 'utf8');
      const qss = fs.readFileSync(qssPath, 'utf8');

      expect(css).toContain('Copyright (c) 2026 Erick Henke — Proprietary Free-Use License (SEE LICENSE IN LICENSE)');
      expect(css).not.toContain('MIT License');
      expect(css).toContain('--ws-plate');
      expect(css).toContain('--ws-well');
      expect(css).toContain('.ws-top-bridge');
      expect(css).toContain('.ws-bottom-bridge');
      expect(css).toContain('.ws-tabular');
      expect(css).toContain('tabular-nums');
      expect(css).toContain('::-webkit-scrollbar');
      expect(css).toContain('6px');
      expect(css).toContain('.ws-led-housing');
      expect(css).toContain('.ws-led-seg--green');
      expect(css).toContain('.ws-led-seg--amber');
      expect(css).toContain('.ws-led-seg--ruby');
      expect(css).toContain('.ws-context-menu');
      expect(css).toContain('.ws-cherry-pick-sheet');
      expect(css).toContain('.ws-ghost-coachmark');
      expect(css).toContain('prefers-reduced-motion: reduce');
      expect(css).not.toMatch(/transition\s*:\s*all\b/i);
      expect(css).not.toMatch(/scale\s*\(\s*0\s*\)/i);

      expect(qss).toContain('Copyright (c) 2026 Erick Henke — Proprietary Free-Use License (SEE LICENSE IN LICENSE)');
      expect(qss).not.toContain('MIT License');
      expect(qss).toContain('QSplitter::handle');
      expect(qss).toContain('QScrollBar:vertical');
      expect(qss).toContain('width: 8px');
      expect(qss).toContain('QFrame#AnodizedBay');
      expect(qss).toContain('QFrame#RecessedWell');
      expect(qss).toContain('QProgressBar');
      expect(qss).toContain('QProgressBar::chunk');
      expect(qss).toContain('QMenu');
      expect(qss).toContain('QToolBar');
      expect(qss).toContain('QStatusBar');
    });
  });
});

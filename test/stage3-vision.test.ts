import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, describe, expect, it } from 'vitest';
import { WebPlaywrightDriver } from '../src/drivers/index.js';
import { BlindfoldError, computeDHash64 } from '../src/jail/index.js';
import { drawRectFilled, drawTextOnPng } from '../src/utils/bitmapFont.js';
import {
  CANONICAL_QUADRANTS,
  QuadrantScanTracker,
  SquintGate,
  analyzeBiologicalSquint,
  classifyPointQuadrant,
  classifyScanTime,
  createGaussianKernel1D,
  deltaE76,
  evaluatePrimaryCtaInSquint,
  focusQuadrantHd,
  gaussianBlur2D,
  generateOverviewPng,
  getAllQuadrantBounds,
  labChroma,
  relativeLuminance,
  scoreButtonCamouflage,
  srgbToLab,
  wcagContrastRatio,
} from '../src/vision/index.js';

const tempPaths: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempPaths.push(dir);
  return dir;
}

function renderSolidPng(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
): PNG {
  const png = new PNG({ width, height });
  drawRectFilled(png, 0, 0, width, height, { r, g, b, a: 255 });
  return png;
}

function buildStandoutCtaScenePng(): {
  pngBuffer: Buffer;
  ctaBox: { x: number; y: number; width: number; height: number };
} {
  const png = renderSolidPng(1280, 720, 22, 24, 29); // #16181D dark UI

  // Subtle muted chrome header & sidebar so it's a realistic dark workspace
  drawRectFilled(png, 0, 0, 1280, 56, { r: 27, g: 30, b: 37, a: 255 });
  drawRectFilled(png, 0, 56, 220, 664, { r: 25, g: 28, b: 34, a: 255 });

  // Isolated vivid orange primary CTA (#FF6B1A, 156x44) with crisp white label "Export Video"
  const ctaBox = { x: 562, y: 338, width: 156, height: 44 };
  drawRectFilled(png, ctaBox.x, ctaBox.y, ctaBox.width, ctaBox.height, {
    r: 255,
    g: 107,
    b: 26,
    a: 255,
  });
  drawTextOnPng(
    png,
    'Export Video',
    ctaBox.x + 22,
    ctaBox.y + 18,
    { r: 255, g: 255, b: 255, a: 255 },
    1,
    1,
  );

  return { pngBuffer: PNG.sync.write(png), ctaBox };
}

function buildCamouflagedHerdScenePng(): {
  pngBuffer: Buffer;
  targetBox: { x: number; y: number; width: number; height: number };
} {
  const png = renderSolidPng(1280, 720, 37, 40, 48); // #252830

  // Distracting high-contrast hero & alert banners elsewhere on screen
  drawRectFilled(png, 740, 180, 460, 220, { r: 245, g: 248, b: 255, a: 255 });
  drawRectFilled(png, 770, 210, 180, 52, { r: 239, g: 68, b: 68, a: 255 });
  drawRectFilled(png, 770, 290, 380, 70, { r: 34, g: 197, b: 94, a: 255 });
  drawRectFilled(png, 60, 200, 300, 160, { r: 250, g: 204, b: 21, a: 255 });

  // 13 identical tiny 11px-tall gray buttons (#2E323A on #252830) in a horizontal toolbar
  // (target + 12 identical gray siblings)
  const btnW = 64;
  const btnH = 11;
  const gap = 10;
  const startX = 48;
  const startY = 36;

  let targetBox = { x: startX, y: startY, width: btnW, height: btnH };

  for (let i = 0; i < 13; i++) {
    const bx = startX + i * (btnW + gap);
    const by = startY;
    drawRectFilled(png, bx, by, btnW, btnH, { r: 46, g: 50, b: 58, a: 255 }); // #2E323A
    drawTextOnPng(
      png,
      `T${i}`,
      bx + 6,
      by + 2,
      { r: 120, g: 128, b: 142, a: 255 },
      1,
      1,
    );
    if (i === 5) {
      targetBox = { x: bx, y: by, width: btnW, height: btnH };
    }
  }

  return { pngBuffer: PNG.sync.write(png), targetBox };
}

async function startHtmlTestServer(html: string): Promise<{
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
  const url = `http://127.0.0.1:${addr.port}`;

  return {
    url,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

afterAll(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn().catch(() => {});
  }
  for (const dir of tempPaths) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Stage 3 Human-Eye Biological Vision & Camouflage Engine', () => {
  describe('colorMath', () => {
    it('computes exact WCAG 2.1 luminance and contrast ratios', () => {
      expect(relativeLuminance(0, 0, 0)).toBe(0);
      expect(relativeLuminance(255, 255, 255)).toBeCloseTo(1, 6);

      const bw = wcagContrastRatio(
        { r: 255, g: 255, b: 255 },
        { r: 0, g: 0, b: 0 },
      );
      expect(bw).toBeCloseTo(21, 5);

      const orangeVsDark = wcagContrastRatio(
        { r: 255, g: 107, b: 26 },
        { r: 22, g: 24, b: 29 },
      );
      expect(orangeVsDark).toBeGreaterThan(6.0);

      const grayVsDark = wcagContrastRatio(
        { r: 46, g: 50, b: 58 },
        { r: 37, g: 40, b: 48 },
      );
      expect(grayVsDark).toBeLessThan(1.3);
    });

    it('computes CIELAB (L*, a*, b*), deltaE76, and chroma accurately', () => {
      const black = srgbToLab(0, 0, 0);
      const white = srgbToLab(255, 255, 255);
      const orange = srgbToLab(255, 107, 26);

      expect(black.l).toBeCloseTo(0, 4);
      expect(white.l).toBeCloseTo(100, 2);
      expect(Math.abs(white.a)).toBeLessThan(0.1);
      expect(Math.abs(white.b)).toBeLessThan(0.1);

      expect(deltaE76(black, white)).toBeCloseTo(100, 1);
      expect(labChroma(orange)).toBeGreaterThan(75);
      expect(labChroma(white)).toBeLessThan(0.1);
    });

    it('performs normalized separable 2D Gaussian blur preserving channel sum', () => {
      const kernel = createGaussianKernel1D(2.0);
      const kernelSum = kernel.reduce((acc, v) => acc + v, 0);
      expect(kernelSum).toBeCloseTo(1.0, 5);

      const w = 21;
      const h = 21;
      const impulse = new Float32Array(w * h);
      impulse[10 * w + 10] = 100.0;

      const blurred = gaussianBlur2D(impulse, w, h, 2.0);
      let sum = 0;
      for (let i = 0; i < blurred.length; i++) {
        sum += blurred[i] ?? 0;
      }
      expect(sum).toBeCloseTo(100.0, 2);
      expect(blurred[10 * w + 10]!).toBeGreaterThan(blurred[10 * w + 12]!);
      expect(blurred[10 * w + 12]!).toBeGreaterThan(blurred[10 * w + 15]!);
    });
  });

  describe('QuadrantScanTax', () => {
    it('partitions viewport cleanly into 5 canonical quadrants and maps HD crops + overview', async () => {
      const bounds = getAllQuadrantBounds(1280, 720);
      let totalArea = 0;
      for (const q of CANONICAL_QUADRANTS) {
        const b = bounds[q];
        expect(b.width).toBeGreaterThan(0);
        expect(b.height).toBeGreaterThan(0);
        totalArea += b.width * b.height;
      }
      expect(totalArea).toBe(1280 * 720);
      expect(classifyPointQuadrant(640, 20, 1280, 720)).toBe('top-bar');
      expect(classifyPointQuadrant(80, 360, 1280, 720)).toBe('left-rail');
      expect(classifyPointQuadrant(640, 360, 1280, 720)).toBe('center-stage');
      expect(classifyPointQuadrant(1200, 360, 1280, 720)).toBe(
        'right-inspector',
      );
      expect(classifyPointQuadrant(640, 700, 1280, 720)).toBe('bottom-dock');

      const { pngBuffer } = buildStandoutCtaScenePng();
      const overview = await generateOverviewPng(pngBuffer, 640);
      expect(overview.width).toBe(640);
      expect(overview.height).toBe(360);
      expect(overview.originalWidth).toBe(1280);
      expect(overview.originalHeight).toBe(720);

      const focused = await focusQuadrantHd(pngBuffer, 'center-stage');
      const centerBounds = bounds['center-stage'];
      expect(focused.originX).toBe(centerBounds.x);
      expect(focused.originY).toBe(centerBounds.y);
      expect(focused.width).toBe(centerBounds.width);
      expect(focused.height).toBe(centerBounds.height);
      expect(focused.ruledPngBuffer).not.toBeNull();

      const cropPng = PNG.sync.read(focused.pngBuffer);
      expect(cropPng.width).toBe(centerBounds.width);
      expect(cropPng.height).toBe(centerBounds.height);

      // Verify global coordinate mapping hits exact orange pixel on the CTA
      const localCtaX = 600 - focused.originX;
      const localCtaY = 360 - focused.originY;
      const mapped = focused.mapLocalToGlobal(localCtaX, localCtaY);
      expect(mapped).toEqual({ x: 600, y: 360 });
    });

    it('charges realistic scan times and classifies INSTANT, SEARCHED, and BURIED', () => {
      const dir = makeTempDir('blindfold-scan-');
      const stateFile = path.join(dir, 'scan-tracker.json');

      const tracker = new QuadrantScanTracker();

      // Search 1: overview (0.4s) + center-stage (0.8s) = 1.2s -> INSTANT
      tracker.beginSearch('Primary CTA');
      expect(tracker.recordQuadrantFocus('center-stage')).toBeCloseTo(1.2, 5);
      const s1 = tracker.completeSearch('Primary CTA');
      expect(s1.totalScanSeconds).toBeCloseTo(1.2, 5);
      expect(s1.classification).toBe('INSTANT');

      // Search 2: overview (0.4s) + bottom-dock (1.4s) = 1.8s -> SEARCHED
      tracker.recordOverview('Footer Action');
      expect(tracker.recordQuadrantFocus('bottom-dock')).toBeCloseTo(1.8, 5);
      const s2 = tracker.completeSearch('Footer Action');
      expect(s2.classification).toBe('SEARCHED');

      // Search 3: overview (0.4) + top-bar (0.8) + left-rail (1.1 + 0.9) = 3.2s -> SEARCHED
      tracker.beginSearch('Sidebar Filter');
      tracker.recordQuadrantFocus('top-bar');
      expect(tracker.recordQuadrantFocus('left-rail')).toBeCloseTo(3.2, 5);
      const s3 = tracker.completeSearch('Sidebar Filter');
      expect(s3.classification).toBe('SEARCHED');

      // Search 4: multi-quadrant hunt > 4.0s -> BURIED
      tracker.beginSearch('Buried Settings');
      tracker.recordQuadrantFocus('top-bar'); // 1.2s
      tracker.recordQuadrantFocus('left-rail'); // 3.2s
      expect(tracker.recordQuadrantFocus('right-inspector')).toBeCloseTo(
        5.2,
        5,
      ); // 3.2 + 1.1 + 0.9 = 5.2s
      const s4 = tracker.completeSearch('Buried Settings');
      expect(s4.classification).toBe('BURIED');

      expect(classifyScanTime(1.59)).toBe('INSTANT');
      expect(classifyScanTime(1.6)).toBe('SEARCHED');
      expect(classifyScanTime(4.0)).toBe('SEARCHED');
      expect(classifyScanTime(4.01)).toBe('BURIED');

      tracker.save(stateFile);
      const reloaded = QuadrantScanTracker.load(stateFile);
      expect(reloaded.getCompletedSearches()).toHaveLength(4);
      expect(reloaded.getCompletedSearches()[3]?.classification).toBe('BURIED');
    });
  });

  describe('BiologicalSquintEngine & SquintGate', () => {
    it('enforces 1st-visit squint-before-look per screen dHash and persists state', () => {
      const dir = makeTempDir('blindfold-squint-');
      const gateFile = path.join(dir, 'squint-gate.json');

      const { pngBuffer: sceneA } = buildStandoutCtaScenePng();
      const { pngBuffer: sceneB } = buildCamouflagedHerdScenePng();

      const gate = new SquintGate();
      expect(() => gate.assertCanLook(sceneA)).toThrowError(BlindfoldError);
      try {
        gate.assertCanLook(sceneA);
      } catch (err) {
        expect(err).toBeInstanceOf(BlindfoldError);
        expect((err as BlindfoldError).code).toBe('ERR_SQUINT_REQUIRED_FIRST');
      }

      const dHashA = gate.recordSquint(sceneA);
      expect(dHashA).toBe(computeDHash64(sceneA));
      expect(gate.assertCanLook(sceneA)).toBe(dHashA);

      // Different screen still blocked until squinted
      expect(() => gate.assertCanLook(sceneB)).toThrowError(BlindfoldError);

      gate.save(gateFile);
      const reloaded = SquintGate.load(gateFile);
      expect(reloaded.hasSquinted(sceneA)).toBe(true);
      expect(reloaded.hasSquinted(sceneB)).toBe(false);
    });

    it('scores isolated vivid orange CTA >= 88 STANDOUT and Top-3 in squint (programmatic 1280x720)', async () => {
      const { pngBuffer, ctaBox } = buildStandoutCtaScenePng();

      const squint = await analyzeBiologicalSquint(pngBuffer);
      expect(squint.blurSigma).toBeCloseTo(720 * 0.009, 4);

      const squintImg = PNG.sync.read(squint.squintPngBuffer);
      expect(squintImg.width).toBe(1280);
      expect(squintImg.height).toBe(720);

      const saliencyImg = PNG.sync.read(squint.saliencyPngBuffer);
      expect(saliencyImg.width).toBe(1280);
      expect(saliencyImg.height).toBe(720);
      expect(squint.peaks.length).toBeGreaterThanOrEqual(1);

      const ctaSquint = evaluatePrimaryCtaInSquint(squint, ctaBox);
      expect(ctaSquint.matched).toBe(true);
      expect(ctaSquint.flags).toEqual([]);
      expect(ctaSquint.matchedPeakRanks[0]).toBeLessThanOrEqual(3);

      // Auto-detected bounds (no targetBounds passed!)
      const autoReport = scoreButtonCamouflage(
        pngBuffer,
        { x: ctaBox.x + 78, y: ctaBox.y + 22 },
        { labelText: 'Export Video' },
      );
      expect(autoReport.autoDetectedBounds).toBe(true);
      expect(autoReport.detectedBounds.width).toBeGreaterThanOrEqual(150);
      expect(autoReport.detectedBounds.height).toBeGreaterThanOrEqual(40);
      expect(autoReport.findabilityScore).toBeGreaterThanOrEqual(88);
      expect(autoReport.verdict).toBe('STANDOUT');
      expect(autoReport.metrics.identicalSiblingCount).toBe(0);
      expect(autoReport.flags).toEqual([]);
    });

    it('scores camouflaged 11px button with 12 identical gray siblings <= 35 CAMOUFLAGED and loses in squint (programmatic 1280x720)', async () => {
      const { pngBuffer, targetBox } = buildCamouflagedHerdScenePng();

      const squint = await analyzeBiologicalSquint(pngBuffer);
      const ctaSquint = evaluatePrimaryCtaInSquint(squint, targetBox);
      expect(ctaSquint.matched).toBe(false);
      expect(ctaSquint.flags).toContain('PRIMARY_CTA_LOST_IN_SQUINT');

      // Auto-detected bounds (no targetBounds passed!)
      const report = scoreButtonCamouflage(
        pngBuffer,
        { x: targetBox.x + 32, y: targetBox.y + 5 },
        { labelText: 'CFG' },
      );
      expect(report.autoDetectedBounds).toBe(true);
      expect(report.detectedBounds.height).toBeLessThanOrEqual(13);
      expect(report.metrics.identicalSiblingCount).toBe(12);
      expect(report.breakdown.herdScore).toBeLessThanOrEqual(15);
      expect(report.findabilityScore).toBeLessThanOrEqual(35);
      expect(report.verdict).toBe('CAMOUFLAGED');
      expect(report.flags).toContain('SIBLING_HERD_CAMOUFLAGE');
      expect(report.flags).toContain('LOW_FIGURE_GROUND_CONTRAST');
      expect(report.flags).toContain('TINY_FITTS_TARGET');
      expect(report.flags).toContain('DEV_JARGON_LABEL');
    });

    it('penalizes mute icon-only controls and UPPER_SNAKE_CASE dev jargon', () => {
      const png = renderSolidPng(640, 400, 24, 26, 32);
      // Small square 28x28 gray button
      drawRectFilled(png, 100, 100, 28, 28, { r: 72, g: 80, b: 94, a: 255 });
      const buf = PNG.sync.write(png);

      const iconReport = scoreButtonCamouflage(
        buf,
        { x: 114, y: 114 },
        { iconOnly: true },
      );
      expect(iconReport.flags).toContain('MUTE_ICON_ONLY_CONTROL');
      expect(iconReport.breakdown.semanticScore).toBeLessThanOrEqual(30);

      const snakeReport = scoreButtonCamouflage(
        buf,
        { x: 114, y: 114 },
        { labelText: 'INIT_JOB_QUEUE' },
      );
      expect(snakeReport.flags).toContain('DEV_JARGON_LABEL');
      expect(snakeReport.breakdown.semanticScore).toBeLessThanOrEqual(30);
    });
  });

  describe('Real Playwright-Rendered HTML UI Frames', () => {
    it(
      'evaluates real Chromium-rendered standout CTA vs camouflaged 12-sibling toolbar',
      async () => {
        const standoutHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 1280px;
      height: 720px;
      background: #16181D;
      color: #E5E7EB;
      font-family: Arial, sans-serif;
      overflow: hidden;
    }
    .topbar {
      height: 54px;
      background: #1B1E25;
      border-bottom: 1px solid #232730;
    }
    .cta {
      position: absolute;
      left: 562px;
      top: 338px;
      width: 156px;
      height: 44px;
      background: #FF6B1A;
      color: #FFFFFF;
      border: none;
      border-radius: 0;
      font-size: 16px;
      font-weight: 700;
      line-height: 44px;
      text-align: center;
    }
  </style>
</head>
<body>
  <div class="topbar"></div>
  <button class="cta" type="button">Export Video</button>
</body>
</html>`;

        const camouflagedHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 1280px;
      height: 720px;
      background: #252830;
      font-family: Arial, sans-serif;
      overflow: hidden;
    }
    .toolbar {
      position: absolute;
      left: 48px;
      top: 36px;
      display: flex;
      gap: 10px;
    }
    .tiny-btn {
      width: 64px;
      height: 11px;
      background: #2E323A;
      color: #78808E;
      border: none;
      font-size: 8px;
      line-height: 11px;
      text-align: center;
    }
    .distractor-card {
      position: absolute;
      left: 740px;
      top: 180px;
      width: 460px;
      height: 220px;
      background: #F5F8FF;
      padding: 24px;
    }
    .distractor-badge {
      width: 180px;
      height: 52px;
      background: #EF4444;
      margin-bottom: 20px;
    }
    .distractor-bar {
      width: 380px;
      height: 70px;
      background: #22C55E;
    }
  </style>
</head>
<body>
  <div class="toolbar">
    ${Array.from({ length: 13 }, (_, i) => `<button class="tiny-btn" type="button">T${i}</button>`).join('')}
  </div>
  <div class="distractor-card">
    <div class="distractor-badge"></div>
    <div class="distractor-bar"></div>
  </div>
</body>
</html>`;

        const serverA = await startHtmlTestServer(standoutHtml);
        cleanups.push(() => serverA.close());

        const serverB = await startHtmlTestServer(camouflagedHtml);
        cleanups.push(() => serverB.close());

        const driver = new WebPlaywrightDriver();
        cleanups.push(() => driver.close());

        await driver.launch({
          url: serverA.url,
          viewport: { width: 1280, height: 720, scaleFactor: 1 },
          headless: true,
        });

        const frameA = await driver.captureRgbaFrame();
        const squintA = await analyzeBiologicalSquint(frameA.pngBuffer);
        const ctaEvalA = evaluatePrimaryCtaInSquint(squintA, {
          x: 562,
          y: 338,
          width: 156,
          height: 44,
        });
        expect(ctaEvalA.matched).toBe(true);
        expect(ctaEvalA.flags).toEqual([]);

        const scoreA = scoreButtonCamouflage(
          frameA.pngBuffer,
          { x: 640, y: 360 },
          { labelText: 'Export Video' },
        );
        expect(scoreA.findabilityScore).toBeGreaterThanOrEqual(88);
        expect(scoreA.verdict).toBe('STANDOUT');

        // Navigate to camouflaged Playwright UI frame
        await driver.close();
        const driverB = new WebPlaywrightDriver();
        cleanups.push(() => driverB.close());
        await driverB.launch({
          url: serverB.url,
          viewport: { width: 1280, height: 720, scaleFactor: 1 },
          headless: true,
        });

        const frameB = await driverB.captureRgbaFrame();
        // Target is button #5 (0-indexed): x = 48 + 5 * (64 + 10) = 418, y = 36
        const targetB = { x: 418, y: 36, width: 64, height: 11 };

        const squintB = await analyzeBiologicalSquint(frameB.pngBuffer);
        const ctaEvalB = evaluatePrimaryCtaInSquint(squintB, targetB);
        expect(ctaEvalB.matched).toBe(false);
        expect(ctaEvalB.flags).toContain('PRIMARY_CTA_LOST_IN_SQUINT');

        const scoreB = scoreButtonCamouflage(
          frameB.pngBuffer,
          { x: targetB.x + 32, y: targetB.y + 5 },
          { labelText: 'API_SYNC' },
        );
        expect(scoreB.metrics.identicalSiblingCount).toBeGreaterThanOrEqual(10);
        expect(scoreB.breakdown.herdScore).toBeLessThanOrEqual(15);
        expect(scoreB.findabilityScore).toBeLessThanOrEqual(35);
        expect(scoreB.verdict).toBe('CAMOUFLAGED');
        expect(scoreB.flags).toContain('SIBLING_HERD_CAMOUFLAGE');
        expect(scoreB.flags).toContain('LOW_FIGURE_GROUND_CONTRAST');
        expect(scoreB.flags).toContain('TINY_FITTS_TARGET');
        expect(scoreB.flags).toContain('DEV_JARGON_LABEL');
      },
      30000,
    );
  });
});

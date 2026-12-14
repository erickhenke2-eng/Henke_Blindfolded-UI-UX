import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { PNG } from 'pngjs';
import { afterAll, describe, expect, it } from 'vitest';
import {
  WINDOWS_DPI_PRESETS,
  WebPlaywrightDriver,
  type PostSessionGeometrySnapshot,
  type ResolvedViewport,
} from '../src/drivers/index.js';
import { BlindfoldError } from '../src/jail/index.js';
import { drawRectFilled, drawTextOnPng } from '../src/utils/bitmapFont.js';
import {
  auditSpacingAcrossWindowsPresets,
  auditSpacingFrame,
  computeRectUnionArea,
} from '../src/vision/index.js';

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

function makeCanvasPng(
  width: number,
  height: number,
  bg = { r: 15, g: 23, b: 42, a: 255 },
): PNG {
  const png = new PNG({ width, height });
  drawRectFilled(png, 0, 0, width, height, bg);
  return png;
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
 * Draws a balanced clean 2-card workspace on a 1280x720 PNG so Law 4 & Law 2 stay clean
 * when testing other individual laws in isolation.
 */
function drawBalancedWorkspaceCards(png: PNG, startX = 240, startY = 80, width = 980, height = 560): void {
  const gap = 32;
  const cardW = Math.floor((width - gap) / 2);
  const cardColor = { r: 51, g: 65, b: 85, a: 255 };
  const textColor = { r: 226, g: 232, b: 240, a: 255 };

  drawRectFilled(png, startX, startY, cardW, height, cardColor);
  drawTextOnPng(png, 'Workspace Overview', startX + 16, startY + 16, textColor, 2, 1);

  const card2X = startX + cardW + gap;
  drawRectFilled(png, card2X, startY, cardW, height, cardColor);
  drawTextOnPng(png, 'Project Timeline', card2X + 16, startY + 16, textColor, 2, 1);
}

describe('Stage 4 Spacing-Physics 6-Law Engine & Windows Multi-DPI Suite', () => {
  it('enforces ERR_REPO_JAIL_VIOLATION when collecting geometry or running multi-DPI audit while blind-locked', async () => {
    const srv = await startHtmlServer('<!doctype html><html><body><button>OK</button></body></html>');
    cleanups.push(srv.close);

    const token = 'stage4-strict-token';
    const driver = new WebPlaywrightDriver({ postSessionUnlockToken: token });
    cleanups.push(() => driver.close());

    await driver.launch({
      url: srv.url,
      viewport: 'desktop1080p',
      headless: true,
    });

    await expect(driver.collectPostSessionGeometry(token)).rejects.toMatchObject({
      code: 'ERR_REPO_JAIL_VIOLATION',
    });

    await expect(
      auditSpacingAcrossWindowsPresets(driver, token, ['desktop1080p']),
    ).rejects.toMatchObject({
      code: 'ERR_REPO_JAIL_VIOLATION',
    });

    expect(() => driver.unlockPostSession('wrong-token')).toThrowError(BlindfoldError);
    driver.unlockPostSession(token);
    await expect(driver.collectPostSessionGeometry('wrong-token')).rejects.toMatchObject({
      code: 'ERR_REPO_JAIL_VIOLATION',
    });

    const snap = await driver.collectPostSessionGeometry(token);
    expect(snap.viewport.width).toBe(1920);
    expect(snap.clickables.length).toBeGreaterThanOrEqual(1);
  }, 20000);

  describe('Law 1 — Chrome-to-Canvas Budget (LAW1_CHROME_CANVAS_BUDGET)', () => {
    it('flags > 50% chrome with LAW1_CHROME_OVER_BUDGET in BOTH pure-CV PNG and Playwright geometry, and passes <= 28% chrome', async () => {
      // 1. Pure-CV PNG failing (> 50% chrome)
      const bloatedPng = makeCanvasPng(1280, 720, { r: 15, g: 23, b: 42, a: 255 });
      const chromeColor = { r: 30, g: 41, b: 59, a: 255 };
      drawRectFilled(bloatedPng, 0, 0, 1280, 160, chromeColor); // topbar 160px
      drawRectFilled(bloatedPng, 0, 160, 340, 460, chromeColor); // left sidebar 340px
      drawRectFilled(bloatedPng, 980, 160, 300, 460, chromeColor); // right inspector 300px
      drawRectFilled(bloatedPng, 0, 620, 1280, 100, chromeColor); // bottom dock 100px
      drawBalancedWorkspaceCards(bloatedPng, 360, 180, 600, 420);

      const cvFail = auditSpacingFrame({ pngBuffer: PNG.sync.write(bloatedPng) });
      expect(cvFail.analysisMode).toBe('pure-cv');
      expect(cvFail.laws.law1.passed).toBe(false);
      expect(cvFail.laws.law1.violations[0]?.code).toBe('LAW1_CHROME_OVER_BUDGET');
      expect(cvFail.laws.law1.violations[0]?.box).toBeDefined();
      expect(Number(cvFail.laws.law1.metrics['chromePercent'])).toBeGreaterThan(50);

      // 2. Pure-CV PNG passing (<= 28% chrome: 56px topbar + 220px left rail = 23.6%)
      const cleanPng = makeCanvasPng(1280, 720, { r: 15, g: 23, b: 42, a: 255 });
      drawRectFilled(cleanPng, 0, 0, 1280, 56, chromeColor);
      drawRectFilled(cleanPng, 0, 56, 220, 664, chromeColor);
      drawBalancedWorkspaceCards(cleanPng, 252, 88, 996, 580);

      const cvPass = auditSpacingFrame({ pngBuffer: PNG.sync.write(cleanPng) });
      expect(cvPass.laws.law1.passed).toBe(true);
      expect(cvPass.laws.law1.violations).toHaveLength(0);
      expect(Number(cvPass.laws.law1.metrics['chromePercent'])).toBeLessThanOrEqual(28);

      // 3. Playwright Geometry failing (> 50% chrome) vs passing (<= 28% chrome)
      const bloatedHtml = `<!doctype html><html><head><style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { width: 1280px; height: 720px; background: #0f172a; color: #f8fafc; overflow: hidden; font-family: Arial, sans-serif; }
        header.topbar { position: fixed; top: 0; left: 0; right: 0; height: 160px; background: #1e293b; }
        aside.sidebar { position: fixed; top: 160px; left: 0; bottom: 100px; width: 340px; background: #1e293b; }
        aside.inspector { position: fixed; top: 160px; right: 0; bottom: 100px; width: 300px; background: #1e293b; }
        footer.bottom-dock { position: fixed; bottom: 0; left: 0; right: 0; height: 100px; background: #1e293b; }
        main { position: absolute; left: 360px; top: 180px; width: 600px; height: 420px; display: flex; gap: 32px; }
        .card { flex: 1; background: #1e293b; padding: 16px; }
      </style></head><body>
        <header class="topbar">Top</header>
        <aside class="sidebar">Left</aside>
        <aside class="inspector">Right</aside>
        <footer class="bottom-dock">Bottom</footer>
        <main><div class="card">Workspace Panel</div><div class="card">Timeline Panel</div></main>
      </body></html>`;

      const cleanHtml = `<!doctype html><html><head><style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { width: 1280px; height: 720px; background: #0f172a; color: #f8fafc; overflow: hidden; font-family: Arial, sans-serif; }
        header.topbar { position: fixed; top: 0; left: 0; right: 0; height: 56px; background: #1e293b; }
        aside.sidebar { position: fixed; top: 56px; left: 0; bottom: 0; width: 220px; background: #1e293b; }
        main { position: absolute; left: 252px; top: 88px; width: 996px; height: 580px; display: flex; gap: 32px; }
        .card { flex: 1; background: #1e293b; padding: 16px; }
      </style></head><body>
        <header class="topbar">Workspace Header</header>
        <aside class="sidebar">Navigation</aside>
        <main><div class="card">Workspace Overview</div><div class="card">Project Timeline</div></main>
      </body></html>`;

      const srvBad = await startHtmlServer(bloatedHtml);
      cleanups.push(srvBad.close);
      const srvGood = await startHtmlServer(cleanHtml);
      cleanups.push(srvGood.close);

      const unlockToken = 'law1-unlock';
      const driverBad = new WebPlaywrightDriver({ postSessionUnlockToken: unlockToken });
      cleanups.push(() => driverBad.close());
      await driverBad.launch({
        url: srvBad.url,
        viewport: { width: 1280, height: 720, scaleFactor: 1 },
        headless: true,
      });
      driverBad.unlockPostSession(unlockToken);
      const badFrame = await driverBad.captureRgbaFrame();
      const badGeom = await driverBad.collectPostSessionGeometry(unlockToken);
      const geomFail = auditSpacingFrame({
        pngBuffer: badFrame.pngBuffer,
        viewport: badFrame,
        geometry: badGeom,
      });
      expect(geomFail.laws.law1.passed).toBe(false);
      expect(geomFail.laws.law1.violations[0]?.code).toBe('LAW1_CHROME_OVER_BUDGET');
      expect(geomFail.laws.law1.violations[0]?.box).toBeDefined();
      expect(Number(geomFail.laws.law1.metrics['chromePercent'])).toBeGreaterThan(50);

      // Also verify union area does not double count overlaps
      const union = computeRectUnionArea(
        [
          { x: 0, y: 0, width: 1280, height: 100 },
          { x: 0, y: 0, width: 200, height: 720 },
        ],
        1280,
        720,
      );
      expect(union).toBe(1280 * 100 + 200 * 620);

      const driverGood = new WebPlaywrightDriver({ postSessionUnlockToken: unlockToken });
      cleanups.push(() => driverGood.close());
      await driverGood.launch({
        url: srvGood.url,
        viewport: { width: 1280, height: 720, scaleFactor: 1 },
        headless: true,
      });
      driverGood.unlockPostSession(unlockToken);
      const goodFrame = await driverGood.captureRgbaFrame();
      const goodGeom = await driverGood.collectPostSessionGeometry(unlockToken);
      const geomPass = auditSpacingFrame({
        pngBuffer: goodFrame.pngBuffer,
        viewport: goodFrame,
        geometry: goodGeom,
      });
      expect(geomPass.laws.law1.passed).toBe(true);
      expect(geomPass.laws.law1.violations).toHaveLength(0);
      expect(Number(geomPass.laws.law1.metrics['chromePercent'])).toBeLessThanOrEqual(28);
    }, 30000);
  });

  describe('Law 2 — Internal vs External Rhythm & 4px Grid (LAW2_RHYTHM_AND_4PX_GRID)', () => {
    it('flags cramped 3px padding, off-grid 7px, and broken Gestalt ratio, while passing clean 12px/16px/32px rhythm', () => {
      // 1. Failing pure-CV case
      const badPng = makeCanvasPng(1280, 720);
      const cardFill = { r: 30, g: 41, b: 59, a: 255 };
      const ink = { r: 241, g: 245, b: 249, a: 255 };
      // Card A: 24px internal inset on top/right/bottom, 3px cramped inset on left, off-grid 7px external gap to Card B
      drawRectFilled(badPng, 80, 120, 520, 420, cardFill);
      drawTextOnPng(badPng, 'Cramped', 83, 144, ink, 2, 1); // 3px from left wall (< 8px & off-4px grid), 24px from top!
      // Card B placed 7px to the right of Card A (off-4px grid & 24 > 0.5 * 7 breaks Gestalt!)
      drawRectFilled(badPng, 607, 120, 520, 420, cardFill);
      drawTextOnPng(badPng, 'Details', 631, 144, ink, 2, 1);

      const cvFail = auditSpacingFrame({ pngBuffer: PNG.sync.write(badPng) });
      expect(cvFail.laws.law2.passed).toBe(false);
      const cvCodes = cvFail.laws.law2.violations.map((v) => v.code);
      expect(cvCodes).toContain('LAW2_INTERNAL_PADDING_CRAMPED');
      expect(cvCodes).toContain('LAW2_OFF_4PX_GRID');
      expect(cvCodes).toContain('LAW2_GESTALT_RATIO_BROKEN');
      for (const v of cvFail.laws.law2.violations) {
        expect(v.box).toBeDefined();
      }

      // 2. Failing geometry case (explicit 3px padding, 7px gap, 24px internal vs 12px external)
      const badGeom = makeBaseGeometry(1280, 720, {
        containers: [
          {
            box: { x: 80, y: 120, width: 520, height: 420 },
            padding: { top: 24, right: 24, bottom: 24, left: 3 },
            childBoxes: [{ x: 83, y: 144, width: 200, height: 40 }],
            hasVisualBoundary: true,
            gapPx: 7,
          },
          {
            box: { x: 612, y: 120, width: 520, height: 420 }, // 12px gap < 2 * 24px
            padding: { top: 24, right: 24, bottom: 24, left: 24 },
            childBoxes: [{ x: 636, y: 144, width: 200, height: 40 }],
            hasVisualBoundary: true,
          },
        ],
      });
      const geomFail = auditSpacingFrame({
        pngBuffer: PNG.sync.write(badPng),
        geometry: badGeom,
      });
      expect(geomFail.laws.law2.passed).toBe(false);
      const geomCodes = geomFail.laws.law2.violations.map((v) => v.code);
      expect(geomCodes).toContain('LAW2_INTERNAL_PADDING_CRAMPED');
      expect(geomCodes).toContain('LAW2_OFF_4PX_GRID');
      expect(geomCodes).toContain('LAW2_GESTALT_RATIO_BROKEN');

      // 3. Clean passing case (12px/16px internal padding, 32px external gap -> 16 <= 0.5 * 32)
      const goodPng = makeCanvasPng(1280, 720);
      drawRectFilled(goodPng, 80, 120, 520, 420, cardFill);
      drawTextOnPng(goodPng, 'Clean Panel Alpha', 96, 136, ink, 2, 1);
      drawRectFilled(goodPng, 632, 120, 520, 420, cardFill); // 632 - (80+520) = 32px
      drawTextOnPng(goodPng, 'Clean Panel Beta', 648, 136, ink, 2, 1);

      const goodGeom = makeBaseGeometry(1280, 720, {
        containers: [
          {
            box: { x: 80, y: 120, width: 520, height: 420 },
            padding: { top: 12, right: 16, bottom: 12, left: 16 },
            childBoxes: [{ x: 96, y: 132, width: 488, height: 396 }],
            hasVisualBoundary: true,
            gapPx: 12,
          },
          {
            box: { x: 632, y: 120, width: 520, height: 420 },
            padding: { top: 12, right: 16, bottom: 12, left: 16 },
            childBoxes: [{ x: 648, y: 132, width: 488, height: 396 }],
            hasVisualBoundary: true,
            gapPx: 12,
          },
        ],
      });

      const cvPass = auditSpacingFrame({ pngBuffer: PNG.sync.write(goodPng) });
      expect(cvPass.laws.law2.passed).toBe(true);
      expect(cvPass.laws.law2.violations).toHaveLength(0);

      const geomPass = auditSpacingFrame({
        pngBuffer: PNG.sync.write(goodPng),
        geometry: goodGeom,
      });
      expect(geomPass.laws.law2.passed).toBe(true);
      expect(geomPass.laws.law2.violations).toHaveLength(0);
    });
  });

  describe('Law 3 — Minimum Targets & Danger Airlock (LAW3_TARGETS_AND_DANGER_AIRLOCK)', () => {
    it('flags 22px target, 3px gap, and 6px danger airlock violation; passes >= 36px with 12px/24px gaps and 28px in dense DAW mode', () => {
      // 1. Failing pure-CV case
      const badPng = makeCanvasPng(1280, 720);
      const blue = { r: 37, g: 99, b: 235, a: 255 };
      const slate = { r: 71, g: 85, b: 105, a: 255 };
      const red = { r: 220, g: 38, b: 38, a: 255 };
      const white = { r: 255, g: 255, b: 255, a: 255 };

      // 22px tall button, 3px gap to slate button, 6px gap to red Delete button
      drawRectFilled(badPng, 120, 120, 100, 22, blue);
      drawTextOnPng(badPng, 'Edit', 150, 127, white, 1, 1);

      drawRectFilled(badPng, 223, 120, 100, 36, slate); // 3px gap!
      drawTextOnPng(badPng, 'Save', 255, 134, white, 1, 1);

      drawRectFilled(badPng, 329, 120, 100, 36, red); // 6px gap to red button!
      drawTextOnPng(badPng, 'Delete', 355, 134, white, 1, 1);

      const cvFail = auditSpacingFrame({ pngBuffer: PNG.sync.write(badPng) });
      expect(cvFail.laws.law3.passed).toBe(false);
      const cvCodes = cvFail.laws.law3.violations.map((v) => v.code);
      expect(cvCodes).toContain('LAW3_TARGET_TOO_SMALL');
      expect(cvCodes).toContain('LAW3_CLICKABLES_TOO_CLOSE');
      expect(cvCodes).toContain('LAW3_DANGER_AIRLOCK_VIOLATION');
      for (const v of cvFail.laws.law3.violations) {
        expect(v.box).toBeDefined();
      }

      // 2. Failing geometry case
      const badGeom = makeBaseGeometry(1280, 720, {
        clickables: [
          {
            box: { x: 120, y: 120, width: 100, height: 22 },
            label: 'Edit',
            isDestructive: false,
            isDenseToolbar: false,
          },
          {
            box: { x: 223, y: 120, width: 100, height: 36 },
            label: 'Save',
            isDestructive: false,
            isDenseToolbar: false,
          },
          {
            box: { x: 329, y: 120, width: 100, height: 36 },
            label: 'Delete',
            isDestructive: true,
            isDenseToolbar: false,
          },
        ],
      });
      const geomFail = auditSpacingFrame({
        pngBuffer: PNG.sync.write(badPng),
        geometry: badGeom,
      });
      expect(geomFail.laws.law3.passed).toBe(false);
      const geomCodes = geomFail.laws.law3.violations.map((v) => v.code);
      expect(geomCodes).toContain('LAW3_TARGET_TOO_SMALL');
      expect(geomCodes).toContain('LAW3_CLICKABLES_TOO_CLOSE');
      expect(geomCodes).toContain('LAW3_DANGER_AIRLOCK_VIOLATION');

      // 3. Clean passing case (>= 36px buttons, 12px normal gap, 24px danger airlock)
      const goodPng = makeCanvasPng(1280, 720);
      drawRectFilled(goodPng, 120, 120, 120, 36, blue);
      drawTextOnPng(goodPng, 'Edit Item', 138, 134, white, 1, 1);

      drawRectFilled(goodPng, 252, 120, 120, 36, slate); // 12px gap
      drawTextOnPng(goodPng, 'Save Item', 270, 134, white, 1, 1);

      drawRectFilled(goodPng, 396, 120, 120, 36, red); // 24px danger airlock
      drawTextOnPng(goodPng, 'Delete', 432, 134, white, 1, 1);

      const goodGeom = makeBaseGeometry(1280, 720, {
        clickables: [
          {
            box: { x: 120, y: 120, width: 120, height: 36 },
            label: 'Edit Item',
            isDestructive: false,
            isDenseToolbar: false,
          },
          {
            box: { x: 252, y: 120, width: 120, height: 36 },
            label: 'Save Item',
            isDestructive: false,
            isDenseToolbar: false,
          },
          {
            box: { x: 396, y: 120, width: 120, height: 36 },
            label: 'Delete',
            isDestructive: true,
            isDenseToolbar: false,
          },
        ],
      });

      const cvPass = auditSpacingFrame({ pngBuffer: PNG.sync.write(goodPng) });
      expect(cvPass.laws.law3.passed).toBe(true);
      expect(cvPass.laws.law3.violations).toHaveLength(0);

      const geomPass = auditSpacingFrame({
        pngBuffer: PNG.sync.write(goodPng),
        geometry: goodGeom,
      });
      expect(geomPass.laws.law3.passed).toBe(true);
      expect(geomPass.laws.law3.violations).toHaveLength(0);

      // 4. Dense DAW mode check: 28px passes in 'dense' mode, fails in 'standard' mode
      const densePng = makeCanvasPng(1280, 720);
      drawRectFilled(densePng, 120, 120, 100, 28, blue);
      drawTextOnPng(densePng, 'Track 1', 140, 130, white, 1, 1);
      drawRectFilled(densePng, 232, 120, 100, 28, slate);
      drawTextOnPng(densePng, 'Track 2', 252, 130, white, 1, 1);

      const denseGeom = makeBaseGeometry(1280, 720, {
        clickables: [
          {
            box: { x: 120, y: 120, width: 100, height: 28 },
            label: 'Track 1',
            isDestructive: false,
            isDenseToolbar: true,
          },
          {
            box: { x: 232, y: 120, width: 100, height: 28 },
            label: 'Track 2',
            isDestructive: false,
            isDenseToolbar: true,
          },
        ],
      });

      const densePass = auditSpacingFrame({
        pngBuffer: PNG.sync.write(densePng),
        geometry: denseGeom,
        densityMode: 'dense',
      });
      expect(densePass.laws.law3.passed).toBe(true);
      expect(densePass.laws.law3.violations).toHaveLength(0);

      const standardFail = auditSpacingFrame({
        pngBuffer: PNG.sync.write(densePng),
        geometry: denseGeom,
        densityMode: 'standard',
      });
      expect(standardFail.laws.law3.passed).toBe(false);
      expect(standardFail.laws.law3.violations[0]?.code).toBe('LAW3_TARGET_TOO_SMALL');
    });
  });

  describe('Law 4 — Crowding/Overlap vs Asymmetric Dead Space (LAW4_CROWDING_VS_DEAD_SPACE)', () => {
    it('flags overlapping cards and 55% empty right void in BOTH pure CV and geometry, and passes balanced layout', () => {
      // 1. Failing pure-CV & geometry (overlapping cards on the left 44%, 56% empty right void)
      const badPng = makeCanvasPng(1280, 720);
      drawRectFilled(badPng, 32, 80, 320, 260, { r: 30, g: 41, b: 59, a: 255 });
      drawRectFilled(badPng, 220, 180, 340, 260, { r: 51, g: 65, b: 85, a: 255 }); // overlaps by 132x160; right edge at 560 -> 720px empty right = 56.25%!

      const cvFail = auditSpacingFrame({ pngBuffer: PNG.sync.write(badPng) });
      expect(cvFail.laws.law4.passed).toBe(false);
      const cvCodes = cvFail.laws.law4.violations.map((v) => v.code);
      expect(cvCodes).toContain('LAW4_CROWDING_OVERLAP');
      expect(cvCodes).toContain('LAW4_ASYMMETRIC_DEAD_SPACE');
      for (const v of cvFail.laws.law4.violations) {
        expect(v.box).toBeDefined();
      }

      const badGeom = makeBaseGeometry(1280, 720, {
        containers: [
          {
            box: { x: 32, y: 80, width: 320, height: 260 },
            padding: { top: 16, right: 16, bottom: 16, left: 16 },
            childBoxes: [],
            hasVisualBoundary: true,
          },
          {
            box: { x: 220, y: 180, width: 340, height: 260 },
            padding: { top: 16, right: 16, bottom: 16, left: 16 },
            childBoxes: [],
            hasVisualBoundary: true,
          },
        ],
      });
      const geomFail = auditSpacingFrame({
        pngBuffer: PNG.sync.write(badPng),
        geometry: badGeom,
      });
      expect(geomFail.laws.law4.passed).toBe(false);
      const geomCodes = geomFail.laws.law4.violations.map((v) => v.code);
      expect(geomCodes).toContain('LAW4_CROWDING_OVERLAP');
      expect(geomCodes).toContain('LAW4_ASYMMETRIC_DEAD_SPACE');

      // 2. Clean balanced layout
      const goodPng = makeCanvasPng(1280, 720);
      drawBalancedWorkspaceCards(goodPng, 48, 64, 1184, 592);

      const goodGeom = makeBaseGeometry(1280, 720, {
        containers: [
          {
            box: { x: 48, y: 64, width: 576, height: 592 },
            padding: { top: 16, right: 16, bottom: 16, left: 16 },
            childBoxes: [],
            hasVisualBoundary: true,
          },
          {
            box: { x: 656, y: 64, width: 576, height: 592 },
            padding: { top: 16, right: 16, bottom: 16, left: 16 },
            childBoxes: [],
            hasVisualBoundary: true,
          },
        ],
      });

      const cvPass = auditSpacingFrame({ pngBuffer: PNG.sync.write(goodPng) });
      expect(cvPass.laws.law4.passed).toBe(true);
      expect(cvPass.laws.law4.violations).toHaveLength(0);

      const geomPass = auditSpacingFrame({
        pngBuffer: PNG.sync.write(goodPng),
        geometry: goodGeom,
      });
      expect(geomPass.laws.law4.passed).toBe(true);
      expect(geomPass.laws.law4.violations).toHaveLength(0);
    });
  });

  describe('Law 5 — Zero Mutilated Truncation & Raw Enums (LAW5_TRUNCATION_AND_RAW_ENUMS)', () => {
    it('flags Confi..., Pu..., garbled glyphs, RAW_ENUM_STATE, and CV narrow button text clipping, while passing clean labels', () => {
      const basePng = makeCanvasPng(1280, 720);

      // Geometry violation test
      const badGeom = makeBaseGeometry(1280, 720, {
        textNodes: [
          {
            text: 'Confi...',
            box: { x: 40, y: 40, width: 64, height: 24 },
            scrollWidth: 110,
            clientWidth: 64,
            hasEllipsisOverflow: true,
          },
          {
            text: 'Pu...',
            box: { x: 140, y: 40, width: 42, height: 24 },
            scrollWidth: 80,
            clientWidth: 42,
            hasEllipsisOverflow: true,
          },
          {
            text: '▾ · ▾',
            box: { x: 220, y: 40, width: 48, height: 24 },
            scrollWidth: 48,
            clientWidth: 48,
            hasEllipsisOverflow: false,
          },
          {
            text: 'RAW_ENUM_STATE',
            box: { x: 300, y: 40, width: 150, height: 24 },
            scrollWidth: 150,
            clientWidth: 150,
            hasEllipsisOverflow: false,
          },
        ],
      });

      const geomFail = auditSpacingFrame({
        pngBuffer: PNG.sync.write(basePng),
        geometry: badGeom,
      });
      expect(geomFail.laws.law5.passed).toBe(false);
      const codes = geomFail.laws.law5.violations.map((v) => v.code);
      expect(codes).toContain('LAW5_MUTILATED_TRUNCATION');
      expect(codes).toContain('LAW5_GARBLED_GLYPH');
      expect(codes).toContain('LAW5_RAW_ENUM_EXPOSED');
      for (const v of geomFail.laws.law5.violations) {
        expect(v.box).toBeDefined();
      }

      // Pure-CV narrow button (< 110px) clipped flush (< 2px) against right inner border
      const clipPng = makeCanvasPng(1280, 720);
      drawRectFilled(clipPng, 100, 100, 64, 36, { r: 37, g: 99, b: 235, a: 255 });
      // Text starts at x=106 (6px from left) and reaches flush at x=163 (right inner edge of 100..163)
      drawTextOnPng(clipPng, 'ConfigureX', 106, 114, { r: 255, g: 255, b: 255, a: 255 }, 1, 1);

      const cvFail = auditSpacingFrame({ pngBuffer: PNG.sync.write(clipPng) });
      expect(cvFail.laws.law5.passed).toBe(false);
      expect(cvFail.laws.law5.violations.map((v) => v.code)).toContain(
        'LAW5_VISUAL_TEXT_CLIPPING',
      );
      expect(cvFail.laws.law5.violations[0]?.box).toBeDefined();

      // Clean passing case (both pure-CV & geometry)
      const cleanPng = makeCanvasPng(1280, 720);
      drawRectFilled(cleanPng, 100, 100, 140, 36, { r: 37, g: 99, b: 235, a: 255 });
      drawTextOnPng(cleanPng, 'Publish Project', 120, 114, { r: 255, g: 255, b: 255, a: 255 }, 1, 1);

      const cleanGeom = makeBaseGeometry(1280, 720, {
        textNodes: [
          {
            text: 'Configure Workspace',
            box: { x: 40, y: 40, width: 180, height: 24 },
            scrollWidth: 180,
            clientWidth: 180,
            hasEllipsisOverflow: false,
          },
          {
            text: 'Home · Settings',
            box: { x: 240, y: 40, width: 140, height: 24 },
            scrollWidth: 140,
            clientWidth: 140,
            hasEllipsisOverflow: false,
          },
          {
            text: 'Publish Project',
            box: { x: 100, y: 100, width: 140, height: 36 },
            scrollWidth: 140,
            clientWidth: 140,
            hasEllipsisOverflow: false,
          },
        ],
      });

      const cvPass = auditSpacingFrame({ pngBuffer: PNG.sync.write(cleanPng) });
      expect(cvPass.laws.law5.passed).toBe(true);
      expect(cvPass.laws.law5.violations).toHaveLength(0);

      const geomPass = auditSpacingFrame({
        pngBuffer: PNG.sync.write(cleanPng),
        geometry: cleanGeom,
      });
      expect(geomPass.laws.law5.passed).toBe(true);
      expect(geomPass.laws.law5.violations).toHaveLength(0);
    });
  });

  describe('Law 6 — Floating Layer Clamping (LAW6_FLOATING_LAYER_CLAMPING)', () => {
    it('flags edge-clipped dropdown, tall non-scrollable modal at 768p, and obscured close button; passes clamped scrollable modal', () => {
      const png768 = makeCanvasPng(1366, 768);

      // 1. Failing geometry case at 1366x768
      const badGeom = makeBaseGeometry(1366, 768, {
        floatingLayers: [
          // Dropdown clipped 2px from right edge
          {
            kind: 'dropdown',
            box: { x: 1184, y: 64, width: 180, height: 220 }, // 1366 - (1184+180) = 2px < 12px
            scrollableY: false,
            contentHeight: 220,
          },
          // Tall modal missing scroll at 1366x768 + close button obscured
          {
            kind: 'modal',
            box: { x: 383, y: 20, width: 600, height: 730 },
            scrollableY: false,
            contentHeight: 880,
            closeButtonBox: { x: 940, y: 32, width: 32, height: 32 },
            obscuringLayerBoxes: [{ x: 920, y: 24, width: 64, height: 48 }],
          },
        ],
      });

      const geomFail = auditSpacingFrame({
        pngBuffer: PNG.sync.write(png768),
        viewport: { width: 1366, height: 768 },
        geometry: badGeom,
      });
      expect(geomFail.laws.law6.passed).toBe(false);
      const codes = geomFail.laws.law6.violations.map((v) => v.code);
      expect(codes).toContain('LAW6_FLOATING_EDGE_CLIPPED');
      expect(codes).toContain('LAW6_MODAL_MISSING_SCROLL_768P');
      expect(codes).toContain('LAW6_CLOSE_BUTTON_OBSCURED');
      for (const v of geomFail.laws.law6.violations) {
        expect(v.box).toBeDefined();
      }

      // 2. Failing pure-CV case: elevated menu clipped 2px from right edge
      const cvClipPng = makeCanvasPng(1366, 768);
      drawRectFilled(cvClipPng, 1184, 80, 180, 220, { r: 51, g: 65, b: 85, a: 255 });
      const cvFail = auditSpacingFrame({ pngBuffer: PNG.sync.write(cvClipPng) });
      expect(cvFail.laws.law6.passed).toBe(false);
      expect(cvFail.laws.law6.violations[0]?.code).toBe('LAW6_FLOATING_EDGE_CLIPPED');
      expect(cvFail.laws.law6.violations[0]?.box).toBeDefined();

      // 3. Passing clamped scrollable modal with >= 16px margins and clear close button
      const goodPng = makeCanvasPng(1366, 768);
      drawRectFilled(goodPng, 383, 24, 600, 720, { r: 30, g: 41, b: 59, a: 255 });
      const goodGeom = makeBaseGeometry(1366, 768, {
        floatingLayers: [
          {
            kind: 'modal',
            box: { x: 383, y: 24, width: 600, height: 720 }, // margins: T=24, B=24, L=383, R=383 (>=16)
            scrollableY: true,
            contentHeight: 880,
            closeButtonBox: { x: 935, y: 40, width: 32, height: 32 },
          },
        ],
      });

      const cvPass = auditSpacingFrame({ pngBuffer: PNG.sync.write(goodPng) });
      expect(cvPass.laws.law6.passed).toBe(true);

      const geomPass = auditSpacingFrame({
        pngBuffer: PNG.sync.write(goodPng),
        viewport: { width: 1366, height: 768 },
        geometry: goodGeom,
      });
      expect(geomPass.laws.law6.passed).toBe(true);
      expect(geomPass.laws.law6.violations).toHaveLength(0);
    });
  });

  describe('Live Multi-DPI Playwright Suite across all 4 Windows DPI Presets', () => {
    it('audits flawed HTML vs clean HTML across 1920x1080, 1536x864@125%, 1366x768, and 1280x720@150%', async () => {
      const flawedHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 100vw; height: 100vh; overflow: hidden;
      background: #0f172a; color: #f8fafc; font-family: Arial, sans-serif;
    }
    header.topbar {
      position: fixed; top: 0; left: 0; right: 0; height: 56px;
      background: #1e293b; display: flex; align-items: center; padding: 0 16px; gap: 4px;
    }
    .btn-tiny {
      height: 22px; padding: 0 8px; background: #334155; color: #f8fafc; border: none; font-size: 12px;
    }
    .btn-danger {
      height: 36px; padding: 0 12px; background: #dc2626; color: #ffffff; border: none; font-size: 13px;
    }
    .badge {
      margin-left: 16px; font-size: 13px; color: #cbd5e1;
    }
    main {
      position: absolute; top: 72px; left: 16px; width: 420px;
    }
    .card {
      background: #1e293b; border: 1px solid #334155; padding: 3px 16px; margin-bottom: 7px;
    }
    .modal-tall {
      position: fixed; right: 2px; top: 16px; width: 320px; height: 740px;
      background: #1e293b; border: 1px solid #475569; padding: 16px;
      overflow-y: visible; z-index: 20;
    }
    .modal-close {
      position: absolute; top: 12px; right: 12px; width: 32px; height: 32px; z-index: 21;
    }
    .obscurer {
      position: absolute; top: 8px; right: 8px; width: 44px; height: 44px;
      background: #475569; z-index: 25;
    }
  </style>
</head>
<body>
  <header class="topbar">
    <button class="btn-tiny" type="button">Pu...</button>
    <button class="btn-danger" type="button">Delete</button>
    <span class="badge">RAW_ENUM_STATE</span>
    <span class="badge">▾ · ▾</span>
  </header>
  <main>
    <div class="card">Cramped Card Content</div>
    <div class="card">Second Card Content</div>
  </main>
  <div class="modal-tall" role="dialog" aria-modal="true">
    <button class="modal-close" aria-label="Close" type="button">×</button>
    <div class="obscurer"></div>
    <p>Tall Unscrollable Panel</p>
  </div>
</body>
</html>`;

      const cleanHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 100vw; height: 100vh; overflow: hidden;
      background: #0f172a; color: #f8fafc; font-family: Arial, sans-serif;
    }
    header.topbar {
      position: fixed; top: 0; left: 0; right: 0; height: 56px;
      background: #1e293b; display: flex; align-items: center; padding: 0 24px; gap: 16px;
      border-bottom: 1px solid #334155;
    }
    aside.sidebar {
      position: fixed; top: 56px; left: 0; bottom: 0; width: 200px;
      background: #172033; padding: 16px; border-right: 1px solid #334155;
      display: flex; flex-direction: column; gap: 12px;
    }
    .nav-btn {
      height: 36px; padding: 8px 16px; background: #2563eb; color: #ffffff;
      border: none; font-size: 14px; text-align: left;
    }
    .danger-btn {
      height: 36px; padding: 8px 16px; background: #dc2626; color: #ffffff;
      border: none; font-size: 14px; margin-left: 24px;
    }
    main.stage {
      position: absolute; top: 72px; left: 224px; right: 24px; bottom: 24px;
      display: flex; gap: 32px;
    }
    .card {
      flex: 1; background: #1e293b; border: 1px solid #334155; padding: 16px;
      display: flex; flex-direction: column; gap: 12px;
    }
    .card-body {
      color: #cbd5e1; font-size: 14px; line-height: 20px;
    }
  </style>
</head>
<body>
  <header class="topbar">
    <button class="nav-btn" type="button">Configure Workspace</button>
    <button class="nav-btn" type="button">Publish Project</button>
    <button class="danger-btn" type="button">Delete Draft</button>
  </header>
  <aside class="sidebar">
    <button class="nav-btn" type="button">Timeline View</button>
    <button class="nav-btn" type="button">Export Media</button>
  </aside>
  <main class="stage">
    <section class="card">
      <h2>Project Overview</h2>
      <p class="card-body">Balanced spacing across desktop and Windows DPI presets.</p>
    </section>
    <section class="card">
      <h2>Render Queue</h2>
      <p class="card-body">All targets keep clean margins and danger airlocks.</p>
    </section>
  </main>
</body>
</html>`;

      const srvFlawed = await startHtmlServer(flawedHtml);
      cleanups.push(srvFlawed.close);
      const srvClean = await startHtmlServer(cleanHtml);
      cleanups.push(srvClean.close);

      const unlockToken = 'multi-dpi-unlock';

      // 1. Flawed multi-DPI run
      const flawedDriver = new WebPlaywrightDriver({ postSessionUnlockToken: unlockToken });
      cleanups.push(() => flawedDriver.close());
      await flawedDriver.launch({
        url: srvFlawed.url,
        viewport: 'desktop1080p',
        headless: true,
      });
      flawedDriver.unlockPostSession(unlockToken);

      const flawedReport = await auditSpacingAcrossWindowsPresets(flawedDriver, unlockToken);
      expect(flawedReport.presets).toHaveLength(4);
      expect(flawedReport.passed).toBe(false);
      expect(flawedReport.totalViolations).toBeGreaterThan(0);

      const flawedCodes = new Set(flawedReport.violations.map((v) => v.code));
      expect(flawedCodes.has('LAW2_INTERNAL_PADDING_CRAMPED')).toBe(true);
      expect(flawedCodes.has('LAW2_OFF_4PX_GRID')).toBe(true);
      expect(flawedCodes.has('LAW3_TARGET_TOO_SMALL')).toBe(true);
      expect(flawedCodes.has('LAW3_CLICKABLES_TOO_CLOSE')).toBe(true);
      expect(flawedCodes.has('LAW3_DANGER_AIRLOCK_VIOLATION')).toBe(true);
      expect(flawedCodes.has('LAW5_MUTILATED_TRUNCATION')).toBe(true);
      expect(flawedCodes.has('LAW5_GARBLED_GLYPH')).toBe(true);
      expect(flawedCodes.has('LAW5_RAW_ENUM_EXPOSED')).toBe(true);
      expect(flawedCodes.has('LAW6_FLOATING_EDGE_CLIPPED')).toBe(true);
      expect(flawedCodes.has('LAW6_CLOSE_BUTTON_OBSCURED')).toBe(true);
      expect(flawedCodes.has('LAW6_MODAL_MISSING_SCROLL_768P')).toBe(true);

      for (const v of flawedReport.violations) {
        expect(v.box).toBeDefined();
      }

      // 2. Clean multi-DPI run across all 4 presets
      const cleanDriver = new WebPlaywrightDriver({ postSessionUnlockToken: unlockToken });
      cleanups.push(() => cleanDriver.close());
      await cleanDriver.launch({
        url: srvClean.url,
        viewport: 'desktop1080p',
        headless: true,
      });
      cleanDriver.unlockPostSession(unlockToken);

      const cleanReport = await auditSpacingAcrossWindowsPresets(cleanDriver, unlockToken);
      expect(cleanReport.presets).toHaveLength(4);
      expect(cleanReport.presets.map((p) => p.viewport)).toEqual([
        WINDOWS_DPI_PRESETS.desktop1080p,
        WINDOWS_DPI_PRESETS.win125,
        WINDOWS_DPI_PRESETS.laptop768p,
        WINDOWS_DPI_PRESETS.win150,
      ]);
      expect(cleanReport.violations).toEqual([]);
      expect(cleanReport.totalViolations).toBe(0);
      expect(cleanReport.passed).toBe(true);
      expect(cleanReport.overallScore0to100).toBe(100);
    }, 45000);
  });
});

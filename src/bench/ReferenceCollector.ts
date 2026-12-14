import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type LaunchOptions, type Page } from 'playwright';
import { PNG } from 'pngjs';
import { detectWindowsChromiumBrowser } from '../drivers/windowsRuntime.js';
import { BlindfoldError } from '../types.js';
import { analyzeBiologicalSquint } from '../vision/BiologicalSquintEngine.js';
import { classifyPointQuadrant } from '../vision/QuadrantScanTax.js';
import { extractCvZoneTelemetry } from '../vision/SpacingPhysicsEngine.js';
import { listBlueprints } from './ArchetypeMatcher.js';
import type {
  AnatomicalZone,
  AppAnatomicalBlueprint,
  AppDensityMode,
  AppMode,
  ArchetypeId,
  CollectedShotRecord,
  CollectedTargetManifest,
  InspectorSide,
  ReferenceCollectionManifest,
} from './types.js';

export interface CompileBlueprintMeta {
  readonly id: string;
  readonly name: string;
  readonly vendor?: string;
  readonly mode: AppMode;
  readonly archetypeId: ArchetypeId;
  readonly archetypeName: string;
  readonly referenceUrl: string;
  readonly densityMode?: AppDensityMode;
}

export interface CollectReferencesOptions {
  readonly sample?: number;
  readonly limit?: number;
  readonly mode?: AppMode;
  readonly archetypeId?: ArchetypeId;
  readonly outputDir?: string;
  readonly shotsPerSite?: number;
  readonly viewport?: {
    readonly width: number;
    readonly height: number;
    readonly deviceScaleFactor?: number;
  };
  readonly timeoutMs?: number;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, round4(n)));
}

/**
 * Compiles any screenshot PNG buffer into a normalized (0.0-1.0) AppAnatomicalBlueprint
 * using Stage 4 CV zone segmentation and Stage 3 biological squint saliency.
 */
export async function compileImageToAnatomicalBlueprint(
  pngBuffer: Buffer,
  meta: CompileBlueprintMeta,
): Promise<AppAnatomicalBlueprint> {
  const cv = extractCvZoneTelemetry(pngBuffer);
  const squint = await analyzeBiologicalSquint(pngBuffer, { topK: 3 });

  const zones: AnatomicalZone[] = cv.panels.map((p, idx) => {
    const role =
      p.role === 'top'
        ? 'top-bar'
        : p.role === 'bottom'
          ? 'bottom-dock'
          : p.role === 'left'
            ? 'left-rail'
            : 'right-inspector';
    return {
      id: `cv-${p.role}-${idx}`,
      role,
      label: `CV Detected ${p.role.toUpperCase()} Chrome`,
      rect: p.normalizedRect,
      typicalPx: {
        width: Math.max(1, Math.round(p.box.width)),
        height: Math.max(1, Math.round(p.box.height)),
      },
      collapsibleAtWindowsDpi: p.role === 'left' || p.role === 'right' || p.role === 'bottom',
    };
  });

  zones.push({
    id: 'cv-primary-stage',
    role: meta.mode === 'showcase' ? 'hero-stage' : 'primary-stage',
    label: meta.mode === 'showcase' ? 'CV Hero / Content Stage' : 'CV Primary Work Stage',
    rect: cv.normalizedWorkRect,
    typicalPx: {
      width: Math.max(1, Math.round(cv.workBox.width)),
      height: Math.max(1, Math.round(cv.workBox.height)),
    },
    collapsibleAtWindowsDpi: false,
  });

  const topPeak = squint.peaks[0];
  const ctaRect = topPeak
    ? {
        x: clamp01(topPeak.boundingBox.x / cv.width),
        y: clamp01(topPeak.boundingBox.y / cv.height),
        w: clamp01(Math.max(0.05, topPeak.boundingBox.width / cv.width)),
        h: clamp01(Math.max(0.035, topPeak.boundingBox.height / cv.height)),
      }
    : { x: 0.84, y: 0.015, w: 0.14, h: 0.042 };

  const ctaQuadrant = topPeak
    ? topPeak.quadrant
    : classifyPointQuadrant(
        (ctaRect.x + ctaRect.w * 0.5) * cv.width,
        (ctaRect.y + ctaRect.h * 0.5) * cv.height,
        cv.width,
        cv.height,
      );

  const rightPanel = cv.panels.find((p) => p.role === 'right');
  const leftPanel = cv.panels.find((p) => p.role === 'left');
  const bottomPanel = cv.panels.find((p) => p.role === 'bottom');

  let inspectorSide: InspectorSide = 'none';
  let inspectorWidthPx = 0;
  if (rightPanel) {
    inspectorSide = 'right';
    inspectorWidthPx = Math.round(rightPanel.box.width);
  } else if (leftPanel) {
    inspectorSide = 'left';
    inspectorWidthPx = Math.round(leftPanel.box.width);
  } else if (bottomPanel) {
    inspectorSide = 'bottom';
    inspectorWidthPx = Math.round(bottomPanel.box.height);
  }

  return {
    id: meta.id,
    name: meta.name,
    vendor: meta.vendor ?? 'Collected Reference',
    mode: meta.mode,
    archetypeId: meta.archetypeId,
    archetypeName: meta.archetypeName,
    referenceUrl: meta.referenceUrl,
    canonicalResolution: { width: cv.width, height: cv.height },
    chromeBudgetRatio: cv.chromeBudgetRatio,
    canvasRatio: cv.canvasRatio,
    densityMode: meta.densityMode ?? (meta.mode === 'showcase' ? 'editorial' : 'standard'),
    zones,
    primaryCta: {
      label: 'Detected Focal CTA',
      quadrant: ctaQuadrant,
      rect: ctaRect,
      accentRole: 'primary-accent',
    },
    inspector: {
      present: inspectorSide !== 'none',
      side: inspectorSide,
      widthPx: inspectorWidthPx,
    },
    commandSearch: {
      present: false,
      shortcut: 'Ctrl+K',
      quadrant: 'top-bar',
    },
    windowsDpiAdaptations: {
      scale125Note: `Compiled at ${cv.width}x${cv.height}; chrome occupies ${Math.round(cv.chromeBudgetRatio * 100)}%.`,
      scale150Note: `Keep collapsible side/bottom panels <=40% total area under 150% DPI.`,
    },
    copyThis: [
      `Stage allocation ${Math.round(cv.canvasRatio * 100)}% vs chrome ${Math.round(cv.chromeBudgetRatio * 100)}%`,
      `Primary saliency focal anchor in ${ctaQuadrant}`,
    ],
    avoidThis: [
      'Unbounded chrome panels exceeding 40% viewport area',
    ],
  };
}

// Reliable public reference fallback URLs (official product & gallery pages) used if
// a sampled domain refuses headless connections or times out.
const RELIABLE_FALLBACK_TARGETS: readonly {
  readonly id: string;
  readonly name: string;
  readonly mode: AppMode;
  readonly archetypeId: ArchetypeId;
  readonly archetypeName: string;
  readonly url: string;
}[] = [
  {
    id: 'linear',
    name: 'Linear',
    mode: 'workbench',
    archetypeId: 'productivity-apple-hig',
    archetypeName: 'Productivity & Apple HIG Precision',
    url: 'https://linear.app/',
  },
  {
    id: 'vercel-dashboard',
    name: 'Vercel',
    mode: 'workbench',
    archetypeId: 'monitoring-finance-dashboards',
    archetypeName: 'Monitoring, Finance & System Dashboards',
    url: 'https://vercel.com/',
  },
  {
    id: 'visual-studio-code',
    name: 'Visual Studio Code',
    mode: 'workbench',
    archetypeId: 'ide-ai-dev',
    archetypeName: 'IDE & AI Developer Tools',
    url: 'https://code.visualstudio.com/',
  },
  {
    id: 'raycast',
    name: 'Raycast',
    mode: 'workbench',
    archetypeId: 'productivity-apple-hig',
    archetypeName: 'Productivity & Apple HIG Precision',
    url: 'https://www.raycast.com/',
  },
  {
    id: 'obsidian',
    name: 'Obsidian',
    mode: 'workbench',
    archetypeId: 'productivity-apple-hig',
    archetypeName: 'Productivity & Apple HIG Precision',
    url: 'https://obsidian.md/',
  },
  {
    id: 'godot-or-blender',
    name: 'Blender',
    mode: 'workbench',
    archetypeId: 'design-3d-visual',
    archetypeName: 'Design, 3D & Visual Canvas',
    url: 'https://www.blender.org/',
  },
  {
    id: 'darkmodedesign-showcase',
    name: 'Dark Mode Design Showcase',
    mode: 'showcase',
    archetypeId: 'showcase-editorial-dark',
    archetypeName: 'Showcase: Editorial Dark & Manifesto',
    url: 'https://www.darkmodedesign.com/',
  },
  {
    id: 'land-book-showcase',
    name: 'Land-book Showcase',
    mode: 'showcase',
    archetypeId: 'showcase-product-bento',
    archetypeName: 'Showcase: Interactive Split & Bento Grid',
    url: 'https://land-book.com/',
  },
];

async function capturePageThreeViews(
  page: Page,
  targetUrl: string,
  targetDir: string,
  targetId: string,
  shotsPerSite: number,
  timeoutMs: number,
): Promise<{ finalUrl: string; shots: CollectedShotRecord[]; heroBuffer: Buffer | null }> {
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  await page.waitForTimeout(900);

  const stages: readonly ('hero' | 'mid' | 'lower')[] = (['hero', 'mid', 'lower'] as const).slice(
    0,
    Math.max(1, Math.min(3, shotsPerSite)),
  );
  const shots: CollectedShotRecord[] = [];
  let heroBuffer: Buffer | null = null;

  for (const stage of stages) {
    if (stage === 'mid') {
      await page.evaluate(() => {
        const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo({ top: Math.round(maxY * 0.4), behavior: 'instant' as ScrollBehavior });
      });
      await page.waitForTimeout(350);
    } else if (stage === 'lower') {
      await page.evaluate(() => {
        const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo({ top: Math.round(maxY * 0.8), behavior: 'instant' as ScrollBehavior });
      });
      await page.waitForTimeout(350);
    }

    const buf = await page.screenshot({ type: 'png' });
    if (stage === 'hero') {
      heroBuffer = buf;
    }
    const decoded = PNG.sync.read(buf);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const fileName = `${targetId}_${stage}.png`;
    const fullPath = path.join(targetDir, fileName);
    fs.writeFileSync(fullPath, buf);

    shots.push({
      fileName,
      relativePath: path.posix.join(targetId, fileName),
      scrollStage: stage,
      sha256,
      width: decoded.width,
      height: decoded.height,
      bytes: buf.length,
    });
  }

  return {
    finalUrl: page.url(),
    shots,
    heroBuffer,
  };
}

/**
 * Real Playwright Windows reference collector.
 * Saves screenshots strictly under `.blindfold-cache/references/` (gitignored) with SHA-256 manifest
 * and compiles captured hero PNGs into anatomical blueprints.
 */
export async function collectReferences(
  options: CollectReferencesOptions = {},
): Promise<ReferenceCollectionManifest> {
  const outputDir = path.resolve(
    options.outputDir ?? path.join(process.cwd(), '.blindfold-cache', 'references'),
  );
  fs.mkdirSync(outputDir, { recursive: true });
  const compiledDir = path.join(outputDir, 'compiled');
  fs.mkdirSync(compiledDir, { recursive: true });

  const requestedCount = Math.max(1, options.sample ?? options.limit ?? 5);
  const shotsPerSite = Math.max(1, Math.min(3, options.shotsPerSite ?? 3));
  const timeoutMs = options.timeoutMs ?? 15000;
  const viewport = {
    width: options.viewport?.width ?? 1440,
    height: options.viewport?.height ?? 900,
    deviceScaleFactor: options.viewport?.deviceScaleFactor ?? 1,
  };

  // Prioritize known responsive showcase + workbench targets first when sampling,
  // while honoring mode/archetypeId filters.
  const catalog = listBlueprints({
    ...(options.mode ? { mode: options.mode } : {}),
    ...(options.archetypeId ? { archetypeId: options.archetypeId } : {}),
  });

  const preferredOrderIds = new Set([
    'linear',
    'visual-studio-code',
    'obsidian',
    'raycast',
    'blender',
    'kinetic-dark-saas-hero',
    'editorial-dark-showcase',
    'architectural-bento-showcase',
    'split-interactive-demo',
    'vercel-dashboard',
    'supabase-studio',
    'n8n',
    'figma',
  ]);

  const sortedCatalog = [...catalog].sort((a, b) => {
    const ap = preferredOrderIds.has(a.id) ? 0 : 1;
    const bp = preferredOrderIds.has(b.id) ? 0 : 1;
    return ap - bp;
  });

  const targetsToRun = sortedCatalog.slice(0, requestedCount);

  const detected = detectWindowsChromiumBrowser();
  const launchOpts: LaunchOptions = {
    headless: true,
    ...(detected.executablePath ? { executablePath: detected.executablePath } : {}),
    ...(detected.channel ? { channel: detected.channel } : {}),
  };

  let browser: Browser | null = null;
  const results: CollectedTargetManifest[] = [];
  let fallbackCursor = 0;

  try {
    browser = await chromium.launch(launchOpts);
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: viewport.deviceScaleFactor,
    });

    for (const bp of targetsToRun) {
      const targetDir = path.join(outputDir, bp.id);
      fs.mkdirSync(targetDir, { recursive: true });
      const page = await context.newPage();

      let finalUrl = bp.referenceUrl;
      let shots: CollectedShotRecord[] = [];
      let heroBuffer: Buffer | null = null;
      let status: 'ok' | 'fallback' | 'failed' = 'ok';
      let usedFallbackUrl = false;
      let errMsg: string | undefined;

      try {
        const cap = await capturePageThreeViews(
          page,
          bp.referenceUrl,
          targetDir,
          bp.id,
          shotsPerSite,
          timeoutMs,
        );
        finalUrl = cap.finalUrl;
        shots = cap.shots;
        heroBuffer = cap.heroBuffer;
      } catch (err) {
        errMsg = err instanceof Error ? err.message : String(err);
        // Try a single reliable public reference fallback URL if primary site blocked or timed out
        const fallbackCandidates = RELIABLE_FALLBACK_TARGETS.filter(
          (f) => (!options.mode || f.mode === options.mode) && f.url !== bp.referenceUrl,
        );
        const fb = fallbackCandidates[fallbackCursor % Math.max(1, fallbackCandidates.length)];
        fallbackCursor++;
        if (fb) {
          try {
            const cap = await capturePageThreeViews(
              page,
              fb.url,
              targetDir,
              bp.id,
              shotsPerSite,
              timeoutMs,
            );
            finalUrl = cap.finalUrl;
            shots = cap.shots;
            heroBuffer = cap.heroBuffer;
            status = 'fallback';
            usedFallbackUrl = true;
          } catch (fbErr) {
            status = 'failed';
            errMsg = `${errMsg} | fallback failed: ${fbErr instanceof Error ? fbErr.message : String(fbErr)}`;
          }
        } else {
          status = 'failed';
        }
      } finally {
        await page.close().catch(() => {});
      }

      let compiledBlueprintPath: string | undefined;
      if (heroBuffer) {
        const compiled = await compileImageToAnatomicalBlueprint(heroBuffer, {
          id: bp.id,
          name: bp.name,
          vendor: bp.vendor,
          mode: bp.mode,
          archetypeId: bp.archetypeId,
          archetypeName: bp.archetypeName,
          referenceUrl: finalUrl,
          densityMode: bp.densityMode,
        });
        compiledBlueprintPath = path.posix.join('compiled', `${bp.id}.blueprint.json`);
        fs.writeFileSync(
          path.join(compiledDir, `${bp.id}.blueprint.json`),
          `${JSON.stringify(compiled, null, 2)}\n`,
          'utf8',
        );
      }

      results.push({
        id: bp.id,
        name: bp.name,
        mode: bp.mode,
        archetypeId: bp.archetypeId,
        url: bp.referenceUrl,
        finalUrl,
        status,
        usedFallbackUrl,
        ...(errMsg && status === 'failed' ? { error: errMsg } : {}),
        capturedAtIso: new Date().toISOString(),
        shots,
        ...(compiledBlueprintPath ? { compiledBlueprintPath } : {}),
      });
    }

    await context.close().catch(() => {});
  } catch (err) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `ReferenceCollector Playwright launch failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }

  const succeeded = results.filter((r) => r.status !== 'failed' && r.shots.length > 0).length;
  const totalShots = results.reduce((acc, r) => acc + r.shots.length, 0);

  const manifest: ReferenceCollectionManifest = {
    version: 1,
    collectedAtIso: new Date().toISOString(),
    outputDir,
    viewport,
    browserKind: detected.kind,
    targetsAttempted: results.length,
    targetsSucceeded: succeeded,
    totalShots,
    targets: results,
  };

  fs.writeFileSync(
    path.join(outputDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );

  return manifest;
}

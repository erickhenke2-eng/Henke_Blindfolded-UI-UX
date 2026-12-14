import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import {
  collectReferences,
  compareAgainstArchetype,
  compileImageToAnatomicalBlueprint,
  getAllArchetypeIds,
  getArchetypeConsensus,
  getBlueprintById,
  listBlueprints,
  loadAllBlueprints,
  matchArchetypeFromScreen,
  resolveBenchPackageRoot,
  resolveBlueprintsRoot,
  resolveWireframesRoot,
  WORKBENCH_ARCHETYPES,
} from '../src/bench/index.js';
import { runCli } from '../src/cli/index.js';
import { drawRectFilled } from '../src/utils/bitmapFont.js';
import { auditSpacingFrame } from '../src/vision/index.js';

function getDirSizeBytes(dirPath: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += getDirSizeBytes(full);
    } else if (entry.isFile()) {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

function makeSyntheticWorkbenchPng(options: {
  width?: number;
  height?: number;
  topH?: number;
  bottomH?: number;
  leftW?: number;
  rightW?: number;
  ctaBox?: { x: number; y: number; w: number; h: number };
}): Buffer {
  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const png = new PNG({ width, height });
  // Dark neutral canvas stage
  drawRectFilled(png, 0, 0, width, height, { r: 14, g: 18, b: 28, a: 255 });

  const topH = options.topH ?? 44;
  const bottomH = options.bottomH ?? 0;
  const leftW = options.leftW ?? 0;
  const rightW = options.rightW ?? 0;

  if (topH > 0) {
    drawRectFilled(png, 0, 0, width, topH, { r: 30, g: 38, b: 56, a: 255 });
  }
  if (bottomH > 0) {
    drawRectFilled(png, 0, height - bottomH, width, bottomH, { r: 28, g: 35, b: 52, a: 255 });
  }
  if (leftW > 0) {
    drawRectFilled(png, 0, topH, leftW, height - topH - bottomH, {
      r: 25,
      g: 32,
      b: 48,
      a: 255,
    });
  }
  if (rightW > 0) {
    drawRectFilled(png, width - rightW, topH, rightW, height - topH - bottomH, {
      r: 25,
      g: 32,
      b: 48,
      a: 255,
    });
  }

  if (options.ctaBox) {
    drawRectFilled(
      png,
      options.ctaBox.x,
      options.ctaBox.y,
      options.ctaBox.w,
      options.ctaBox.h,
      { r: 59, g: 130, b: 246, a: 255 },
    );
  }

  return PNG.sync.write(png);
}

describe('Stage 5: Atlas Bench 100-App Catalog, Wireframes & Jakob Law', () => {
  it('contains exactly 100 unique workbench apps across 10 archetypes with expected distributions', () => {
    const all = loadAllBlueprints(true);
    const workbench = listBlueprints({ mode: 'workbench' });
    expect(workbench).toHaveLength(100);
    expect(all.length).toBeGreaterThanOrEqual(108);

    const uniqueIds = new Set(workbench.map((b) => b.id));
    expect(uniqueIds.size).toBe(100);

    const expectedCounts: Record<string, number> = {
      'daw-audio': 10,
      'video-nle-vfx': 10,
      'ide-ai-dev': 12,
      'design-3d-visual': 10,
      'productivity-apple-hig': 12,
      'communication-community': 10,
      'browsers-research': 8,
      'stores-launchers-streaming': 10,
      'monitoring-finance-dashboards': 10,
      'creative-utilities-nocode': 8,
    };

    for (const [archId, expected] of Object.entries(expectedCounts)) {
      const items = listBlueprints({
        mode: 'workbench',
        archetypeId: archId as keyof typeof WORKBENCH_ARCHETYPES,
      });
      expect(items, `Expected ${expected} apps in ${archId}`).toHaveLength(expected);
    }

    // Spot-check key domain champions and explicit requirements
    const logic = getBlueprintById('logic-pro');
    expect(logic?.inspector.side).toBe('left');
    expect(logic?.copyThis.join(' ')).toMatch(/single-window/i);

    const fl = getBlueprintById('fl-studio');
    expect(fl?.copyThis.join(' ')).toMatch(/Piano Roll/i);
    expect(fl?.avoidThis.join(' ')).toMatch(/overlapping/i);

    const fcp = getBlueprintById('final-cut-pro');
    expect(fcp?.primaryCta.quadrant).toBe('top-bar');
    expect(fcp?.copyThis.join(' ')).toMatch(/Magnetic Timeline/i);

    const xcode = getBlueprintById('xcode-instruments');
    expect(xcode?.copyThis.join(' ')).toMatch(/collapsible/i);

    const linear = getBlueprintById('linear');
    expect(linear?.densityMode).toBe('dense');
    expect(linear?.commandSearch.present).toBe(true);

    const keynote = getBlueprintById('keynote');
    expect(keynote?.copyThis.join(' ')).toMatch(/contextual/i);
  });

  it('validates normalized 0..1 coordinates, DPI notes, copyThis/avoidThis, and SVG wireframes < 3.5 KB & total < 5 MB', () => {
    const all = loadAllBlueprints();
    const wireframesRoot = resolveWireframesRoot();
    const blueprintsRoot = resolveBlueprintsRoot();

    for (const bp of all) {
      expect(bp.chromeBudgetRatio).toBeGreaterThan(0);
      expect(bp.chromeBudgetRatio).toBeLessThan(1);
      expect(bp.canvasRatio).toBeGreaterThan(0);
      expect(bp.canvasRatio).toBeLessThanOrEqual(1);
      expect(Math.abs(bp.chromeBudgetRatio + bp.canvasRatio - 1)).toBeLessThan(0.01);

      expect(bp.windowsDpiAdaptations.scale125Note.length).toBeGreaterThan(10);
      expect(bp.windowsDpiAdaptations.scale150Note.length).toBeGreaterThan(10);
      expect(bp.copyThis.length).toBeGreaterThan(0);
      expect(bp.avoidThis.length).toBeGreaterThan(0);

      for (const z of bp.zones) {
        expect(z.rect.x).toBeGreaterThanOrEqual(0);
        expect(z.rect.y).toBeGreaterThanOrEqual(0);
        expect(z.rect.w).toBeGreaterThan(0);
        expect(z.rect.h).toBeGreaterThan(0);
        expect(z.rect.x + z.rect.w).toBeLessThanOrEqual(1.005);
        expect(z.rect.y + z.rect.h).toBeLessThanOrEqual(1.005);
      }

      const svgPath = path.join(wireframesRoot, `${bp.id}.svg`);
      expect(fs.existsSync(svgPath), `Missing SVG for ${bp.id}`).toBe(true);
      const svgSize = fs.statSync(svgPath).size;
      expect(svgSize, `SVG too large for ${bp.id}: ${svgSize} bytes`).toBeLessThan(3584);
      const svgContent = fs.readFileSync(svgPath, 'utf8');
      expect(svgContent).toContain('viewBox="0 0 960 540"');
      expect(svgContent).toContain('CHROME');
    }

    // 8+ showcase blueprints covering motionsites.ai, darkmodedesign, godly.website, land-book
    const showcase = listBlueprints({ mode: 'showcase' });
    expect(showcase.length).toBeGreaterThanOrEqual(8);
    const showcaseText = showcase.map((s) => `${s.vendor} ${s.referenceUrl}`).join(' ');
    expect(showcaseText).toContain('motionsites.ai');
    expect(showcaseText).toContain('darkmodedesign');
    expect(showcaseText).toContain('godly.website');
    expect(showcaseText).toContain('land-book');

    // 10 workbench archetype consensus SVGs
    for (const archId of getAllArchetypeIds('workbench')) {
      const archSvg = path.join(wireframesRoot, 'archetypes', `${archId}.svg`);
      expect(fs.existsSync(archSvg), `Missing archetype SVG for ${archId}`).toBe(true);
      expect(fs.statSync(archSvg).size).toBeLessThan(3584);
    }

    const totalBytes = getDirSizeBytes(blueprintsRoot) + getDirSizeBytes(wireframesRoot);
    expect(totalBytes).toBeLessThan(5 * 1024 * 1024);
  });

  it('computes accurate ArchetypeConsensus and matches screens to archetypes', () => {
    const videoConsensus = getArchetypeConsensus('video-nle-vfx');
    expect(videoConsensus.appCount).toBe(10);
    expect(videoConsensus.dominantCtaQuadrant).toBe('top-bar');
    expect(videoConsensus.dominantCtaQuadrantPct).toBeGreaterThanOrEqual(80);
    expect(videoConsensus.dominantInspectorSide).toBe('right');

    const nlePng = makeSyntheticWorkbenchPng({
      topH: 42,
      leftW: 260,
      rightW: 260,
      bottomH: 230,
      ctaBox: { x: 1120, y: 8, w: 130, h: 28 },
    });
    const match = matchArchetypeFromScreen({
      pngBuffer: nlePng,
      mode: 'workbench',
      keywords: ['timeline', 'export', 'video'],
    });
    expect(match.bestArchetype.archetypeId).toBe('video-nle-vfx');
    expect(match.topChampionBlueprints).toHaveLength(3);
  });

  it('detects Jakob Law muscle-memory breaks citing consensus % and champion apps, and passes compliant screens', () => {
    // 1. Misplaced CTA + inverted inspector + bloated chrome at 150% DPI + missing quick search
    const badPng = makeSyntheticWorkbenchPng({
      width: 1280,
      height: 720,
      topH: 76,
      leftW: 380,
      rightW: 0,
      bottomH: 220,
      ctaBox: { x: 1020, y: 635, w: 180, h: 48 },
    });
    const spacingReport = auditSpacingFrame({
      pngBuffer: badPng,
      viewport: { width: 1280, height: 720, deviceScaleFactor: 1.5 },
    });
    const badCompare = compareAgainstArchetype({
      pngBuffer: badPng,
      mode: 'workbench',
      hintArchetypeId: 'video-nle-vfx',
      spacingReport,
      declaredCtaBox: { x: 1020, y: 635, width: 180, height: 48 },
      declaredInspectorSide: 'left',
      declaredInspectorWidthPx: 340,
      hasQuickSearch: false,
      windowsDpiScalePercent: 150,
      detectedAntiPatterns: ['Floating overlapping child windows'],
    });

    expect(badCompare.passed).toBe(false);
    expect(badCompare.muscleMemoryScore).toBeLessThan(65);
    const codes = badCompare.brokenExpectations.map((f) => f.code);
    expect(codes).toContain('JAKOB_CTA_QUADRANT_MISMATCH');
    expect(codes).toContain('JAKOB_INSPECTOR_SIDE_INVERTED');
    expect(codes).toContain('JAKOB_CHROME_BUDGET_EXCEEDS_ARCHETYPE');
    expect(codes).toContain('JAKOB_WINDOWS_DPI_DRAWER_STARVATION');
    expect(codes).toContain('JAKOB_QUICK_COMMAND_MISSING');
    expect(codes).toContain('JAKOB_ANTI_PATTERN_WARNING');
    expect(badCompare.brokenExpectations[0]!.message).toMatch(/Final Cut Pro|CapCut|DaVinci/i);
    expect(fs.existsSync(badCompare.championWireframeSvgPath)).toBe(true);
    expect(fs.existsSync(badCompare.archetypeWireframeSvgPath)).toBe(true);

    // 2. Clean compliant Video NLE layout passes Jakob Law comparator
    const goodPng = makeSyntheticWorkbenchPng({
      width: 1440,
      height: 900,
      topH: 48,
      leftW: 190,
      rightW: 220,
      bottomH: 0,
      ctaBox: { x: 1260, y: 8, w: 150, h: 32 },
    });
    const goodCompare = compareAgainstArchetype({
      pngBuffer: goodPng,
      mode: 'workbench',
      hintArchetypeId: 'video-nle-vfx',
      declaredCtaBox: { x: 1260, y: 8, width: 150, height: 32 },
      declaredInspectorSide: 'right',
      declaredInspectorWidthPx: 240,
      hasQuickSearch: true,
    });
    expect(goodCompare.passed).toBe(true);
    expect(goodCompare.muscleMemoryScore).toBe(100);
  });

  it('compiles a PNG buffer into a valid normalized AppAnatomicalBlueprint via CV', async () => {
    const pngBuf = makeSyntheticWorkbenchPng({
      width: 1280,
      height: 720,
      topH: 44,
      leftW: 220,
      rightW: 0,
      bottomH: 0,
      ctaBox: { x: 1120, y: 8, w: 120, h: 28 },
    });
    const compiled = await compileImageToAnatomicalBlueprint(pngBuf, {
      id: 'cv-test-app',
      name: 'CV Test App',
      mode: 'workbench',
      archetypeId: 'ide-ai-dev',
      archetypeName: 'IDE & AI Developer Tools',
      referenceUrl: 'https://example.com',
    });

    expect(compiled.canonicalResolution).toEqual({ width: 1280, height: 720 });
    expect(compiled.chromeBudgetRatio).toBeGreaterThan(0.15);
    expect(compiled.canvasRatio).toBeGreaterThan(0.6);
    expect(compiled.zones.some((z) => z.role === 'top-bar')).toBe(true);
    expect(compiled.zones.some((z) => z.role === 'left-rail')).toBe(true);
    expect(compiled.zones.some((z) => z.role === 'primary-stage')).toBe(true);
    expect(compiled.primaryCta.rect.w).toBeGreaterThan(0);
    expect(compiled.primaryCta.rect.h).toBeGreaterThan(0);
  });

  it('collects 5 real Windows Playwright references into gitignored .blindfold-cache/references/ with SHA-256 manifest', async () => {
    const root = resolveBenchPackageRoot();
    const outDir = path.join(root, '.blindfold-cache', 'references');

    // Verify .blindfold-cache is ignored by git
    const gitIgnoreCheck = execFileSync('git', ['check-ignore', '.blindfold-cache'], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
    expect(gitIgnoreCheck).toContain('.blindfold-cache');

    const manifest = await collectReferences({
      sample: 5,
      shotsPerSite: 3,
      outputDir: outDir,
      timeoutMs: 15000,
    });

    expect(manifest.targetsAttempted).toBe(5);
    expect(manifest.targetsSucceeded).toBe(5);
    expect(manifest.totalShots).toBeGreaterThanOrEqual(5 * 3);
    expect(fs.existsSync(path.join(outDir, 'manifest.json'))).toBe(true);

    for (const target of manifest.targets) {
      expect(target.status).not.toBe('failed');
      expect(target.shots.length).toBe(3);
      for (const shot of target.shots) {
        const shotFile = path.join(outDir, shot.relativePath);
        expect(fs.existsSync(shotFile)).toBe(true);
        const raw = fs.readFileSync(shotFile);
        const actualSha = crypto.createHash('sha256').update(raw).digest('hex');
        expect(actualSha).toBe(shot.sha256);
      }
      expect(target.compiledBlueprintPath).toBeTruthy();
      expect(fs.existsSync(path.join(outDir, target.compiledBlueprintPath!))).toBe(true);
    }

    // Also verify CLI bench list --summary runs cleanly
    const exitCode = await runCli(['bench', 'list', '--summary']);
    expect(exitCode).toBe(0);
  }, 90000);
});

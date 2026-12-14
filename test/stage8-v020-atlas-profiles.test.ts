import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import {
  APPLE_TACTILE_BLUEPRINTS,
  compareAgainstArchetype,
  DAW_ANALOG_BLUEPRINTS,
  getAllArchetypeIds,
  getArchetypeConsensus,
  getBlueprintById,
  listBlueprints,
  loadAllBlueprints,
  resolveBlueprintsRoot,
  resolveWireframesRoot,
} from '../src/bench/index.js';
import { runCli } from '../src/cli/index.js';
import { drawRectFilled } from '../src/utils/bitmapFont.js';

function makeFramePng(options: {
  width?: number;
  height?: number;
  topH?: number;
  bottomH?: number;
  leftW?: number;
  rightW?: number;
  ctaBox?: { x: number; y: number; w: number; h: number };
}): Buffer {
  const width = options.width ?? 1440;
  const height = options.height ?? 900;
  const png = new PNG({ width, height });
  drawRectFilled(png, 0, 0, width, height, { r: 14, g: 18, b: 28, a: 255 });

  const topH = options.topH ?? 0;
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

const EXPECTED_DAW_ANALOG_IDS = [
  'fl-studio-piano-roll-rack',
  'logic-pro-single-window',
  'pro-tools-mix-edit-bridge',
  'ableton-live-session-rack',
  'ssl-4000-eg-channel-strip',
  'uad-1176-fet-limiter',
  'uad-teletronix-la2a',
  'uad-api-vision-strip',
  'rupert-neve-5088-shelford',
  'waves-ssl-cla-hybrid',
  'softube-console-1-strip',
  'fabfilter-pro-q-pro-c',
] as const;

const EXPECTED_APPLE_TACTILE_IDS = [
  'macos-hig-3tier-context-menu',
  'apple-cherry-pick-decision-popup',
  'apple-instant-bypass-ab-compare',
  'apple-ghost-coachmark-spotlight',
  'apple-radial-flick-marking-menu',
  'apple-one-click-autorescue-traffic-light',
] as const;

describe('Stage 8: v0.2.0 Atlas Modes & Jakob Workstation/Hybrid Profiles', () => {
  it('preserves 100 workbench + 8 showcase blueprints and adds 12 daw-and-analog-hardware + 6 apple-tactile-popups-and-context blueprints & SVGs', () => {
    const all = loadAllBlueprints(true);
    expect(all.length).toBeGreaterThanOrEqual(126);

    const workbench = listBlueprints({ mode: 'workbench' });
    expect(workbench).toHaveLength(100);
    expect(getAllArchetypeIds('workbench')).toHaveLength(10);

    const showcase = listBlueprints({ mode: 'showcase' });
    expect(showcase.length).toBeGreaterThanOrEqual(8);

    const dawAnalog = listBlueprints({ mode: 'daw-and-analog-hardware' });
    expect(dawAnalog).toHaveLength(12);
    expect(DAW_ANALOG_BLUEPRINTS).toHaveLength(12);
    expect(dawAnalog.map((b) => b.id).sort()).toEqual([...EXPECTED_DAW_ANALOG_IDS].sort());

    const appleTactile = listBlueprints({ mode: 'apple-tactile-popups-and-context' });
    expect(appleTactile).toHaveLength(6);
    expect(APPLE_TACTILE_BLUEPRINTS).toHaveLength(6);
    expect(appleTactile.map((b) => b.id).sort()).toEqual([...EXPECTED_APPLE_TACTILE_IDS].sort());

    // Enriched workbench DAW entries preserve required terms and properties
    expect(getBlueprintById('logic-pro')?.inspector.side).toBe('left');
    expect(getBlueprintById('logic-pro')?.copyThis.join(' ')).toMatch(/single-window/i);
    expect(getBlueprintById('fl-studio')?.copyThis.join(' ')).toMatch(/Piano Roll/i);
    expect(getBlueprintById('fl-studio')?.avoidThis.join(' ')).toMatch(/overlapping/i);
    expect(getBlueprintById('pro-tools')?.copyThis.join(' ')).toMatch(/peak-hold/i);
    expect(getBlueprintById('ableton-live')?.copyThis.join(' ')).toMatch(/1px-2px/i);

    const blueprintsRoot = resolveBlueprintsRoot();
    const wireframesRoot = resolveWireframesRoot();

    for (const id of EXPECTED_DAW_ANALOG_IDS) {
      const jsonPath = path.join(blueprintsRoot, 'daw-and-analog-hardware', `${id}.json`);
      const svgPath = path.join(wireframesRoot, `${id}.svg`);
      expect(fs.existsSync(jsonPath), `Missing JSON ${jsonPath}`).toBe(true);
      expect(fs.existsSync(svgPath), `Missing SVG ${svgPath}`).toBe(true);
      expect(fs.statSync(svgPath).size).toBeLessThan(3584);
      const svg = fs.readFileSync(svgPath, 'utf8');
      expect(svg).toContain('viewBox="0 0 960 540"');
      expect(svg).toContain('CHROME');
    }

    for (const id of EXPECTED_APPLE_TACTILE_IDS) {
      const jsonPath = path.join(blueprintsRoot, 'apple-tactile-popups-and-context', `${id}.json`);
      const svgPath = path.join(wireframesRoot, `${id}.svg`);
      expect(fs.existsSync(jsonPath), `Missing JSON ${jsonPath}`).toBe(true);
      expect(fs.existsSync(svgPath), `Missing SVG ${svgPath}`).toBe(true);
      expect(fs.statSync(svgPath).size).toBeLessThan(3584);
      const svg = fs.readFileSync(svgPath, 'utf8');
      expect(svg).toContain('viewBox="0 0 960 540"');
      expect(svg).toContain('CHROME');
    }

    for (const archId of ['daw-and-analog-hardware', 'apple-tactile-popups-and-context'] as const) {
      const archSvgPath = path.join(wireframesRoot, 'archetypes', `${archId}.svg`);
      expect(fs.existsSync(archSvgPath), `Missing consensus SVG ${archSvgPath}`).toBe(true);
      expect(fs.statSync(archSvgPath).size).toBeLessThan(3584);
      const consensus = getArchetypeConsensus(archId);
      expect(consensus.appCount).toBeGreaterThanOrEqual(6);
    }
  });

  it('evaluates workstation-daw profile (passes compliant DAW frame, fails stage-only and >38% chrome frames)', () => {
    const compliantDawPng = makeFramePng({
      width: 1440,
      height: 900,
      topH: 48,
      leftW: 200,
      bottomH: 140,
      ctaBox: { x: 450, y: 10, w: 140, h: 28 },
    });

    const passReport = compareAgainstArchetype({
      pngBuffer: compliantDawPng,
      profile: 'workstation-daw',
      declaredCtaBox: { x: 450, y: 10, width: 140, height: 28 },
      declaredInspectorSide: 'left',
      declaredInspectorWidthPx: 200,
      hasQuickSearch: true,
    });

    expect(passReport.appliedProfile).toBe('workstation-daw');
    expect(passReport.passed).toBe(true);
    expect(passReport.muscleMemoryScore).toBe(100);
    expect(passReport.topChampions.map((c) => c.name)).toEqual([
      'Logic Pro',
      'FL Studio',
      'Pro Tools',
      'SSL 4000 E/G Channel Strip',
      'FabFilter Pro-Q / Pro-C',
    ]);
    expect(fs.existsSync(passReport.championWireframeSvgPath)).toBe(true);
    expect(fs.existsSync(passReport.archetypeWireframeSvgPath)).toBe(true);

    // Stage-only web page lacks persistent top bridge and docked panels -> JAKOB_WORKSTATION_PROFILE_MISMATCH
    const stageOnlyPng = makeFramePng({
      width: 1440,
      height: 900,
      topH: 0,
      leftW: 0,
      rightW: 0,
      bottomH: 0,
      ctaBox: { x: 620, y: 420, w: 180, h: 48 },
    });
    const mismatchReport = compareAgainstArchetype({
      pngBuffer: stageOnlyPng,
      profile: 'workstation-daw',
      declaredCtaBox: { x: 620, y: 420, width: 180, height: 48 },
      hasQuickSearch: true,
    });
    expect(mismatchReport.passed).toBe(false);
    const mismatchCodes = mismatchReport.brokenExpectations.map((f) => f.code);
    expect(mismatchCodes).toContain('JAKOB_WORKSTATION_PROFILE_MISMATCH');
    expect(mismatchCodes).toContain('JAKOB_CTA_QUADRANT_MISMATCH');
    const mismatchFinding = mismatchReport.brokenExpectations.find(
      (f) => f.code === 'JAKOB_WORKSTATION_PROFILE_MISMATCH',
    )!;
    expect(mismatchFinding.message).toContain('SSL 4000 E/G Channel Strip');
    expect(mismatchFinding.message).toContain('FabFilter Pro-Q / Pro-C');

    // Chrome > 38% (e.g. ~40.5%) triggers tightened workstation-daw chrome budget check
    const tightBloatPng = makeFramePng({
      width: 1440,
      height: 900,
      topH: 64,
      leftW: 250,
      bottomH: 200,
      ctaBox: { x: 450, y: 12, w: 140, h: 36 },
    });
    const bloatReport = compareAgainstArchetype({
      pngBuffer: tightBloatPng,
      profile: 'workstation-daw',
      declaredCtaBox: { x: 450, y: 12, width: 140, height: 36 },
      declaredInspectorSide: 'left',
      declaredInspectorWidthPx: 250,
      hasQuickSearch: true,
    });
    expect(bloatReport.passed).toBe(false);
    expect(bloatReport.brokenExpectations.map((f) => f.code)).toContain(
      'JAKOB_CHROME_BUDGET_EXCEEDS_ARCHETYPE',
    );
  });

  it('evaluates capcut-apple-daw-hybrid profile with hybrid champions and tactile recommendations', () => {
    const compliantHybridPng = makeFramePng({
      width: 1440,
      height: 900,
      topH: 48,
      leftW: 190,
      rightW: 220,
      bottomH: 0,
      ctaBox: { x: 1260, y: 8, w: 150, h: 32 },
    });

    const passHybrid = compareAgainstArchetype({
      pngBuffer: compliantHybridPng,
      profile: 'capcut-apple-daw-hybrid',
      declaredCtaBox: { x: 1260, y: 8, width: 150, height: 32 },
      declaredInspectorSide: 'right',
      declaredInspectorWidthPx: 220,
      hasQuickSearch: true,
    });

    expect(passHybrid.appliedProfile).toBe('capcut-apple-daw-hybrid');
    expect(passHybrid.passed).toBe(true);
    expect(passHybrid.topChampions.map((c) => c.name)).toEqual([
      'CapCut Desktop',
      'Final Cut Pro',
      'Logic Pro',
      'FL Studio',
      'Pro Tools',
      'Apple Cherry-Pick Decision Sheet',
      'Apple macOS HIG 3-Tier Context Menu',
    ]);
    expect(passHybrid.recommendations.join(' ')).toMatch(/Apple macOS HIG 3-Tier Context Menu/i);
    expect(passHybrid.recommendations.join(' ')).toMatch(/Apple Cherry-Pick Decision Sheet/i);

    // Flawed frame: stage-only without persistent top bridge + misplaced CTA + inverted inspector
    const flawedHybridPng = makeFramePng({
      width: 1440,
      height: 900,
      topH: 0,
      leftW: 260,
      rightW: 0,
      bottomH: 0,
      ctaBox: { x: 1100, y: 800, w: 160, h: 48 },
    });
    const failHybrid = compareAgainstArchetype({
      pngBuffer: flawedHybridPng,
      profile: 'capcut-apple-daw-hybrid',
      declaredCtaBox: { x: 1100, y: 800, width: 160, height: 48 },
      declaredInspectorSide: 'left',
      hasQuickSearch: false,
    });

    expect(failHybrid.passed).toBe(false);
    const codes = failHybrid.brokenExpectations.map((f) => f.code);
    expect(codes).toContain('JAKOB_WORKSTATION_PROFILE_MISMATCH');
    expect(codes).toContain('JAKOB_CTA_QUADRANT_MISMATCH');
    expect(codes).toContain('JAKOB_INSPECTOR_SIDE_INVERTED');
    expect(failHybrid.brokenExpectations[0]!.message).toContain('CapCut Desktop');
    expect(failHybrid.brokenExpectations[0]!.message).toContain('Apple Cherry-Pick Decision Sheet');
  });

  it('supports CLI bench list --mode daw-and-analog-hardware and bench compare --profile flags', async () => {
    const tmpBase = process.env.BLINDFOLD_TEMP_ROOT ?? os.tmpdir();
    fs.mkdirSync(tmpBase, { recursive: true });
    const tmpDir = fs.mkdtempSync(path.join(tmpBase, 'stage8-cli-'));
    const dawPngPath = path.join(tmpDir, 'daw-ok.png');
    const hybridPngPath = path.join(tmpDir, 'hybrid-ok.png');
    const badPngPath = path.join(tmpDir, 'stage-only.png');

    try {
      fs.writeFileSync(
        dawPngPath,
        makeFramePng({
          width: 1440,
          height: 900,
          topH: 48,
          leftW: 200,
          bottomH: 140,
          ctaBox: { x: 450, y: 10, w: 140, h: 28 },
        }),
      );
      fs.writeFileSync(
        hybridPngPath,
        makeFramePng({
          width: 1440,
          height: 900,
          topH: 48,
          leftW: 190,
          rightW: 220,
          bottomH: 0,
          ctaBox: { x: 1260, y: 8, w: 150, h: 32 },
        }),
      );
      fs.writeFileSync(
        badPngPath,
        makeFramePng({
          width: 1440,
          height: 900,
          topH: 0,
          leftW: 0,
          rightW: 0,
          bottomH: 0,
        }),
      );

      const listDawCode = await runCli([
        'bench',
        'list',
        '--mode',
        'daw-and-analog-hardware',
        '--summary',
        '--json',
      ]);
      expect(listDawCode).toBe(0);

      const listAppleCode = await runCli([
        'bench',
        'list',
        '--mode',
        'apple-tactile-popups-and-context',
        '--json',
      ]);
      expect(listAppleCode).toBe(0);

      const dawPassCode = await runCli([
        'bench',
        'compare',
        '--image',
        dawPngPath,
        '--profile',
        'workstation-daw',
        '--cta-box',
        '450,10,140,28',
        '--inspector',
        'left',
        '--json',
      ]);
      expect(dawPassCode).toBe(0);

      const hybridPassCode = await runCli([
        'bench',
        'compare',
        '--image',
        hybridPngPath,
        '--profile',
        'capcut-apple-daw-hybrid',
        '--cta-box',
        '1260,8,150,32',
        '--inspector',
        'right',
        '--json',
      ]);
      expect(hybridPassCode).toBe(0);

      const failCode = await runCli([
        'bench',
        'compare',
        '--image',
        badPngPath,
        '--profile',
        'workstation-daw',
      ]);
      expect(failCode).toBe(1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 20000);
});

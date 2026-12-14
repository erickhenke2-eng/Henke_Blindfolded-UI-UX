import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { afterAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/cli/index.js';
import {
  Win32BridgeClient,
  type CursorPoint,
} from '../src/drivers/index.js';
import { CommitmentLedger } from '../src/jail/index.js';
import {
  type PersistedPostSessionAudit,
} from '../src/session/index.js';
import { drawRectFilled } from '../src/utils/bitmapFont.js';
import {
  evaluatePrimaryCtaInSquint,
  renderClickMarkerOverlayPng,
  renderHeatmapOverlayPng,
  analyzeBiologicalSquint,
} from '../src/vision/index.js';
import { startCalibrationLabServer } from './calibration-lab/apps.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cleanups: Array<() => Promise<void>> = [];

afterAll(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) {
      await fn().catch(() => {});
    }
  }
});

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

function makeTempDir(prefix: string): string {
  const dir = path.join(
    os.tmpdir(),
    'henke-blindfold-test',
    `${prefix}-${crypto.randomBytes(4).toString('hex')}`,
  );
  fs.mkdirSync(dir, { recursive: true });
  cleanups.push(async () => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function assertOfflineStandaloneHtml5(html: string): void {
  expect(html.toLowerCase()).toContain('<!doctype html>');
  expect(html).toContain('<html');
  expect(html).toContain('</html>');
  expect(html).toContain('data:image/png;base64,');
  // Zero external CDN links or external resource tags
  expect(html).not.toMatch(/<link\b/i);
  expect(html).not.toMatch(/<script\b[^>]*\bsrc=/i);
  expect(html).not.toMatch(/@import\b/i);
  expect(html).not.toMatch(/url\(\s*['"]?https?:\/\//i);
  const withoutSvgXmlns = html.replace(
    /xmlns(?::xlink)?=["']http:\/\/www\.w3\.org\/[^"']+["']/gi,
    '',
  );
  expect(withoutSvgXmlns).not.toMatch(/https?:\/\//i);
}

describe('Stage 6: Offline HTML Reports, CLI Daemon, 7 Skills & Anti-Theater Calibration Lab', () => {
  it('validates all 7 production SKILL.md files with YAML frontmatter, Proprietary Free-Use license, and strict blindfold rules', () => {
    const requiredSkills = [
      'blindfold-walk',
      'human-eye-findability',
      'spacing-physics',
      'atlas-jakob-bench',
      'ui-blueprint-architect',
      'desktop-workstation-craft',
      'tactile-context-and-codirector',
    ] as const;

    for (const slug of requiredSkills) {
      const skillPath = path.join(REPO_ROOT, 'skills', slug, 'SKILL.md');
      expect(fs.existsSync(skillPath), `Missing ${skillPath}`).toBe(true);
      const raw = fs.readFileSync(skillPath, 'utf8');
      expect(raw.startsWith('---')).toBe(true);
      expect(raw).toContain(`name: ${slug}`);
      expect(raw).toContain('license: "Proprietary Free-Use — Copyright (c) 2026 Erick Henke.');
      expect(raw).toMatch(/description:\s+\S+/);
      expect(raw).toMatch(/Zero-DOM|Zero-Source-Code|pixels only/i);
      expect(raw).toContain('blindfold ');
    }

    const blueprintSkill = fs.readFileSync(
      path.join(REPO_ROOT, 'skills', 'ui-blueprint-architect', 'SKILL.md'),
      'utf8',
    );
    expect(blueprintSkill).toContain('100-app');
    expect(blueprintSkill).toContain('125%');
    expect(blueprintSkill).toContain('150%');
    expect(blueprintSkill).toContain('4px');
    expect(blueprintSkill).toContain('saliency');
  });

  it('renders pure pngjs Green/Amber/Red heatmap overlays and red click-marker bullseye PNGs', () => {
    const png = new PNG({ width: 320, height: 180 });
    drawRectFilled(png, 0, 0, 320, 180, { r: 15, g: 23, b: 42, a: 255 });
    const rawBuf = PNG.sync.write(png);

    const heatmapBuf = renderHeatmapOverlayPng(rawBuf, {
      regions: [
        { box: { x: 20, y: 20, width: 100, height: 40 }, severity: 'green', label: 'STANDOUT' },
        { box: { x: 140, y: 20, width: 100, height: 40 }, severity: 'amber', label: 'MODERATE' },
        { box: { x: 20, y: 90, width: 140, height: 50 }, severity: 'red', label: 'DEAD_CLICK' },
      ],
    });
    const decodedHeat = PNG.sync.read(heatmapBuf);
    expect(decodedHeat.width).toBe(320);
    expect(decodedHeat.height).toBe(180);
    expect(Buffer.compare(rawBuf, heatmapBuf)).not.toBe(0);

    // Verify 2px red border pixel on DEAD_CLICK box at (20, 90)
    const idx = (90 * 320 + 20) * 4;
    expect(decodedHeat.data[idx]).toBe(239);
    expect(decodedHeat.data[idx + 1]).toBe(68);
    expect(decodedHeat.data[idx + 2]).toBe(68);

    const markerBuf = renderClickMarkerOverlayPng(rawBuf, { x: 160, y: 90 }, 'S1');
    const decodedMarker = PNG.sync.read(markerBuf);
    expect(decodedMarker.width).toBe(320);
    expect(decodedMarker.height).toBe(180);
    const centerIdx = (90 * 320 + 160) * 4;
    expect(decodedMarker.data[centerIdx]).toBe(239);
    expect(decodedMarker.data[centerIdx + 1]).toBe(68);
  });

  it('runs blindfold init CLI cleanly in a temp workspace', async () => {
    const tmpProject = makeTempDir('init-proj');
    const res = await runCliCapture(['init', '--dir', tmpProject, '--json']);
    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      ok: boolean;
      configPath: string;
      wroteFile: boolean;
      skillFiles: string[];
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.wroteFile).toBe(true);
    expect(fs.existsSync(parsed.configPath)).toBe(true);
    expect(parsed.skillFiles).toHaveLength(7);
  });

  it(
    'Calibration Lab flawed-app triggers 100% of planted defects, 0px cursor displacement, and <= 45/100 score via full CLI E2E',
    async () => {
      const server = await startCalibrationLabServer();
      cleanups.push(server.close);

      const sessionDir = path.join(
        os.tmpdir(),
        'henke-blindfold-test',
        `flawed-cli-${crypto.randomBytes(4).toString('hex')}`,
      );
      cleanups.push(async () => {
        fs.rmSync(sessionDir, { recursive: true, force: true });
      });

      const reportBaseDir =
        process.env.BLINDFOLD_REPORT_DIR && process.env.BLINDFOLD_REPORT_DIR.trim().length > 0
          ? path.resolve(process.env.BLINDFOLD_REPORT_DIR)
          : makeTempDir('cal-reports-flawed');
      const flawedReportDir = path.join(reportBaseDir, 'flawed-app');
      fs.mkdirSync(flawedReportDir, { recursive: true });

      const cursorBefore: CursorPoint | null =
        process.platform === 'win32'
          ? await Win32BridgeClient.singleShot<CursorPoint>('get_cursor_pos', {})
          : null;

      // 1. Start clean-room daemon via CLI
      const startRes = await runCliCapture([
        'session',
        'start',
        '--driver',
        'web',
        '--target',
        server.flawedUrl,
        '--viewport',
        '1920x1080',
        '--session-dir',
        sessionDir,
        '--forbidden-root',
        REPO_ROOT,
        '--strict-squint',
        '--json',
      ]);
      expect(startRes.exitCode, startRes.stderr).toBe(0);
      const startJson = JSON.parse(startRes.stdout) as { ok: boolean; sessionDir: string };
      expect(startJson.ok).toBe(true);

      // Verify SquintGate enforcement: look before squint fails with ERR_SQUINT_REQUIRED_FIRST
      const prematureLook = await runCliCapture([
        'session',
        'look',
        '--session-dir',
        sessionDir,
        '--json',
      ]);
      expect(prematureLook.exitCode).toBe(1);
      expect(prematureLook.stderr).toContain('ERR_SQUINT_REQUIRED_FIRST');

      // 2. Squint -> Look -> Click camouflaged Publish CTA (btn #6: x=16 + 5*(72+8) + 36 = 452, y=52)
      const sq1 = await runCliCapture(['session', 'squint', '--session-dir', sessionDir, '--json']);
      expect(sq1.exitCode, sq1.stderr).toBe(0);

      const lk1 = await runCliCapture(['session', 'look', '--session-dir', sessionDir, '--json']);
      expect(lk1.exitCode, lk1.stderr).toBe(0);
      const lk1Json = JSON.parse(lk1.stdout) as { frameToken: string };

      const actCamo = await runCliCapture([
        'session',
        'act',
        '--session-dir',
        sessionDir,
        '--token',
        lk1Json.frameToken,
        '--action',
        'click',
        '--x',
        '452',
        '--y',
        '52',
        '--label',
        'Publish',
        '--thought',
        'Scanning flat gray topbar row to locate the camouflaged Publish button.',
        '--target-desc',
        'Publish button in sibling herd',
        '--expectation',
        'Publish action responds or reveals camouflage score',
        '--find-difficulty',
        '5',
        '--json',
      ]);
      expect(actCamo.exitCode, actCamo.stderr).toBe(0);
      const actCamoJson = JSON.parse(actCamo.stdout) as {
        camouflage: { findabilityScore: number; verdict: string; flags: string[] };
      };
      expect(actCamoJson.camouflage.findabilityScore).toBeLessThanOrEqual(35);
      expect(actCamoJson.camouflage.verdict).toBe('CAMOUFLAGED');
      expect(actCamoJson.camouflage.flags).toContain('SIBLING_HERD_CAMOUFLAGE');

      // Verify single-use frameToken burn enforcement
      const replayRes = await runCliCapture([
        'session',
        'act',
        '--session-dir',
        sessionDir,
        '--token',
        lk1Json.frameToken,
        '--action',
        'click',
        '--x',
        '540',
        '--y',
        '58',
        '--thought',
        'Attempting illegal token replay.',
        '--target-desc',
        'Replay target',
        '--expectation',
        'Must be blocked',
        '--find-difficulty',
        '3',
        '--json',
      ]);
      expect(replayRes.exitCode).toBe(1);
      expect(replayRes.stderr).toContain('ERR_FRAME_TOKEN_BURNED');

      // 3. Click DEAD_CLICK button ("Apply Filter" at x=16+56=72, y=102)
      const lk2 = await runCliCapture(['session', 'look', '--session-dir', sessionDir, '--json']);
      expect(lk2.exitCode, lk2.stderr).toBe(0);
      const lk2Json = JSON.parse(lk2.stdout) as { frameToken: string };

      const actDead = await runCliCapture([
        'session',
        'act',
        '--session-dir',
        sessionDir,
        '--token',
        lk2Json.frameToken,
        '--action',
        'click',
        '--x',
        '72',
        '--y',
        '102',
        '--label',
        'Apply Filter',
        '--thought',
        'Testing Apply Filter action button next to Delete button.',
        '--target-desc',
        'Apply Filter button',
        '--expectation',
        'Should update stage filters visibly',
        '--find-difficulty',
        '3',
        '--json',
      ]);
      expect(actDead.exitCode, actDead.stderr).toBe(0);
      const actDeadJson = JSON.parse(actDead.stdout) as {
        pixelDiff: { deadClickDetected: boolean; flags: string[] };
      };
      expect(actDeadJson.pixelDiff.deadClickDetected).toBe(true);
      expect(actDeadJson.pixelDiff.flags).toContain('DEAD_CLICK_DETECTED');

      // 4. Trigger circular trap loop A <-> B on "Switch Page" button (x=24+70=94, y=257)
      let loopDetected = false;
      for (let i = 0; i < 4; i++) {
        const sqLoop = await runCliCapture(['session', 'squint', '--session-dir', sessionDir, '--json']);
        expect(sqLoop.exitCode, sqLoop.stderr).toBe(0);
        const lkLoop = await runCliCapture(['session', 'look', '--session-dir', sessionDir, '--json']);
        expect(lkLoop.exitCode, lkLoop.stderr).toBe(0);
        const lkLoopJson = JSON.parse(lkLoop.stdout) as { frameToken: string };

        const actLoop = await runCliCapture([
          'session',
          'act',
          '--session-dir',
          sessionDir,
          '--token',
          lkLoopJson.frameToken,
          '--action',
          'click',
          '--x',
          '94',
          '--y',
          '257',
          '--label',
          'Switch Page',
          '--thought',
          `Clicking Switch Page step ${i + 1} to advance past routing setup.`,
          '--target-desc',
          'Switch Page button in left rail',
          '--expectation',
          'Advances forward to a new workflow page',
          '--find-difficulty',
          '3',
          '--json',
        ]);
        expect(actLoop.exitCode, actLoop.stderr).toBe(0);
        const actLoopJson = JSON.parse(actLoop.stdout) as {
          loopDetection: { uxTrapLoopDetected: boolean; flags: string[] };
        };
        if (actLoopJson.loopDetection.uxTrapLoopDetected) {
          loopDetected = true;
        }
      }
      expect(loopDetected).toBe(true);

      // 5. Finish session (runs post-session multi-DPI 6-law audit + Jakob comparison + ledger check)
      const finishRes = await runCliCapture([
        'session',
        'finish',
        '--session-dir',
        sessionDir,
        '--archetype',
        'video-nle-vfx',
        '--mode',
        'workbench',
        '--json',
      ]);
      expect(finishRes.exitCode, finishRes.stderr).toBe(0);
      const finishJson = JSON.parse(finishRes.stdout) as {
        ok: boolean;
        deadClickCount: number;
        uxTrapLoopCount: number;
        ledgerValid: boolean;
        cursorGuardProof: { verified: boolean; maxDeltaPx: number };
      };
      expect(finishJson.ok).toBe(true);
      expect(finishJson.deadClickCount).toBeGreaterThanOrEqual(1);
      expect(finishJson.uxTrapLoopCount).toBeGreaterThanOrEqual(1);
      expect(finishJson.ledgerValid).toBe(true);
      expect(finishJson.cursorGuardProof.verified).toBe(true);
      expect(finishJson.cursorGuardProof.maxDeltaPx).toBe(0);

      if (cursorBefore) {
        const cursorAfter = await Win32BridgeClient.singleShot<CursorPoint>('get_cursor_pos', {});
        expect(cursorAfter.x).toBe(cursorBefore.x);
        expect(cursorAfter.y).toBe(cursorBefore.y);
      }

      // Assert 100% of planted spacing defects detected in post-session audit
      const postAudit = JSON.parse(
        fs.readFileSync(path.join(sessionDir, 'post-session-audit.json'), 'utf8'),
      ) as PersistedPostSessionAudit;
      const allViolationCodes = new Set(
        (postAudit.multiDpiSummary?.violations ?? postAudit.singleSpacingReport.violations).map(
          (v) => v.code,
        ),
      );
      expect(allViolationCodes.has('LAW1_CHROME_OVER_BUDGET')).toBe(true);
      expect(allViolationCodes.has('LAW3_DANGER_AIRLOCK_VIOLATION')).toBe(true);
      expect(allViolationCodes.has('LAW4_CROWDING_OVERLAP')).toBe(true);
      expect(allViolationCodes.has('LAW4_ASYMMETRIC_DEAD_SPACE')).toBe(true);
      expect(allViolationCodes.has('LAW5_MUTILATED_TRUNCATION')).toBe(true);
      expect(allViolationCodes.has('LAW5_RAW_ENUM_EXPOSED')).toBe(true);
      expect(allViolationCodes.has('LAW6_FLOATING_EDGE_CLIPPED')).toBe(true);

      // 6. Generate offline HTML5 reports via CLI `blindfold report`
      const repRes = await runCliCapture([
        'report',
        '--session-dir',
        sessionDir,
        '--out',
        flawedReportDir,
        '--archetype',
        'video-nle-vfx',
        '--json',
      ]);
      expect(repRes.exitCode, repRes.stderr).toBe(0);
      const repJson = JSON.parse(repRes.stdout) as {
        ok: boolean;
        heatmapPath: string;
        cognitiveFilmPath: string;
        compositeScore0to100: number;
        ledgerValid: boolean;
      };
      expect(repJson.ok).toBe(true);
      expect(repJson.ledgerValid).toBe(true);
      expect(repJson.compositeScore0to100).toBeLessThanOrEqual(45);

      const heatmapHtml = fs.readFileSync(repJson.heatmapPath, 'utf8');
      const filmHtml = fs.readFileSync(repJson.cognitiveFilmPath, 'utf8');
      assertOfflineStandaloneHtml5(heatmapHtml);
      assertOfflineStandaloneHtml5(filmHtml);
      expect(heatmapHtml).toContain('<svg');
      expect(heatmapHtml).toContain('LAW1_CHROME_OVER_BUDGET');
      expect(filmHtml).toContain('DEAD_CLICK_DETECTED');
      expect(filmHtml).toContain('UX_TRAP_LOOP_DETECTED');
      expect(filmHtml).toContain('SHA-256 LEDGER VERIFIED');
    },
    60000,
  );

  it(
    'Calibration Lab golden-app passes 6 laws across 1080p, 125%, and 768p, CTA STANDOUT >= 88/100, and >= 85/100 composite score',
    async () => {
      const server = await startCalibrationLabServer();
      cleanups.push(server.close);

      const sessionDir = path.join(
        os.tmpdir(),
        'henke-blindfold-test',
        `golden-cli-${crypto.randomBytes(4).toString('hex')}`,
      );
      cleanups.push(async () => {
        fs.rmSync(sessionDir, { recursive: true, force: true });
      });

      const reportBaseDir =
        process.env.BLINDFOLD_REPORT_DIR && process.env.BLINDFOLD_REPORT_DIR.trim().length > 0
          ? path.resolve(process.env.BLINDFOLD_REPORT_DIR)
          : makeTempDir('cal-reports-golden');
      const goldenReportDir = path.join(reportBaseDir, 'golden-app');
      fs.mkdirSync(goldenReportDir, { recursive: true });

      const cursorBefore: CursorPoint | null =
        process.platform === 'win32'
          ? await Win32BridgeClient.singleShot<CursorPoint>('get_cursor_pos', {})
          : null;

      // 1. CLI audit-spacing across 1920x1080, 1536x864 @ 125%, 1366x768
      const spacingCli = await runCliCapture([
        'audit-spacing',
        '--url',
        server.goldenUrl,
        '--presets',
        'desktop1080p,win125,laptop768p',
        '--json',
      ]);
      expect(spacingCli.exitCode, spacingCli.stdout + spacingCli.stderr).toBe(0);
      const spacingJson = JSON.parse(spacingCli.stdout) as {
        overallScore0to100: number;
        passed: boolean;
        totalViolations: number;
      };
      expect(spacingJson.passed).toBe(true);
      expect(spacingJson.totalViolations).toBe(0);
      expect(spacingJson.overallScore0to100).toBeGreaterThanOrEqual(95);

      // 2. CLI audit-findability on golden Export CTA (top-right at 1920x1080: x=1834, y=16)
      const findCli = await runCliCapture([
        'audit-findability',
        '--url',
        server.goldenUrl,
        '--viewport',
        '1920x1080',
        '--x',
        '1834',
        '--y',
        '16',
        '--label',
        'Export',
        '--json',
      ]);
      expect(findCli.exitCode, findCli.stderr).toBe(0);
      const findJson = JSON.parse(findCli.stdout) as {
        camouflage: { findabilityScore: number; verdict: string };
      };
      expect(findJson.camouflage.verdict).toBe('STANDOUT');
      expect(findJson.camouflage.findabilityScore).toBeGreaterThanOrEqual(88);

      // 3. Full blindfolded CLI session on golden-app
      const startRes = await runCliCapture([
        'session',
        'start',
        '--driver',
        'web',
        '--target',
        server.goldenUrl,
        '--viewport',
        '1920x1080',
        '--session-dir',
        sessionDir,
        '--forbidden-root',
        REPO_ROOT,
        '--strict-squint',
        '--json',
      ]);
      expect(startRes.exitCode, startRes.stderr).toBe(0);

      // Step 1: Squint -> verify Export CTA is in Top-3 saliency peaks -> Look -> Click Export (1834, 16)
      const sq1 = await runCliCapture(['session', 'squint', '--session-dir', sessionDir, '--json']);
      expect(sq1.exitCode, sq1.stderr).toBe(0);
      const sq1Json = JSON.parse(sq1.stdout) as {
        rawFramePath: string;
        peaks: Array<{ rank: number; x: number; y: number }>;
      };
      const rawBuf = fs.readFileSync(sq1Json.rawFramePath);
      const squintAnalysis = await analyzeBiologicalSquint(rawBuf, { topK: 5 });
      const ctaSquintEval = evaluatePrimaryCtaInSquint(squintAnalysis, {
        x: 1764,
        y: 7,
        width: 140,
        height: 42,
      });
      expect(ctaSquintEval.matched).toBe(true);

      const lk1 = await runCliCapture(['session', 'look', '--session-dir', sessionDir, '--json']);
      expect(lk1.exitCode, lk1.stderr).toBe(0);
      const lk1Json = JSON.parse(lk1.stdout) as { frameToken: string };

      const actExport = await runCliCapture([
        'session',
        'act',
        '--session-dir',
        sessionDir,
        '--token',
        lk1Json.frameToken,
        '--action',
        'click',
        '--x',
        '1834',
        '--y',
        '16',
        '--label',
        'Export',
        '--thought',
        'Orange Export CTA stands out immediately in top-right header bar.',
        '--target-desc',
        'Export primary CTA',
        '--expectation',
        'Opens clamped Export Studio Master modal dialog',
        '--find-difficulty',
        '1',
        '--json',
      ]);
      expect(actExport.exitCode, actExport.stderr).toBe(0);
      const actExportJson = JSON.parse(actExport.stdout) as {
        pixelDiff: { deadClickDetected: boolean; changedPixelPercent: number };
        camouflage: { findabilityScore: number; verdict: string };
      };
      expect(actExportJson.pixelDiff.deadClickDetected).toBe(false);
      expect(actExportJson.pixelDiff.changedPixelPercent).toBeGreaterThan(5);
      expect(actExportJson.camouflage.verdict).toBe('STANDOUT');
      expect(actExportJson.camouflage.findabilityScore).toBeGreaterThanOrEqual(88);

      // Step 2: Squint modal -> Look -> Click Close button (center of modal closeBtn ~1166, 463)
      const sq2 = await runCliCapture(['session', 'squint', '--session-dir', sessionDir, '--json']);
      expect(sq2.exitCode, sq2.stderr).toBe(0);
      const lk2 = await runCliCapture(['session', 'look', '--session-dir', sessionDir, '--json']);
      expect(lk2.exitCode, lk2.stderr).toBe(0);
      const lk2Json = JSON.parse(lk2.stdout) as { frameToken: string };

      const actClose = await runCliCapture([
        'session',
        'act',
        '--session-dir',
        sessionDir,
        '--token',
        lk2Json.frameToken,
        '--action',
        'click',
        '--x',
        '1166',
        '--y',
        '463',
        '--label',
        'Close',
        '--thought',
        'Closing the Export Studio Master modal via top-right close button.',
        '--target-desc',
        'Modal close button',
        '--expectation',
        'Dismisses modal and returns to studio stage',
        '--find-difficulty',
        '1',
        '--json',
      ]);
      expect(actClose.exitCode, actClose.stderr).toBe(0);
      const actCloseJson = JSON.parse(actClose.stdout) as {
        pixelDiff: { deadClickDetected: boolean; changedPixelPercent: number };
      };
      expect(actCloseJson.pixelDiff.deadClickDetected).toBe(false);

      // Step 3: Toggle Studio Master mode in topbar ("Switch Render Mode" ~x=1650, y=28)
      const sq3 = await runCliCapture(['session', 'squint', '--session-dir', sessionDir, '--json']);
      expect(sq3.exitCode, sq3.stderr).toBe(0);
      const lk3 = await runCliCapture(['session', 'look', '--session-dir', sessionDir, '--json']);
      expect(lk3.exitCode, lk3.stderr).toBe(0);
      const lk3Json = JSON.parse(lk3.stdout) as { frameToken: string };

      const actMode = await runCliCapture([
        'session',
        'act',
        '--session-dir',
        sessionDir,
        '--token',
        lk3Json.frameToken,
        '--action',
        'click',
        '--x',
        '1650',
        '--y',
        '28',
        '--label',
        'Switch Render Mode',
        '--thought',
        'Switching render preset from Broadcast Draft to Studio Master 4K.',
        '--target-desc',
        'Switch Render Mode button',
        '--expectation',
        'Updates timeline stage status banner to Studio Master 4K',
        '--find-difficulty',
        '2',
        '--json',
      ]);
      expect(actMode.exitCode, actMode.stderr).toBe(0);
      const actModeJson = JSON.parse(actMode.stdout) as {
        pixelDiff: { deadClickDetected: boolean };
        loopDetection: { uxTrapLoopDetected: boolean };
      };
      expect(actModeJson.pixelDiff.deadClickDetected).toBe(false);
      expect(actModeJson.loopDetection.uxTrapLoopDetected).toBe(false);

      // 4. Finish session & verify multi-DPI spacing + Jakob + SHA-256 ledger
      const finishRes = await runCliCapture([
        'session',
        'finish',
        '--session-dir',
        sessionDir,
        '--archetype',
        'video-nle-vfx',
        '--mode',
        'workbench',
        '--json',
      ]);
      expect(finishRes.exitCode, finishRes.stderr).toBe(0);
      const finishJson = JSON.parse(finishRes.stdout) as {
        ok: boolean;
        deadClickCount: number;
        uxTrapLoopCount: number;
        ledgerValid: boolean;
        cursorGuardProof: { verified: boolean; maxDeltaPx: number };
      };
      expect(finishJson.ok).toBe(true);
      expect(finishJson.deadClickCount).toBe(0);
      expect(finishJson.uxTrapLoopCount).toBe(0);
      expect(finishJson.ledgerValid).toBe(true);
      expect(finishJson.cursorGuardProof.verified).toBe(true);
      expect(finishJson.cursorGuardProof.maxDeltaPx).toBe(0);

      if (cursorBefore) {
        const cursorAfter = await Win32BridgeClient.singleShot<CursorPoint>('get_cursor_pos', {});
        expect(cursorAfter.x).toBe(cursorBefore.x);
        expect(cursorAfter.y).toBe(cursorBefore.y);
      }

      const ledgerCheck = CommitmentLedger.verifyLedgerIntegrity(
        path.join(sessionDir, 'session-ledger.jsonl'),
      );
      expect(ledgerCheck.valid).toBe(true);
      expect(ledgerCheck.entryCount).toBe(6);

      // 5. Generate offline HTML5 reports via CLI `blindfold report`
      const repRes = await runCliCapture([
        'report',
        '--session-dir',
        sessionDir,
        '--out',
        goldenReportDir,
        '--archetype',
        'video-nle-vfx',
        '--json',
      ]);
      expect(repRes.exitCode, repRes.stderr).toBe(0);
      const repJson = JSON.parse(repRes.stdout) as {
        ok: boolean;
        heatmapPath: string;
        cognitiveFilmPath: string;
        compositeScore0to100: number;
        findabilityScore0to100: number;
        spacingScore0to100: number;
        muscleMemoryScore0to100: number;
        ledgerValid: boolean;
      };
      expect(repJson.ok).toBe(true);
      expect(repJson.ledgerValid).toBe(true);
      expect(repJson.compositeScore0to100).toBeGreaterThanOrEqual(85);
      expect(repJson.spacingScore0to100).toBeGreaterThanOrEqual(95);

      const heatmapHtml = fs.readFileSync(repJson.heatmapPath, 'utf8');
      const filmHtml = fs.readFileSync(repJson.cognitiveFilmPath, 'utf8');
      assertOfflineStandaloneHtml5(heatmapHtml);
      assertOfflineStandaloneHtml5(filmHtml);
      expect(heatmapHtml).toContain('<svg');
      expect(heatmapHtml).toContain('CALIBRATED PASS');
      expect(filmHtml).toContain('SHA-256 LEDGER VERIFIED');
    },
    60000,
  );

  it(
    'blindfold audit-workstation FAILS flawed-app and PASSES golden-app across all 4 Windows DPI presets with offline workstation-audit.html',
    async () => {
      const server = await startCalibrationLabServer();
      cleanups.push(server.close);

      const flawedOutDir = makeTempDir('ws-audit-flawed');
      const goldenOutDir = makeTempDir('ws-audit-golden');

      const flawedRes = await runCliCapture([
        'audit-workstation',
        server.flawedUrl,
        '--profile',
        'capcut-apple-daw-hybrid',
        '--out',
        flawedOutDir,
        '--json',
      ]);
      expect(flawedRes.exitCode).toBe(1);
      expect(flawedRes.stdout.trim().length, flawedRes.stderr).toBeGreaterThan(0);
      const flawedJson = JSON.parse(flawedRes.stdout) as {
        passed: boolean;
        workstationScore0to100: number;
        bayDensity: { violations: Array<{ code: string }> };
        tactilePopups: { violations: Array<{ code: string }> };
      };
      expect(flawedJson.passed).toBe(false);
      expect(flawedJson.workstationScore0to100).toBeLessThanOrEqual(55);
      const flawedBayCodes = flawedJson.bayDensity.violations.map((v) => v.code);
      expect(flawedBayCodes).toContain('WEB_CENTERED_CONTAINER_WASTE');
      expect(flawedBayCodes).toContain('WEB_PADDING_INFLATION');
      const flawedTactileCodes = flawedJson.tactilePopups.violations.map((v) => v.code);
      expect(flawedTactileCodes).toContain('MISSING_CONTEXT_MENU');
      expect(flawedTactileCodes).toContain('AI_TEXT_WALL_DETECTED');
      expect(flawedTactileCodes).toContain('RAW_TECH_ERROR_EXPOSED');
      expect(flawedTactileCodes).toContain('PASSIVE_PUPPY_AI_DETECTED');

      const goldenRes = await runCliCapture([
        'audit-workstation',
        server.goldenUrl,
        '--profile',
        'capcut-apple-daw-hybrid',
        '--out',
        goldenOutDir,
        '--json',
      ]);
      expect(goldenRes.exitCode, goldenRes.stdout + goldenRes.stderr).toBe(0);
      const goldenJson = JSON.parse(goldenRes.stdout) as {
        passed: boolean;
        workstationScore0to100: number;
        cursorGuardProof: { verified: boolean; maxDeltaPx: number };
        spacing: { passed: boolean; totalViolations: number };
        bayDensity: { passed: boolean; totalViolations: number };
        analogCraft: { passed: boolean; violations: unknown[] };
        tactilePopups: { passed: boolean; violations: unknown[] };
        jakob: { passed: boolean; brokenExpectations: unknown[] };
      };
      expect(goldenJson.passed).toBe(true);
      expect(goldenJson.workstationScore0to100).toBeGreaterThanOrEqual(85);
      expect(goldenJson.cursorGuardProof.verified).toBe(true);
      expect(goldenJson.cursorGuardProof.maxDeltaPx).toBe(0);
      expect(goldenJson.spacing.passed).toBe(true);
      expect(goldenJson.bayDensity.passed).toBe(true);
      expect(goldenJson.analogCraft.passed).toBe(true);
      expect(goldenJson.tactilePopups.passed).toBe(true);
      expect(goldenJson.jakob.passed).toBe(true);

      const wsJsonPath = path.join(goldenOutDir, 'workstation-audit.json');
      const wsHtmlPath = path.join(goldenOutDir, 'workstation-audit.html');
      expect(fs.existsSync(wsJsonPath)).toBe(true);
      expect(fs.existsSync(wsHtmlPath)).toBe(true);

      const wsHtml = fs.readFileSync(wsHtmlPath, 'utf8');
      assertOfflineStandaloneHtml5(wsHtml);
      expect(wsHtml).toContain('Workstation Bay Density');
      expect(wsHtml).toContain('40%-Analog Instrument Craft');
      expect(wsHtml).toContain('Tactile Context, Apple Cherry-Pick');
    },
    90000,
  );
});

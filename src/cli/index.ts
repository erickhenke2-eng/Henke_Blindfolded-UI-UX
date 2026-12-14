import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import {
  collectReferences,
  compareAgainstArchetype,
  getAllArchetypeIds,
  getArchetypeConsensus,
  listBlueprints,
  type AppMode,
  type ArchetypeId,
  type InspectorSide,
  type JakobAuditProfile,
  type JakobCompareReport,
} from '../bench/index.js';
import {
  WebPlaywrightDriver,
  Win32BridgeClient,
  WindowsCursorGuard,
  detectWindowsChromiumBrowser,
  findChromeExecutable,
  findEdgeExecutable,
  resolvePythonExecutable,
  type CursorPoint,
  type FlickDirection,
  type KeyModifier,
  type ViewportSpec,
} from '../drivers/index.js';
import { CommitmentLedger } from '../jail/index.js';
import {
  generateCognitiveFilmHtml,
  generateFindabilityHeatmapHtml,
  type CognitiveFilmStep,
} from '../reports/index.js';
import {
  callSessionDaemon,
  parseViewportOption,
  startSessionDaemon,
  type PersistedPostSessionAudit,
  type PersistedSessionSummary,
  type PersistedSessionTimeline,
  type SessionActionKind,
  type SessionDriverChoice,
} from '../session/index.js';
import { BlindfoldError } from '../types.js';
import {
  CANONICAL_QUADRANTS,
  DEFAULT_WINDOWS_SPACING_PRESETS,
  analyzeBiologicalSquint,
  auditAnalogDigitalCraft,
  auditLiveTactilePopupsWithDriver,
  auditSpacingAcrossWindowsPresets,
  auditSpacingFrame,
  auditTactileContextAndPopups,
  auditWorkstationBayDensity,
  auditWorkstationBayDensityAcrossPresets,
  renderHeatmapOverlayPng,
  scoreButtonCamouflage,
  type AnalogDigitalCraftReport,
  type BoundingBox,
  type ButtonCamouflageReport,
  type DensityMode,
  type MultiDpiSpacingReport,
  type MultiDpiWorkstationDensityReport,
  type ScreenQuadrant,
  type SpacingAuditReport,
  type SquintAnalysisResult,
  type TactileContextPopupAuditReport,
  type WorkstationBayDensityReport,
} from '../vision/index.js';

interface PackageMeta {
  readonly name?: string;
  readonly version?: string;
}

interface DoctorCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

function resolvePackageRoot(): string {
  const pkgUrl = new URL('../../package.json', import.meta.url);
  return path.dirname(fileURLToPath(pkgUrl));
}

function readPackageMeta(): PackageMeta {
  const pkgUrl = new URL('../../package.json', import.meta.url);
  const pkgPath = fileURLToPath(pkgUrl);
  const raw = fs.readFileSync(pkgPath, 'utf8');
  return JSON.parse(raw) as PackageMeta;
}

function printHelp(version: string): void {
  const lines = [
    `henke-blindfolded-ui-ux v${version}`,
    '',
    'Usage:',
    '  blindfold <command> [options]',
    '',
    'Commands:',
    '  init              Write .blindfold.json template and print ready-to-use skill paths',
    '  session start     Start clean-room blindfolded daemon (--driver web|cdp|qt|win32, --target, --viewport, --session-dir)',
    '  session squint    Run 0.5s biological squint + saliency, unlock look(), issue single-use frameToken',
    '  session look      Capture coordinate-ruled viewport frame & issue single-use frameToken',
    '  session focus     Crop HD quadrant & charge ocular scan tax (--quadrant)',
    '  session act       Burn frameToken, seal SHA-256 commitment, dispatch zero-hijack input, detect dead click/loop',
    '  session finish    Close session, run post-session multi-DPI audit, verify SHA-256 ledger',
    '  audit-spacing     Audit 6-Law Spacing Physics across Windows DPI presets (--url or --image)',
    '  audit-findability Run 0.5s squint + button camouflage scoring (--image or --url, --x, --y, --label)',
    '  audit-workstation Run unified Spacing + Bay Density + 40%-Analog Craft + Tactile/Co-Director + Jakob audit (<url|png>)',
    '  report            Generate offline HTML5 findability-heatmap.html & cognitive-film.html (--session-dir)',
    '  bench list        List atlas blueprints (--summary, --mode workbench|showcase|daw-and-analog-hardware|apple-tactile-popups-and-context, --archetype)',
    '  bench compare     Compare a PNG screenshot against Jakob\'s Law archetype consensus (--profile default|workstation-daw|capcut-apple-daw-hybrid)',
    '  bench collect     Capture live Playwright reference shots into .blindfold-cache/references',
    '  doctor            Verify Node.js runtime, platform, writable temp dir, Python, browsers, Win32 bridge',
    '  --help            Show this help message',
    '  --version         Show CLI version',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

function checkNodeVersion(): DoctorCheck {
  const raw = process.versions.node;
  const major = Number.parseInt(raw.split('.')[0] ?? '0', 10);
  const ok = Number.isFinite(major) && major >= 20;
  return {
    name: 'node_version',
    ok,
    detail: ok
      ? `Node.js v${raw} (>= 20 required)`
      : `Node.js v${raw} is below minimum >= 20`,
  };
}

function checkPlatform(): DoctorCheck {
  const plat = process.platform;
  const arch = process.arch;
  const isWinX64 = plat === 'win32' && arch === 'x64';
  return {
    name: 'platform',
    ok: true,
    detail: isWinX64
      ? 'win32 x64 (primary target)'
      : `${plat} ${arch} (non-win32-x64 host)`,
  };
}

function checkTempDirWritable(): DoctorCheck {
  const tmpBase = path.join(os.tmpdir(), 'henke-blindfold');
  try {
    fs.mkdirSync(tmpBase, { recursive: true });
    const probeFile = path.join(
      tmpBase,
      `.doctor-probe-${process.pid}-${crypto.randomUUID()}.tmp`,
    );
    fs.writeFileSync(probeFile, 'ok\n', 'utf8');
    const content = fs.readFileSync(probeFile, 'utf8');
    fs.unlinkSync(probeFile);
    if (content !== 'ok\n') {
      return {
        name: 'temp_dir_writable',
        ok: false,
        detail: `Temp dir probe read mismatch at ${tmpBase}`,
      };
    }
    return {
      name: 'temp_dir_writable',
      ok: true,
      detail: `Writable clean-room root: ${tmpBase}`,
    };
  } catch (err) {
    return {
      name: 'temp_dir_writable',
      ok: false,
      detail: `Temp dir not writable (${tmpBase}): ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function checkImageLibraries(): Promise<DoctorCheck> {
  try {
    const png = new PNG({ width: 2, height: 2 });
    png.data.fill(255);
    const buf = PNG.sync.write(png);
    const decoded = PNG.sync.read(buf);
    if (decoded.width !== 2 || decoded.height !== 2) {
      return {
        name: 'image_libs',
        ok: false,
        detail: 'pngjs round-trip returned unexpected dimensions',
      };
    }
    const sharpMod = await import('sharp');
    const sharpFn = sharpMod.default;
    const meta = await sharpFn(buf).metadata();
    if (meta.width !== 2 || meta.height !== 2) {
      return {
        name: 'image_libs',
        ok: false,
        detail: 'sharp metadata check returned unexpected dimensions',
      };
    }
    return {
      name: 'image_libs',
      ok: true,
      detail: 'pngjs and sharp native bindings operational',
    };
  } catch (err) {
    return {
      name: 'image_libs',
      ok: false,
      detail: `Image library check failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function checkPythonRuntime(): DoctorCheck {
  try {
    const py = resolvePythonExecutable();
    return {
      name: 'python_runtime',
      ok: true,
      detail: `${py.version} (${py.command})`,
    };
  } catch (err) {
    return {
      name: 'python_runtime',
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

function checkChromiumBrowsers(): DoctorCheck {
  const chromeExe = findChromeExecutable();
  const edgeExe = findEdgeExecutable();
  try {
    const selected = detectWindowsChromiumBrowser();
    const available: string[] = [];
    if (selected.kind === 'playwright-chromium') {
      available.push(`playwright-chromium=${selected.executablePath ?? 'installed'}`);
    }
    if (chromeExe) {
      available.push(`chrome=${chromeExe}`);
    }
    if (edgeExe) {
      available.push(`msedge=${edgeExe}`);
    }
    return {
      name: 'chromium_browsers',
      ok: true,
      detail: `Selected=${selected.kind}; available=[${available.join(', ')}]`,
    };
  } catch (err) {
    return {
      name: 'chromium_browsers',
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function checkWin32Bridge(): Promise<DoctorCheck> {
  if (process.platform !== 'win32') {
    return {
      name: 'win32_dpi_cursor_bridge',
      ok: true,
      detail: `Skipped on non-Windows host (${process.platform})`,
    };
  }
  try {
    const ping = await Win32BridgeClient.singleShot<{ pong: boolean; dpiMode: string }>(
      'ping',
      {},
    );
    const cursor = await Win32BridgeClient.singleShot<CursorPoint>(
      'get_cursor_pos',
      {},
    );
    return {
      name: 'win32_dpi_cursor_bridge',
      ok: ping.pong,
      detail: `Ready (dpiMode=${ping.dpiMode}, cursor=${cursor.x},${cursor.y})`,
    };
  } catch (err) {
    return {
      name: 'win32_dpi_cursor_bridge',
      ok: false,
      detail: `Win32 bridge failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function runDoctor(jsonMode: boolean): Promise<number> {
  const checks: DoctorCheck[] = [
    checkNodeVersion(),
    checkPlatform(),
    checkTempDirWritable(),
    await checkImageLibraries(),
    checkPythonRuntime(),
    checkChromiumBrowsers(),
    await checkWin32Bridge(),
  ];

  const allOk = checks.every((c) => c.ok);
  if (jsonMode) {
    process.stdout.write(`${JSON.stringify({ ok: allOk, checks }, null, 2)}\n`);
  } else {
    for (const c of checks) {
      const tag = c.ok ? '[PASS]' : '[FAIL]';
      process.stdout.write(`${tag} ${c.name}: ${c.detail}\n`);
    }
  }
  return allOk ? 0 : 1;
}

function readFlagValue(args: readonly string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === flag && i + 1 < args.length) {
      return args[i + 1];
    }
    if (token && token.startsWith(`${flag}=`)) {
      return token.slice(flag.length + 1);
    }
  }
  return undefined;
}

function readFlagValues(args: readonly string[], flag: string): string[] {
  const values: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === flag && i + 1 < args.length) {
      values.push(args[i + 1]!);
    } else if (token && token.startsWith(`${flag}=`)) {
      values.push(token.slice(flag.length + 1));
    }
  }
  return values;
}

function parseBoxFlag(raw: string | undefined): BoundingBox | undefined {
  if (!raw) return undefined;
  const parts = raw.split(',').map((n) => Number.parseFloat(n.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `Invalid --cta-box "${raw}". Expected x,y,width,height numbers.`,
    );
  }
  return {
    x: parts[0]!,
    y: parts[1]!,
    width: parts[2]!,
    height: parts[3]!,
  };
}

function runInit(args: readonly string[]): number {
  const jsonMode = args.includes('--json');
  const force = args.includes('--force');
  const targetDir = path.resolve(readFlagValue(args, '--dir') ?? process.cwd());
  const configPath = path.join(targetDir, '.blindfold.json');
  const pkgRoot = resolvePackageRoot();
  const skillsDir = path.join(pkgRoot, 'skills');

  const skillFiles = [
    'blindfold-walk',
    'human-eye-findability',
    'spacing-physics',
    'atlas-jakob-bench',
    'ui-blueprint-architect',
    'desktop-workstation-craft',
    'tactile-context-and-codirector',
  ].map((slug) => path.join(skillsDir, slug, 'SKILL.md'));

  const template = {
    version: 1,
    defaultDriver: 'web',
    defaultViewport: 'desktop1080p',
    windowsPresets: ['desktop1080p', 'win125', 'laptop768p', 'win150'],
    densityMode: 'standard',
    strictSquint: true,
    cleanRoomRoot: path.join(os.tmpdir(), 'henke-blindfold'),
  };

  let wroteFile = false;
  if (!fs.existsSync(configPath) || force) {
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(configPath, `${JSON.stringify(template, null, 2)}\n`, 'utf8');
    wroteFile = true;
  }

  if (jsonMode) {
    process.stdout.write(
      `${JSON.stringify({ ok: true, configPath, wroteFile, skillsDir, skillFiles }, null, 2)}\n`,
    );
  } else {
    process.stdout.write(
      wroteFile
        ? `Initialized .blindfold.json at ${configPath}\n`
        : `.blindfold.json already exists at ${configPath} (use --force to overwrite)\n`,
    );
    process.stdout.write(`Agent Skills (${skillsDir}):\n`);
    for (const sf of skillFiles) {
      process.stdout.write(`  - ${sf}\n`);
    }
  }
  return 0;
}

async function runSessionCmd(args: readonly string[]): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  const jsonMode = rest.includes('--json');

  if (sub === 'start') {
    const driverRaw = (readFlagValue(rest, '--driver') ?? 'web') as SessionDriverChoice;
    if (!['web', 'cdp', 'qt', 'win32'].includes(driverRaw)) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        `Unsupported --driver "${driverRaw}". Expected web|cdp|qt|win32.`,
      );
    }
    const target = readFlagValue(rest, '--target');
    if (!target) {
      throw new BlindfoldError('ERR_DRIVER_ERROR', 'Missing required --target <url|exe|script>.');
    }
    const viewport = parseViewportOption(readFlagValue(rest, '--viewport'));
    const sessionDir = readFlagValue(rest, '--session-dir');
    const forbiddenRoots = readFlagValues(rest, '--forbidden-root');
    const strictSquint = rest.includes('--no-strict-squint')
      ? false
      : rest.includes('--strict-squint') || true;
    const headless = !rest.includes('--headed');
    const titleContains = readFlagValue(rest, '--title-contains');
    const processName = readFlagValue(rest, '--process-name');
    const cdpPortRaw = readFlagValue(rest, '--cdp-port');
    const cdpPort = cdpPortRaw ? Number.parseInt(cdpPortRaw, 10) : undefined;
    const toolkitRaw = readFlagValue(rest, '--toolkit');
    const toolkit =
      toolkitRaw === 'pyside6' || toolkitRaw === 'pyqt6' || toolkitRaw === 'tkinter'
        ? toolkitRaw
        : undefined;

    const info = await startSessionDaemon({
      driver: driverRaw,
      target,
      viewport,
      ...(sessionDir ? { sessionDir } : {}),
      ...(forbiddenRoots.length > 0 ? { forbiddenRoots } : {}),
      strictSquint,
      headless,
      ...(titleContains ? { titleContains } : {}),
      ...(processName ? { processName } : {}),
      ...(cdpPort !== undefined && Number.isFinite(cdpPort) ? { cdpPort } : {}),
      ...(toolkit ? { toolkit } : {}),
    });

    const out = {
      ok: true,
      sessionId: info.sessionId,
      sessionDir: info.sessionDir,
      daemonPid: info.pid,
      daemonPort: info.port,
      driver: driverRaw,
      strictSquint,
    };

    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
    } else {
      process.stdout.write(
        `Started blindfolded session "${info.sessionId}" (driver=${driverRaw}, port=${info.port}) at ${info.sessionDir}\n`,
      );
    }
    return 0;
  }

  const sessionDir = readFlagValue(rest, '--session-dir');
  if (!sessionDir) {
    throw new BlindfoldError(
      'ERR_SESSION_INVALID',
      `Missing required --session-dir <dir> for \`blindfold session ${sub ?? ''}\`.`,
    );
  }

  if (sub === 'squint') {
    const res = await callSessionDaemon(sessionDir, '/squint');
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } else {
      process.stdout.write(
        `Squint ${String(res.frameId)} (${String(res.width)}x${String(res.height)}): token=${String(res.frameToken)} peaks=${Array.isArray(res.peaks) ? res.peaks.length : 0}\n`,
      );
    }
    return 0;
  }

  if (sub === 'look') {
    const res = await callSessionDaemon(sessionDir, '/look');
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } else {
      process.stdout.write(
        `Look ${String(res.frameId)}: token=${String(res.frameToken)} ruled=${String(res.ruledFramePath)}\n`,
      );
    }
    return 0;
  }

  if (sub === 'focus') {
    const qRaw = readFlagValue(rest, '--quadrant') as ScreenQuadrant | undefined;
    if (!qRaw || !CANONICAL_QUADRANTS.includes(qRaw)) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        `Invalid or missing --quadrant. Expected one of: ${CANONICAL_QUADRANTS.join(', ')}.`,
      );
    }
    const targetLabel = readFlagValue(rest, '--target-label');
    const res = await callSessionDaemon(sessionDir, '/focus', {
      quadrant: qRaw,
      ...(targetLabel ? { targetLabel } : {}),
    });
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } else {
      process.stdout.write(
        `Focus ${String(res.frameId)} [${qRaw}]: token=${String(res.frameToken)} scanTax=${String(res.scanTaxSeconds)}s (${String(res.scanClassification)})\n`,
      );
    }
    return 0;
  }

  if (sub === 'act') {
    const token = readFlagValue(rest, '--token');
    const action = readFlagValue(rest, '--action') as SessionActionKind | undefined;
    const thought = readFlagValue(rest, '--thought') ?? '';
    const targetDesc = readFlagValue(rest, '--target-desc') ?? '';
    const expectation = readFlagValue(rest, '--expectation') ?? '';
    const diffRaw = readFlagValue(rest, '--find-difficulty');
    const findDifficulty = diffRaw ? Number.parseInt(diffRaw, 10) : NaN;

    if (
      !action ||
      ![
        'click',
        'dblclick',
        'right-click',
        'flick-right',
        'hold-ab',
        'drag',
        'type',
        'key',
        'scroll',
      ].includes(action)
    ) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'Missing or invalid --action (click|dblclick|right-click|flick-right|hold-ab|drag|type|key|scroll).',
      );
    }

    const xRaw = readFlagValue(rest, '--x');
    const yRaw = readFlagValue(rest, '--y');
    const toXRaw = readFlagValue(rest, '--to-x');
    const toYRaw = readFlagValue(rest, '--to-y');
    const deltaXRaw = readFlagValue(rest, '--delta-x');
    const deltaYRaw = readFlagValue(rest, '--delta-y');
    const dirRaw = readFlagValue(rest, '--dir');
    const distanceRaw = readFlagValue(rest, '--distance');
    const durationMsRaw = readFlagValue(rest, '--duration-ms');
    const text = readFlagValue(rest, '--text');
    const key = readFlagValue(rest, '--key');
    const label = readFlagValue(rest, '--label');
    const modRaw = readFlagValue(rest, '--modifiers');
    const modifiers = modRaw
      ? (modRaw.split(',').map((m) => m.trim()).filter(Boolean) as KeyModifier[])
      : undefined;

    let dir: FlickDirection | undefined;
    if (dirRaw !== undefined) {
      const normDir = dirRaw.trim().toLowerCase();
      if (!['up', 'right', 'down', 'left'].includes(normDir)) {
        throw new BlindfoldError(
          'ERR_DRIVER_ERROR',
          `Invalid --dir "${dirRaw}". Expected up|right|down|left.`,
        );
      }
      dir = normDir as FlickDirection;
    }
    if (action === 'flick-right' && !dir) {
      throw new BlindfoldError(
        'ERR_DRIVER_ERROR',
        'Action "flick-right" requires --dir <up|right|down|left>.',
      );
    }

    const distancePx =
      distanceRaw !== undefined ? Number.parseFloat(distanceRaw) : undefined;
    const durationMs =
      durationMsRaw !== undefined ? Number.parseFloat(durationMsRaw) : undefined;

    const payload: Record<string, unknown> = {
      token: token ?? '',
      action,
      thought,
      targetDesc,
      expectation,
      findDifficulty,
      ...(xRaw !== undefined ? { x: Number.parseFloat(xRaw) } : {}),
      ...(yRaw !== undefined ? { y: Number.parseFloat(yRaw) } : {}),
      ...(toXRaw !== undefined ? { toX: Number.parseFloat(toXRaw) } : {}),
      ...(toYRaw !== undefined ? { toY: Number.parseFloat(toYRaw) } : {}),
      ...(deltaXRaw !== undefined ? { deltaX: Number.parseFloat(deltaXRaw) } : {}),
      ...(deltaYRaw !== undefined ? { deltaY: Number.parseFloat(deltaYRaw) } : {}),
      ...(dir !== undefined ? { dir } : {}),
      ...(distancePx !== undefined && Number.isFinite(distancePx)
        ? { distancePx }
        : {}),
      ...(durationMs !== undefined && Number.isFinite(durationMs)
        ? { durationMs }
        : {}),
      ...(text !== undefined ? { text } : {}),
      ...(key !== undefined ? { key } : {}),
      ...(label !== undefined ? { label } : {}),
      ...(modifiers && modifiers.length > 0 ? { modifiers } : {}),
    };

    const res = await callSessionDaemon(sessionDir, '/act', payload);
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } else {
      const pd = res.pixelDiff as { changedPixelPercent?: number; deadClickDetected?: boolean } | undefined;
      process.stdout.write(
        `Step #${String(res.stepIndex)} [${action}] commitment=${String(res.commitmentId)} changed=${pd?.changedPixelPercent?.toFixed(2) ?? '0'}% deadClick=${String(pd?.deadClickDetected ?? false)}\n`,
      );
    }
    return 0;
  }

  if (sub === 'finish') {
    const archetypeId = readFlagValue(rest, '--archetype') as ArchetypeId | undefined;
    const modeRaw = readFlagValue(rest, '--mode');
    const mode = modeRaw === 'workbench' || modeRaw === 'showcase' ? modeRaw : undefined;
    const densityRaw = readFlagValue(rest, '--density');
    const densityMode: DensityMode = densityRaw === 'dense' ? 'dense' : 'standard';
    const skipPostAudit = rest.includes('--skip-post-audit');

    const res = await callSessionDaemon(sessionDir, '/finish', {
      ...(archetypeId ? { archetypeId } : {}),
      ...(mode ? { mode } : {}),
      densityMode,
      skipPostAudit,
    });
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } else {
      process.stdout.write(
        `Session "${String(res.sessionId)}" finished cleanly: steps=${String(res.stepCount)}, deadClicks=${String(res.deadClickCount)}, loops=${String(res.uxTrapLoopCount)}, ledgerValid=${String(res.ledgerValid)}\n`,
      );
    }
    return 0;
  }

  throw new BlindfoldError(
    'ERR_DRIVER_ERROR',
    `Unknown session subcommand "${sub ?? '(none)'}". Use start | squint | look | focus | act | finish.`,
  );
}

async function runAuditSpacing(args: readonly string[]): Promise<number> {
  const jsonMode = args.includes('--json');
  const url = readFlagValue(args, '--url');
  const imagePath = readFlagValue(args, '--image');
  const outDir = readFlagValue(args, '--out');
  const densityRaw = readFlagValue(args, '--density');
  const densityMode: DensityMode = densityRaw === 'dense' ? 'dense' : 'standard';
  const presetsRaw = readFlagValue(args, '--presets');

  if (!url && !imagePath) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      'Missing --url <url> or --image <png> for `blindfold audit-spacing`.',
    );
  }

  if (imagePath) {
    const resolvedImg = path.resolve(imagePath);
    if (!fs.existsSync(resolvedImg)) {
      throw new BlindfoldError('ERR_INVALID_IMAGE', `Image file not found: ${resolvedImg}`);
    }
    const pngBuffer = fs.readFileSync(resolvedImg);
    const report = auditSpacingFrame({ pngBuffer, densityMode });
    if (outDir) {
      const resolvedOut = path.resolve(outDir);
      fs.mkdirSync(resolvedOut, { recursive: true });
      fs.writeFileSync(
        path.join(resolvedOut, 'spacing-audit.json'),
        `${JSON.stringify(report, null, 2)}\n`,
        'utf8',
      );
      const overlay = renderHeatmapOverlayPng(pngBuffer, { spacingReport: report });
      fs.writeFileSync(path.join(resolvedOut, 'spacing-heatmap.png'), overlay);
    }
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(`${report.summary}\n`);
    }
    return report.passed ? 0 : 1;
  }

  const presets: ViewportSpec[] = presetsRaw
    ? presetsRaw.split(',').map((p) => parseViewportOption(p)).filter(Boolean)
    : [...DEFAULT_WINDOWS_SPACING_PRESETS];

  const unlockToken = crypto.randomBytes(24).toString('hex');
  const driver = new WebPlaywrightDriver({ postSessionUnlockToken: unlockToken });
  try {
    await driver.launch({ url: url!, viewport: presets[0] ?? 'desktop1080p', headless: true });
    driver.unlockPostSession(unlockToken);
    const multiReport: MultiDpiSpacingReport = await auditSpacingAcrossWindowsPresets(
      driver,
      unlockToken,
      presets,
      densityMode,
    );

    if (outDir) {
      const resolvedOut = path.resolve(outDir);
      fs.mkdirSync(resolvedOut, { recursive: true });
      const cleanJson = {
        overallScore0to100: multiReport.overallScore0to100,
        passed: multiReport.passed,
        worstPreset: multiReport.worstPreset,
        totalViolations: multiReport.totalViolations,
        violations: multiReport.violations,
        summary: multiReport.summary,
        presets: multiReport.presets.map((p) => ({
          presetName: p.presetName,
          viewport: p.viewport,
          report: p.report,
        })),
      };
      fs.writeFileSync(
        path.join(resolvedOut, 'spacing-audit.json'),
        `${JSON.stringify(cleanJson, null, 2)}\n`,
        'utf8',
      );
      for (const p of multiReport.presets) {
        const safe = p.presetName.replace(/[^a-zA-Z0-9_-]/g, '_');
        const overlay = renderHeatmapOverlayPng(p.pngBuffer, { spacingReport: p.report });
        fs.writeFileSync(path.join(resolvedOut, `spacing-${safe}.png`), overlay);
      }
    }

    if (jsonMode) {
      process.stdout.write(
        `${JSON.stringify(
          {
            overallScore0to100: multiReport.overallScore0to100,
            passed: multiReport.passed,
            worstPreset: multiReport.worstPreset,
            totalViolations: multiReport.totalViolations,
            violations: multiReport.violations,
            summary: multiReport.summary,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      process.stdout.write(`${multiReport.summary}\n`);
      for (const p of multiReport.presets) {
        process.stdout.write(
          `  - ${p.presetName} (${p.viewport.label}): ${p.report.score0to100}/100 [${p.report.violations.length} violation(s)]\n`,
        );
      }
    }
    return multiReport.passed ? 0 : 1;
  } finally {
    await driver.close().catch(() => {});
  }
}

async function runAuditFindability(args: readonly string[]): Promise<number> {
  const jsonMode = args.includes('--json');
  const url = readFlagValue(args, '--url');
  const imagePath = readFlagValue(args, '--image');
  const outDir = readFlagValue(args, '--out');
  const label = readFlagValue(args, '--label');
  const iconOnly = args.includes('--icon-only');
  const xRaw = readFlagValue(args, '--x');
  const yRaw = readFlagValue(args, '--y');

  if (!url && !imagePath) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      'Missing --image <png> or --url <url> for `blindfold audit-findability`.',
    );
  }

  let pngBuffer: Buffer;
  if (imagePath) {
    const resolvedImg = path.resolve(imagePath);
    if (!fs.existsSync(resolvedImg)) {
      throw new BlindfoldError('ERR_INVALID_IMAGE', `Image file not found: ${resolvedImg}`);
    }
    pngBuffer = fs.readFileSync(resolvedImg);
  } else {
    const vp = parseViewportOption(readFlagValue(args, '--viewport'));
    const driver = new WebPlaywrightDriver();
    try {
      await driver.launch({ url: url!, viewport: vp, headless: true });
      const frame = await driver.captureRgbaFrame();
      pngBuffer = frame.pngBuffer;
    } finally {
      await driver.close().catch(() => {});
    }
  }

  const squint = await analyzeBiologicalSquint(pngBuffer, { topK: 5 });
  const targetX =
    xRaw !== undefined
      ? Number.parseFloat(xRaw)
      : (squint.peaks[0]?.x ?? Math.round(squint.width * 0.5));
  const targetY =
    yRaw !== undefined
      ? Number.parseFloat(yRaw)
      : (squint.peaks[0]?.y ?? Math.round(squint.height * 0.5));

  const camouflage = scoreButtonCamouflage(
    pngBuffer,
    { x: targetX, y: targetY },
    {
      ...(label ? { labelText: label } : {}),
      ...(iconOnly ? { iconOnly: true } : {}),
    },
  );

  if (outDir) {
    const resolvedOut = path.resolve(outDir);
    fs.mkdirSync(resolvedOut, { recursive: true });
    fs.writeFileSync(
      path.join(resolvedOut, 'findability-audit.json'),
      `${JSON.stringify({ squintPeaks: squint.peaks, camouflage }, null, 2)}\n`,
      'utf8',
    );
    const heatmap = renderHeatmapOverlayPng(pngBuffer, {
      squintResult: squint,
      camouflageReports: [camouflage],
    });
    fs.writeFileSync(path.join(resolvedOut, 'findability-heatmap.png'), heatmap);
    fs.writeFileSync(path.join(resolvedOut, 'squint-blur.png'), squint.squintPngBuffer);
  }

  if (jsonMode) {
    process.stdout.write(
      `${JSON.stringify(
        {
          target: { x: targetX, y: targetY, label: label ?? null },
          camouflage,
          squintPeaks: squint.peaks,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    process.stdout.write(`${camouflage.summary}\n`);
    process.stdout.write(
      `Top Squint Peaks: ${squint.peaks.map((p) => `#${p.rank}@${p.quadrant}(${p.x},${p.y})`).join(', ')}\n`,
    );
  }
  return camouflage.verdict === 'CAMOUFLAGED' ? 1 : 0;
}

function findPositionalTarget(
  args: readonly string[],
  valueFlags: ReadonlySet<string>,
): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (!token) continue;
    if (token.startsWith('--')) {
      if (!token.includes('=') && valueFlags.has(token)) {
        i++;
      }
      continue;
    }
    return token;
  }
  return undefined;
}

async function runAuditWorkstation(args: readonly string[]): Promise<number> {
  const jsonMode = args.includes('--json');
  const valueFlags = new Set([
    '--url',
    '--image',
    '--profile',
    '--presets',
    '--out',
    '--density',
    '--codirector-msg',
  ]);
  const positional = findPositionalTarget(args, valueFlags);
  let url = readFlagValue(args, '--url');
  let imagePath = readFlagValue(args, '--image');
  if (!url && !imagePath && positional) {
    if (/^https?:\/\//i.test(positional)) {
      url = positional;
    } else {
      imagePath = positional;
    }
  }

  if (!url && !imagePath) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      'Missing <target> URL/PNG or --url / --image for `blindfold audit-workstation`.',
    );
  }

  const profileRaw = readFlagValue(args, '--profile') ?? 'capcut-apple-daw-hybrid';
  if (!(VALID_JAKOB_PROFILES as readonly string[]).includes(profileRaw)) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `Invalid --profile "${profileRaw}". Expected one of: ${VALID_JAKOB_PROFILES.join(' | ')}.`,
    );
  }
  const profile = profileRaw as JakobAuditProfile;
  const outDir = readFlagValue(args, '--out');
  const densityRaw = readFlagValue(args, '--density');
  const densityMode: DensityMode = densityRaw === 'standard' ? 'standard' : 'dense';
  const presetsRaw = readFlagValue(args, '--presets');
  const coDirectorFlagMsg = readFlagValue(args, '--codirector-msg');

  let primaryPng: Buffer;
  let spacingSummary: SpacingAuditReport;
  let multiSpacing: MultiDpiSpacingReport | undefined;
  let bayDensitySummary: WorkstationBayDensityReport;
  let multiBayDensity: MultiDpiWorkstationDensityReport | undefined;
  let analogCraft: AnalogDigitalCraftReport;
  let tactilePopups: TactileContextPopupAuditReport;
  let squintResult: SquintAnalysisResult;
  let jakob: JakobCompareReport;
  let cursorGuardProof = {
    verified: true,
    maxDeltaPx: 0,
    checksCount: 0,
    detail: 'Static PNG workstation inspection (no live pointer dispatch)',
  };

  if (imagePath) {
    const resolvedImg = path.resolve(imagePath);
    if (!fs.existsSync(resolvedImg)) {
      throw new BlindfoldError('ERR_INVALID_IMAGE', `Image file not found: ${resolvedImg}`);
    }
    primaryPng = fs.readFileSync(resolvedImg);
    squintResult = await analyzeBiologicalSquint(primaryPng, { topK: 5 });
    spacingSummary = auditSpacingFrame({ pngBuffer: primaryPng, densityMode });
    bayDensitySummary = auditWorkstationBayDensity({ pngBuffer: primaryPng });
    analogCraft = auditAnalogDigitalCraft({ pngBuffer: primaryPng });
    tactilePopups = auditTactileContextAndPopups({
      pngBuffer: primaryPng,
      ...(coDirectorFlagMsg
        ? {
            coDirector: {
              message: coDirectorFlagMsg,
              scenarioHasRisks: true,
              riskDomainsPresent: ['copyright-legal', 'retention', 'clipping-lufs'],
            },
          }
        : {}),
    });
    jakob = compareAgainstArchetype({
      pngBuffer: primaryPng,
      spacingReport: spacingSummary,
      squintResult,
      profile,
    });
  } else {
    const presets: ViewportSpec[] = presetsRaw
      ? presetsRaw.split(',').map((p) => parseViewportOption(p)).filter(Boolean)
      : [...DEFAULT_WINDOWS_SPACING_PRESETS];

    const unlockToken = crypto.randomBytes(24).toString('hex');
    const driver = new WebPlaywrightDriver({ postSessionUnlockToken: unlockToken });
    const cursorGuard =
      process.platform === 'win32' ? new WindowsCursorGuard() : null;
    try {
      await driver.launch({
        url: url!,
        viewport: presets[0] ?? 'desktop1080p',
        headless: true,
      });
      driver.unlockPostSession(unlockToken);

      multiSpacing = await auditSpacingAcrossWindowsPresets(
        driver,
        unlockToken,
        presets,
        densityMode,
      );
      spacingSummary = multiSpacing.presets[0]!.report;

      multiBayDensity = await auditWorkstationBayDensityAcrossPresets(
        driver,
        unlockToken,
        presets,
      );
      bayDensitySummary = multiBayDensity.presets[0]!.report;

      await driver.resizeViewport(presets[0] ?? 'desktop1080p');
      const primaryFrame = await driver.captureRgbaFrame();
      const primaryGeom = await driver.collectPostSessionGeometry(unlockToken);
      primaryPng = primaryFrame.pngBuffer;

      squintResult = await analyzeBiologicalSquint(primaryPng, { topK: 5 });
      analogCraft = auditAnalogDigitalCraft({
        pngBuffer: primaryPng,
        viewport: primaryFrame,
        geometry: primaryGeom,
      });

      const holdAbBtn = primaryGeom.clickables.find((c) =>
        /antes\s*\/?\s*depois|before\s*\/?\s*after|hold\s*a\s*\/?\s*b|bypass\s*a\s*\/?\s*b/i.test(
          c.label,
        ),
      );
      const coDirectorNode = primaryGeom.textNodes.find((t) =>
        t.text.length >= 25 &&
        /claro!|sem questionar|without question|copyright|dmca|aten[çc][ãa]o:|cuidado:|recomendo|sugiro/i.test(
          t.text,
        ),
      );
      const effectiveCoDirMsg = coDirectorFlagMsg ?? coDirectorNode?.text;

      const rightClickTarget = {
        x: Math.round(primaryFrame.width * 0.32),
        y: Math.min(180, Math.round(primaryFrame.height * 0.25)),
      };
      const holdAbTarget = holdAbBtn
        ? {
            x: Math.round(holdAbBtn.box.x + holdAbBtn.box.width * 0.5),
            y: Math.round(holdAbBtn.box.y + holdAbBtn.box.height * 0.5),
            durationMs: 200,
          }
        : undefined;

      const runTactileLive = async (): Promise<TactileContextPopupAuditReport> =>
        auditLiveTactilePopupsWithDriver({
          driver,
          unlockToken,
          rightClickTarget,
          ...(holdAbTarget ? { holdAbTarget } : {}),
          ...(effectiveCoDirMsg
            ? {
                coDirector: {
                  message: effectiveCoDirMsg,
                  scenarioHasRisks: true,
                  riskDomainsPresent: ['copyright-legal', 'retention', 'clipping-lufs'],
                },
              }
            : {}),
        });

      if (cursorGuard) {
        const guarded = await cursorGuard.assertCursorStatic(
          'audit-workstation-live-tactile',
          runTactileLive,
        );
        tactilePopups = guarded.result;
        const delta = Math.hypot(
          guarded.after.x - guarded.before.x,
          guarded.after.y - guarded.before.y,
        );
        cursorGuardProof = {
          verified: delta === 0,
          maxDeltaPx: delta,
          checksCount: 1,
          detail: 'Win32 GetCursorPos() verified during live right-click & hold-ab probe',
        };
      } else {
        tactilePopups = await runTactileLive();
      }

      jakob = compareAgainstArchetype({
        pngBuffer: primaryPng,
        spacingReport: spacingSummary,
        squintResult,
        profile,
      });
    } finally {
      if (cursorGuard) {
        await cursorGuard.close().catch(() => {});
      }
      await driver.close().catch(() => {});
    }
  }

  const spacingScore = multiSpacing?.overallScore0to100 ?? spacingSummary.score0to100;
  const bayDensityScore = multiBayDensity?.overallScore0to100 ?? bayDensitySummary.score0to100;
  const spacingPassed = multiSpacing?.passed ?? spacingSummary.passed;
  const bayDensityPassed = multiBayDensity?.passed ?? bayDensitySummary.passed;

  const workstationScore0to100 = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        0.2 * spacingScore +
          0.2 * bayDensityScore +
          0.2 * analogCraft.score0to100 +
          0.2 * tactilePopups.score0to100 +
          0.2 * jakob.muscleMemoryScore,
      ),
    ),
  );
  const passed =
    spacingPassed &&
    bayDensityPassed &&
    analogCraft.passed &&
    tactilePopups.passed &&
    jakob.passed;

  const summary = `${passed ? 'PASS' : 'FAIL'} (${workstationScore0to100}/100) [profile=${profile}] | spacing=${spacingScore} bayDensity=${bayDensityScore} analogCraft=${analogCraft.score0to100} tactile=${tactilePopups.score0to100} jakob=${jakob.muscleMemoryScore}`;

  const outputPayload = {
    workstationScore0to100,
    passed,
    profile,
    cursorGuardProof,
    spacing: multiSpacing
      ? {
          overallScore0to100: multiSpacing.overallScore0to100,
          passed: multiSpacing.passed,
          totalViolations: multiSpacing.totalViolations,
          violations: multiSpacing.violations,
          summary: multiSpacing.summary,
        }
      : spacingSummary,
    bayDensity: multiBayDensity
      ? {
          overallScore0to100: multiBayDensity.overallScore0to100,
          passed: multiBayDensity.passed,
          totalViolations: multiBayDensity.totalViolations,
          violations: multiBayDensity.violations,
          summary: multiBayDensity.summary,
        }
      : bayDensitySummary,
    analogCraft,
    tactilePopups,
    jakob,
    summary,
  };

  if (outDir) {
    const resolvedOut = path.resolve(outDir);
    fs.mkdirSync(resolvedOut, { recursive: true });
    fs.writeFileSync(
      path.join(resolvedOut, 'workstation-audit.json'),
      `${JSON.stringify(outputPayload, null, 2)}\n`,
      'utf8',
    );
    const htmlOut = generateFindabilityHeatmapHtml({
      title: `Blindfold UI/UX Workstation Audit (${profile})`,
      sessionId: `workstation-${profile}`,
      rawPngBuffer: primaryPng,
      squintResult,
      spacingReport: spacingSummary,
      ...(multiSpacing ? { multiDpiReport: multiSpacing } : {}),
      jakobReport: jakob,
      workstationDensityReport: bayDensitySummary,
      analogCraftReport: analogCraft,
      tactilePopupReport: tactilePopups,
      cursorGuardProof,
      compositeScore0to100: workstationScore0to100,
    });
    fs.writeFileSync(path.join(resolvedOut, 'workstation-audit.html'), htmlOut.html, 'utf8');
  }

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(outputPayload, null, 2)}\n`);
  } else {
    process.stdout.write(`${summary}\n`);
  }
  return passed ? 0 : 1;
}

async function runReport(args: readonly string[]): Promise<number> {
  const jsonMode = args.includes('--json');
  const sessionDirRaw = readFlagValue(args, '--session-dir');
  if (!sessionDirRaw) {
    throw new BlindfoldError(
      'ERR_SESSION_INVALID',
      'Missing required --session-dir <dir> for `blindfold report`.',
    );
  }
  const sessionDir = path.resolve(sessionDirRaw);
  const timelinePath = path.join(sessionDir, 'session-timeline.json');
  if (!fs.existsSync(timelinePath)) {
    throw new BlindfoldError(
      'ERR_SESSION_INVALID',
      `No session-timeline.json found in ${sessionDir}.`,
    );
  }

  const outDir = path.resolve(
    readFlagValue(args, '--out') ??
      process.env.BLINDFOLD_REPORT_DIR ??
      sessionDir,
  );
  fs.mkdirSync(outDir, { recursive: true });

  const timeline = JSON.parse(
    fs.readFileSync(timelinePath, 'utf8'),
  ) as PersistedSessionTimeline;
  const framesDir = path.join(sessionDir, 'frames');
  const summaryPath = path.join(sessionDir, 'session-summary.json');
  const summary = fs.existsSync(summaryPath)
    ? (JSON.parse(fs.readFileSync(summaryPath, 'utf8')) as PersistedSessionSummary)
    : null;

  const ledgerPath = path.join(sessionDir, 'session-ledger.jsonl');
  const ledgerVerification = CommitmentLedger.verifyLedgerIntegrity(ledgerPath);

  const postAuditPath = path.join(sessionDir, 'post-session-audit.json');
  const postAudit = fs.existsSync(postAuditPath)
    ? (JSON.parse(fs.readFileSync(postAuditPath, 'utf8')) as PersistedPostSessionAudit)
    : null;

  const primaryRawFile =
    postAudit?.primaryFrameFile ??
    timeline.initialRawFrameFile ??
    timeline.steps[0]?.beforeRawFrameFile;

  if (!primaryRawFile || !fs.existsSync(path.join(framesDir, primaryRawFile))) {
    throw new BlindfoldError(
      'ERR_INVALID_IMAGE',
      `Cannot generate report: no captured PNG frames found in ${framesDir}.`,
    );
  }
  const rawPngBuffer = fs.readFileSync(path.join(framesDir, primaryRawFile));

  let squintResult: SquintAnalysisResult;
  if (
    timeline.latestSquint &&
    fs.existsSync(path.join(framesDir, timeline.latestSquint.squintFrameFile)) &&
    fs.existsSync(path.join(framesDir, timeline.latestSquint.saliencyFrameFile))
  ) {
    squintResult = {
      width: timeline.latestSquint.width,
      height: timeline.latestSquint.height,
      dHash: timeline.latestSquint.dHash,
      blurSigma: timeline.latestSquint.blurSigma,
      squintPngBuffer: fs.readFileSync(
        path.join(framesDir, timeline.latestSquint.squintFrameFile),
      ),
      saliencyPngBuffer: fs.readFileSync(
        path.join(framesDir, timeline.latestSquint.saliencyFrameFile),
      ),
      downsampleWidth: timeline.latestSquint.downsampleWidth,
      downsampleHeight: timeline.latestSquint.downsampleHeight,
      peaks: timeline.latestSquint.peaks,
      maxRawSaliency: timeline.latestSquint.maxRawSaliency,
    };
  } else {
    squintResult = await analyzeBiologicalSquint(rawPngBuffer, { topK: 5 });
  }

  let multiDpiReport: MultiDpiSpacingReport | undefined;
  let spacingReport: SpacingAuditReport | undefined = postAudit?.singleSpacingReport;
  const auditPresetsDir = path.join(sessionDir, 'audit-presets');

  if (postAudit?.multiDpiSummary) {
    const presetEntries = postAudit.multiDpiSummary.presets
      .filter((p) => fs.existsSync(path.join(auditPresetsDir, p.pngFile)))
      .map((p) => ({
        presetName: p.presetName,
        viewport: p.viewport,
        pngBuffer: fs.readFileSync(path.join(auditPresetsDir, p.pngFile)),
        geometry: {
          viewport: p.viewport,
          elementCount: 0,
          elements: [],
          chromePanels: [],
          containers: [],
          clickables: [],
          textNodes: [],
          floatingLayers: [],
          collectedAtIso: postAudit.auditedAtIso,
        },
        report: p.report,
      }));
    if (presetEntries.length > 0) {
      multiDpiReport = {
        presets: presetEntries,
        overallScore0to100: postAudit.multiDpiSummary.overallScore0to100,
        passed: postAudit.multiDpiSummary.passed,
        worstPreset: postAudit.multiDpiSummary.worstPreset,
        totalViolations: postAudit.multiDpiSummary.totalViolations,
        violations: postAudit.multiDpiSummary.violations,
        summary: postAudit.multiDpiSummary.summary,
      };
    }
  }

  if (!spacingReport) {
    spacingReport = auditSpacingFrame({
      pngBuffer: rawPngBuffer,
      viewport: timeline.viewport,
    });
  }

  const hintArchetypeId = readFlagValue(args, '--archetype') as ArchetypeId | undefined;
  const modeRaw = readFlagValue(args, '--mode');
  const mode = modeRaw === 'workbench' || modeRaw === 'showcase' ? modeRaw : undefined;
  const camouflageReports: ButtonCamouflageReport[] = [];
  for (const s of timeline.steps) {
    if (s.camouflageReport) {
      camouflageReports.push(s.camouflageReport);
    }
  }

  let jakobReport: JakobCompareReport | undefined = postAudit?.jakobReport;
  if (!jakobReport || hintArchetypeId) {
    jakobReport = compareAgainstArchetype({
      pngBuffer: rawPngBuffer,
      spacingReport,
      squintResult,
      ...(camouflageReports[0] ? { buttonFindability: camouflageReports[0] } : {}),
      ...(hintArchetypeId ? { hintArchetypeId } : {}),
      ...(mode ? { mode } : {}),
    });
  }

  const deadClicks = timeline.steps
    .filter((s) => s.pixelDiff.deadClickDetected && s.coordinates)
    .map((s) => ({
      x: s.coordinates!.x,
      y: s.coordinates!.y,
      label: `DEAD_CLICK_DETECTED #${s.stepIndex}`,
    }));
  const uxTrapLoops = timeline.steps
    .filter((s) => s.loopDetection.uxTrapLoopDetected && s.coordinates)
    .map((s) => ({
      x: s.coordinates!.x,
      y: s.coordinates!.y,
      label: `UX_TRAP_LOOP_DETECTED #${s.stepIndex}`,
    }));

  const cursorGuardProof = summary?.cursorGuardProof ?? {
    verified: true,
    maxDeltaPx: 0,
    checksCount: timeline.cursorChecks.length,
    detail: 'Zero-cursor-hijack physical mouse guard',
  };

  const heatmapOut = generateFindabilityHeatmapHtml({
    sessionId: timeline.sessionId,
    rawPngBuffer,
    squintResult,
    spacingReport,
    ...(multiDpiReport ? { multiDpiReport } : {}),
    jakobReport,
    camouflageReports,
    deadClicks,
    uxTrapLoops,
    cursorGuardProof,
  });

  const filmSteps: CognitiveFilmStep[] = timeline.steps.map((s) => ({
    stepIndex: s.stepIndex,
    actionType: s.actionType,
    timestampIso: s.timestampIso,
    squintPngBuffer: fs.readFileSync(path.join(framesDir, s.squintFrameFile)),
    ...(s.saliencyFrameFile && fs.existsSync(path.join(framesDir, s.saliencyFrameFile))
      ? { saliencyPngBuffer: fs.readFileSync(path.join(framesDir, s.saliencyFrameFile)) }
      : {}),
    saliencyPeaks: s.saliencyPeaks,
    commitment: s.commitment,
    beforeRawPngBuffer: fs.readFileSync(path.join(framesDir, s.beforeRawFrameFile)),
    ...(fs.existsSync(path.join(framesDir, s.beforeMarkerFrameFile))
      ? {
          beforeMarkerPngBuffer: fs.readFileSync(
            path.join(framesDir, s.beforeMarkerFrameFile),
          ),
        }
      : {}),
    ...(s.holdAbFrameFile && fs.existsSync(path.join(framesDir, s.holdAbFrameFile))
      ? { holdAbPngBuffer: fs.readFileSync(path.join(framesDir, s.holdAbFrameFile)) }
      : {}),
    ...(s.flickDirection ? { flickDirection: s.flickDirection } : {}),
    afterPngBuffer: fs.readFileSync(path.join(framesDir, s.afterFrameFile)),
    ...(s.coordinates ? { coordinates: s.coordinates } : {}),
    pixelDiff: s.pixelDiff,
    loopDetection: s.loopDetection,
    ocularScanTax: s.ocularScanTax,
    ...(s.camouflageReport ? { camouflageReport: s.camouflageReport } : {}),
    ...(s.cursorBefore ? { cursorBefore: s.cursorBefore } : {}),
    ...(s.cursorAfter ? { cursorAfter: s.cursorAfter } : {}),
  }));

  const filmOut = generateCognitiveFilmHtml({
    sessionId: timeline.sessionId,
    ledgerVerification,
    cursorGuardProof,
    steps: filmSteps,
  });

  const heatmapPath = path.join(outDir, 'findability-heatmap.html');
  const filmPath = path.join(outDir, 'cognitive-film.html');
  fs.writeFileSync(heatmapPath, heatmapOut.html, 'utf8');
  fs.writeFileSync(filmPath, filmOut.html, 'utf8');

  const result = {
    ok: true,
    sessionId: timeline.sessionId,
    outDir,
    heatmapPath,
    cognitiveFilmPath: filmPath,
    compositeScore0to100: heatmapOut.compositeScore0to100,
    findabilityScore0to100: heatmapOut.findabilityScore0to100,
    spacingScore0to100: heatmapOut.spacingScore0to100,
    muscleMemoryScore0to100: heatmapOut.muscleMemoryScore0to100,
    stepCount: filmOut.stepCount,
    ledgerValid: ledgerVerification.valid,
  };

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(`Generated Findability Heatmap: ${heatmapPath}\n`);
    process.stdout.write(`Generated Cognitive Film:    ${filmPath}\n`);
    process.stdout.write(
      `Composite Score: ${heatmapOut.compositeScore0to100}/100 (Findability=${heatmapOut.findabilityScore0to100}, Spacing=${heatmapOut.spacingScore0to100}, Jakob=${heatmapOut.muscleMemoryScore0to100})\n`,
    );
  }
  return 0;
}

const VALID_APP_MODES: readonly AppMode[] = [
  'workbench',
  'showcase',
  'daw-and-analog-hardware',
  'apple-tactile-popups-and-context',
];

const VALID_JAKOB_PROFILES: readonly JakobAuditProfile[] = [
  'default',
  'workstation-daw',
  'capcut-apple-daw-hybrid',
];

function parseAppModeFlag(raw: string | undefined): AppMode | undefined {
  if (!raw) return undefined;
  return (VALID_APP_MODES as readonly string[]).includes(raw)
    ? (raw as AppMode)
    : undefined;
}

function runBenchList(args: readonly string[]): number {
  const jsonMode = args.includes('--json');
  const summaryMode = args.includes('--summary');
  const modeRaw = readFlagValue(args, '--mode');
  const mode = parseAppModeFlag(modeRaw);
  const archRaw = readFlagValue(args, '--archetype') as ArchetypeId | undefined;
  const query = readFlagValue(args, '--query');

  const items = listBlueprints({
    ...(mode ? { mode } : {}),
    ...(archRaw ? { archetypeId: archRaw } : {}),
    ...(query ? { query } : {}),
  });

  if (summaryMode) {
    const archetypeIds = getAllArchetypeIds(mode);
    const byArchetype = archetypeIds.map((id) => {
      const consensus = getArchetypeConsensus(id);
      return {
        archetypeId: id,
        archetypeName: consensus.archetypeName,
        mode: consensus.mode,
        count: consensus.appCount,
        dominantCtaQuadrant: `${consensus.dominantCtaQuadrant} (${consensus.dominantCtaQuadrantPct}%)`,
        dominantInspectorSide: `${consensus.dominantInspectorSide} (${consensus.dominantInspectorSidePct}%)`,
        medianChromePct: Math.round(consensus.medianChromeBudgetRatio * 100),
      };
    });
    const workbenchTotal = items.filter((b) => b.mode === 'workbench').length;
    const showcaseTotal = items.filter((b) => b.mode === 'showcase').length;
    const dawAnalogTotal = items.filter((b) => b.mode === 'daw-and-analog-hardware').length;
    const appleTactileTotal = items.filter((b) => b.mode === 'apple-tactile-popups-and-context').length;
    if (jsonMode) {
      process.stdout.write(
        `${JSON.stringify({ total: items.length, workbenchTotal, showcaseTotal, dawAnalogTotal, appleTactileTotal, archetypes: byArchetype }, null, 2)}\n`,
      );
    } else {
      process.stdout.write(
        `Atlas Bench Catalog: total=${items.length} (workbench=${workbenchTotal}, showcase=${showcaseTotal}, daw-and-analog-hardware=${dawAnalogTotal}, apple-tactile-popups-and-context=${appleTactileTotal})\n`,
      );
      for (const a of byArchetype) {
        process.stdout.write(
          `  - ${a.archetypeId} [${a.mode}]: ${a.count} apps | CTA=${a.dominantCtaQuadrant} | Insp=${a.dominantInspectorSide} | Chrome=${a.medianChromePct}%\n`,
        );
      }
    }
    return 0;
  }

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify({ count: items.length, blueprints: items }, null, 2)}\n`);
  } else {
    process.stdout.write(`Found ${items.length} blueprint(s):\n`);
    for (const bp of items) {
      process.stdout.write(
        `  - ${bp.id} | ${bp.name} (${bp.vendor}) | ${bp.mode}/${bp.archetypeId} | chrome=${Math.round(bp.chromeBudgetRatio * 100)}% | CTA=${bp.primaryCta.quadrant}\n`,
      );
    }
  }
  return 0;
}

function runBenchCompare(args: readonly string[]): number {
  const jsonMode = args.includes('--json');
  const imagePath = readFlagValue(args, '--image');
  if (!imagePath) {
    process.stderr.write('Missing required --image <png-path> for `blindfold bench compare`.\n');
    return 1;
  }
  const resolvedImage = path.resolve(imagePath);
  if (!fs.existsSync(resolvedImage)) {
    process.stderr.write(`Image file not found: ${resolvedImage}\n`);
    return 1;
  }

  const pngBuffer = fs.readFileSync(resolvedImage);
  const modeRaw = readFlagValue(args, '--mode');
  const mode = parseAppModeFlag(modeRaw);
  const profileRaw = readFlagValue(args, '--profile');
  if (profileRaw && !(VALID_JAKOB_PROFILES as readonly string[]).includes(profileRaw)) {
    throw new BlindfoldError(
      'ERR_DRIVER_ERROR',
      `Invalid --profile "${profileRaw}". Expected one of: ${VALID_JAKOB_PROFILES.join(' | ')}.`,
    );
  }
  const profile = profileRaw as JakobAuditProfile | undefined;
  const hintArchetypeId = readFlagValue(args, '--archetype') as ArchetypeId | undefined;
  const kwRaw = readFlagValue(args, '--keywords');
  const keywords = kwRaw
    ? kwRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;
  const declaredCtaBox = parseBoxFlag(readFlagValue(args, '--cta-box'));
  const inspRaw = readFlagValue(args, '--inspector');
  const declaredInspectorSide =
    inspRaw === 'left' || inspRaw === 'right' || inspRaw === 'bottom' || inspRaw === 'none'
      ? (inspRaw as InspectorSide)
      : undefined;
  const dpiRaw = readFlagValue(args, '--dpi');
  const windowsDpiScalePercent = dpiRaw ? Number.parseInt(dpiRaw, 10) : undefined;
  const hasQuickSearch = args.includes('--no-quick-search') ? false : undefined;

  const spacingReport = auditSpacingFrame({ pngBuffer });
  const report = compareAgainstArchetype({
    pngBuffer,
    spacingReport,
    ...(mode ? { mode } : {}),
    ...(profile ? { profile } : {}),
    ...(hintArchetypeId ? { hintArchetypeId } : {}),
    ...(keywords ? { keywords } : {}),
    ...(declaredCtaBox ? { declaredCtaBox } : {}),
    ...(declaredInspectorSide ? { declaredInspectorSide } : {}),
    ...(windowsDpiScalePercent && Number.isFinite(windowsDpiScalePercent)
      ? { windowsDpiScalePercent }
      : {}),
    ...(hasQuickSearch !== undefined ? { hasQuickSearch } : {}),
  });

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${report.summary}\n`);
    process.stdout.write(
      `Profile: ${report.appliedProfile} | Matched Archetype: ${report.consensus.archetypeName} (score=${report.matchedArchetype.similarityScore}/100)\n`,
    );
    process.stdout.write(
      `Champions: ${report.topChampions.map((c) => c.name).join(', ')}\n`,
    );
    process.stdout.write(`Champion SVG: ${report.championWireframeSvgPath}\n`);
    for (const finding of report.brokenExpectations) {
      process.stdout.write(`  [${finding.severity.toUpperCase()}] ${finding.code}: ${finding.message}\n`);
    }
    for (const rec of report.recommendations) {
      process.stdout.write(`  -> ${rec}\n`);
    }
  }
  return report.passed ? 0 : 1;
}

async function runBenchCollect(args: readonly string[]): Promise<number> {
  const jsonMode = args.includes('--json');
  const sampleRaw = readFlagValue(args, '--sample');
  const limitRaw = readFlagValue(args, '--limit');
  const shotsRaw = readFlagValue(args, '--shots');
  const outDir = readFlagValue(args, '--out');
  const modeRaw = readFlagValue(args, '--mode');
  const archRaw = readFlagValue(args, '--archetype') as ArchetypeId | undefined;

  const sample = sampleRaw ? Number.parseInt(sampleRaw, 10) : undefined;
  const limit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined;
  const shotsPerSite = shotsRaw ? Number.parseInt(shotsRaw, 10) : undefined;
  const mode = parseAppModeFlag(modeRaw);

  const manifest = await collectReferences({
    ...(sample && Number.isFinite(sample) ? { sample } : {}),
    ...(limit && Number.isFinite(limit) ? { limit } : {}),
    ...(shotsPerSite && Number.isFinite(shotsPerSite) ? { shotsPerSite } : {}),
    ...(outDir ? { outputDir: outDir } : {}),
    ...(mode ? { mode } : {}),
    ...(archRaw ? { archetypeId: archRaw } : {}),
  });

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
  } else {
    process.stdout.write(
      `Collected ${manifest.targetsSucceeded}/${manifest.targetsAttempted} targets (${manifest.totalShots} PNG shots) via ${manifest.browserKind} into ${manifest.outputDir}\n`,
    );
    for (const t of manifest.targets) {
      process.stdout.write(
        `  - ${t.id} [${t.status}${t.usedFallbackUrl ? ':fallback' : ''}]: ${t.shots.length} shot(s) -> ${t.finalUrl}\n`,
      );
    }
  }
  return manifest.targetsSucceeded > 0 ? 0 : 1;
}

export async function runCli(argv: string[]): Promise<number> {
  try {
    const meta = readPackageMeta();
    const version = meta.version ?? '0.0.0';
    const cmd = argv[0];

    if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
      printHelp(version);
      return 0;
    }

    if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
      process.stdout.write(`${version}\n`);
      return 0;
    }

    if (cmd === 'init') {
      return runInit(argv.slice(1));
    }

    if (cmd === 'doctor') {
      const jsonMode = argv.includes('--json');
      return await runDoctor(jsonMode);
    }

    if (cmd === 'session') {
      return await runSessionCmd(argv.slice(1));
    }

    if (cmd === 'audit-spacing') {
      return await runAuditSpacing(argv.slice(1));
    }

  if (cmd === 'audit-findability') {
      return await runAuditFindability(argv.slice(1));
    }

    if (cmd === 'audit-workstation') {
      return await runAuditWorkstation(argv.slice(1));
    }

    if (cmd === 'report') {
      return await runReport(argv.slice(1));
    }

    if (cmd === 'bench') {
      const sub = argv[1];
      const rest = argv.slice(2);
      if (sub === 'list') {
        return runBenchList(rest);
      }
      if (sub === 'compare') {
        return runBenchCompare(rest);
      }
      if (sub === 'collect') {
        return await runBenchCollect(rest);
      }
      process.stderr.write(
        `Unknown bench subcommand: ${sub ?? '(none)'}. Use list | compare | collect.\n`,
      );
      return 1;
    }

    process.stderr.write(`Unknown command: ${cmd}\nRun --help for usage.\n`);
    return 1;
  } catch (err) {
    if (err instanceof BlindfoldError) {
      process.stderr.write(`[${err.code}] ${err.message}\n`);
      return 1;
    }
    process.stderr.write(
      `Unexpected CLI error: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return 1;
  }
}
